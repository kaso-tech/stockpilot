import { TRPCError } from "@trpc/server";
import { assertModuleAllowed } from "../subscriptionPlan";
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, productionRunItems, productionRuns, products, recipeItems, recipes, saleSettings, stockMovements, users, warehouseStocks, warehouses } from "../../drizzle/schema";
import { producibleQuantity, productionCost, productionNumber, scaledExtraCost, scaleRecipe } from "@shared/production";
import { MAX_STOCK_QUANTITY, formatQuantity, quantityError, quantitySchema, roundQty, toQty } from "@shared/quantity";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { hidesPurchaseCosts, syncStockAlert } from "../catalogHelpers";
import { assertSellerWarehouseAccess } from "../sellerWarehouseAccess";
import { refreshRecipeProductCost, saleRecipesFor } from "../recipeSales";
import { creditLot, creditWarehouseStock, debitWarehouseStock, getDefaultWarehouse } from "../warehouseStock";
import { adminProcedure, permissionProcedure, protectedProcedure, router } from "../_core/trpc";

type Tx = any;
const MAX_CENTS = 2_000_000_000;
const MAX_RECIPE_ITEMS = 60;

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

export async function productionEnabled(db: Tx, companyId: number | null) {
  const row = (await db.select({ enabled: saleSettings.productionEnabled }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  return Boolean(row?.enabled);
}

async function assertEnabled(db: Tx, companyId: number | null) {
  if (!(await productionEnabled(db, companyId))) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Les recettes et la production ne sont pas activées." });
}

/** Produits qu'une recette peut fabriquer ou consommer : ni service (pas de stock), ni numéro de série (unités à choisir une à une). */
function assertStockable(product: { name: string; productType: string }, role: "fini" | "composant") {
  if (product.productType === "service") throw new TRPCError({ code: "BAD_REQUEST", message: `« ${product.name} » est un service, sans stock : il ne peut pas être un ${role === "fini" ? "produit fabriqué" : "composant"}. Ajoutez son coût dans « Autres frais ».` });
  if (product.productType === "serial") throw new TRPCError({ code: "BAD_REQUEST", message: `« ${product.name} » est suivi par numéro de série : il ne peut pas entrer dans une recette.` });
}

/** Total du produit = somme de ses stocks d'entrepôt. */
async function syncProductTotal(tx: Tx, companyId: number | null, productId: number) {
  const [total] = await tx.select({ quantity: sql<number>`coalesce(sum(${warehouseStocks.quantity}), 0)` }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.productId, productId)));
  await tx.update(products).set({ quantity: toQty(total?.quantity) }).where(and(eq(products.id, productId), companyScope(products.companyId, companyId)));
}

/** Coût unitaire d'un composant dans l'entrepôt : coût moyen du stock, sinon prix d'achat de la fiche. */
function componentUnitCost(averageCostCents: number | null | undefined, purchasePriceCents: number | null | undefined) {
  return Number(averageCostCents ?? 0) > 0 ? Number(averageCostCents) : Number(purchasePriceCents ?? 0);
}

async function loadRecipes(db: Tx, companyId: number | null, recipeIds?: number[]) {
  const rows = await db.select({
    id: recipes.id, productId: recipes.productId, yieldQuantity: recipes.yieldQuantity, extraCostCents: recipes.extraCostCents, mode: recipes.mode, note: recipes.note, active: recipes.active, updatedAt: recipes.updatedAt,
    productName: products.name, productReference: products.reference, unit: products.unit, productType: products.productType, decimalQuantities: products.decimalQuantities, retailPriceCents: products.retailPriceCents, purchasePriceCents: products.purchasePriceCents,
  }).from(recipes).innerJoin(products, eq(products.id, recipes.productId)).where(and(companyScope(recipes.companyId, companyId), recipeIds ? inArray(recipes.id, recipeIds.length ? recipeIds : [0]) : sql`1=1`)).orderBy(asc(products.name));
  const ids = rows.map((row: { id: number }) => row.id);
  const items = ids.length ? await db.select({
    id: recipeItems.id, recipeId: recipeItems.recipeId, productId: recipeItems.productId, quantity: recipeItems.quantity, position: recipeItems.position,
    name: products.name, reference: products.reference, unit: products.unit, productType: products.productType, decimalQuantities: products.decimalQuantities, purchasePriceCents: products.purchasePriceCents,
  }).from(recipeItems).innerJoin(products, eq(products.id, recipeItems.productId)).where(and(companyScope(recipeItems.companyId, companyId), inArray(recipeItems.recipeId, ids))).orderBy(asc(recipeItems.position), asc(recipeItems.id)) : [];
  return rows.map((row: any) => ({ ...row, yieldQuantity: toQty(row.yieldQuantity), items: items.filter((item: any) => item.recipeId === row.id).map((item: any) => ({ ...item, quantity: toQty(item.quantity) })) })) as Array<{
    id: number; productId: number; yieldQuantity: number; extraCostCents: number; mode: "production" | "sale"; note: string | null; active: boolean; updatedAt: Date;
    productName: string; productReference: string; unit: string; productType: string; decimalQuantities: boolean; retailPriceCents: number; purchasePriceCents: number;
    items: Array<{ id: number; recipeId: number; productId: number; quantity: number; position: number; name: string; reference: string; unit: string; productType: string; decimalQuantities: boolean; purchasePriceCents: number }>;
  }>;
}

async function warehouseStockMap(db: Tx, companyId: number | null, warehouseId: number, productIds: number[]) {
  const rows = productIds.length ? await db.select({ productId: warehouseStocks.productId, quantity: warehouseStocks.quantity, averageCostCents: warehouseStocks.averageCostCents }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.warehouseId, warehouseId), inArray(warehouseStocks.productId, productIds))) : [];
  return new Map<number, { quantity: number; averageCostCents: number }>(rows.map((row: any) => [row.productId, { quantity: toQty(row.quantity), averageCostCents: Number(row.averageCostCents ?? 0) }]));
}

const recipeInput = z.object({
  id: z.number().int().positive().optional(),
  productId: z.number().int().positive(),
  yieldQuantity: quantitySchema({ max: MAX_STOCK_QUANTITY }),
  extraCostCents: z.number().int().min(0).max(MAX_CENTS),
  /** production : fabriqué puis stocké ; sale : ingrédients déduits à chaque vente. */
  mode: z.enum(["production", "sale"]).default("production"),
  note: z.string().trim().max(300).nullable().optional(),
  active: z.boolean().default(true),
  items: z.array(z.object({ productId: z.number().int().positive(), quantity: quantitySchema({ max: MAX_STOCK_QUANTITY }) })).min(1, "Ajoutez au moins un ingrédient ou composant.").max(MAX_RECIPE_ITEMS),
});

const produceInput = z.object({
  operationId: z.string().trim().min(8).max(80),
  recipeId: z.number().int().positive(),
  warehouseId: z.number().int().positive(),
  plannedQuantity: quantitySchema({ max: MAX_STOCK_QUANTITY }),
  producedQuantity: quantitySchema({ max: MAX_STOCK_QUANTITY }),
  /** Consommation réelle de chaque composant de la recette (0 = non utilisé). */
  components: z.array(z.object({ productId: z.number().int().positive(), quantity: quantitySchema({ min: "zero", max: MAX_STOCK_QUANTITY }) })).max(MAX_RECIPE_ITEMS),
  extraCostCents: z.number().int().min(0).max(MAX_CENTS),
  lotNumber: z.string().trim().max(80).nullable().optional(),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
  /** Le prix d'achat du produit fini devient son coût de revient (utilisé pour la marge des ventes). */
  updatePurchasePrice: z.boolean().default(true),
});

export const productionRouter = router({
  settings: protectedProcedure.query(async ({ ctx }) => ({ enabled: await productionEnabled(await requireDb(), ctx.user.companyId) })),
  saveSettings: adminProcedure.input(z.object({ enabled: z.boolean() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.enabled) await assertModuleAllowed(db, ctx.user.companyId, "production");
    const row = (await db.select({ id: saleSettings.id }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
    if (row) await db.update(saleSettings).set({ productionEnabled: input.enabled, updatedByUserId: ctx.user.id }).where(eq(saleSettings.id, row.id));
    else await db.insert(saleSettings).values({ companyId: ctx.user.companyId!, productionEnabled: input.enabled, updatedByUserId: ctx.user.id });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Modification", entityType: "Paramètres", entityId: null, detail: `Recettes et production ${input.enabled ? "activées" : "désactivées"}` });
    return { enabled: input.enabled };
  }),

  /** Recettes, avec le coût estimé et la quantité productible dans l'entrepôt choisi. */
  recipes: permissionProcedure("stock.view").input(z.object({ warehouseId: z.number().int().positive().optional() }).optional()).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const list = await loadRecipes(db, ctx.user.companyId);
    const warehouse = input?.warehouseId ? await assertSellerWarehouseAccess(db, ctx.user as never, input.warehouseId) : await getDefaultWarehouse(db, ctx.user.companyId);
    const productIds = Array.from(new Set(list.flatMap(recipe => [recipe.productId, ...recipe.items.map(item => item.productId)])));
    const stock = await warehouseStockMap(db, ctx.user.companyId, warehouse.id, productIds);
    const hideCosts = await hidesPurchaseCosts(db, ctx.user as never);
    return {
      warehouseId: warehouse.id,
      hideCosts,
      recipes: list.map(recipe => {
        const stockByProduct = new Map(recipe.items.map(item => [item.productId, stock.get(item.productId)?.quantity ?? 0]));
        const items = recipe.items.map(item => {
          const row = stock.get(item.productId);
          return { ...item, purchasePriceCents: hideCosts ? 0 : item.purchasePriceCents, stock: row?.quantity ?? 0, unitCostCents: hideCosts ? 0 : componentUnitCost(row?.averageCostCents, item.purchasePriceCents) };
        });
        const cost = productionCost(items.map(item => ({ quantity: item.quantity, unitCostCents: item.unitCostCents })), recipe.extraCostCents, recipe.yieldQuantity);
        return {
          ...recipe,
          purchasePriceCents: hideCosts ? 0 : recipe.purchasePriceCents,
          extraCostCents: hideCosts ? 0 : recipe.extraCostCents,
          items,
          stock: stock.get(recipe.productId)?.quantity ?? 0,
          producible: producibleQuantity(recipe.items, recipe.yieldQuantity, stockByProduct, recipe.decimalQuantities),
          estimatedUnitCostCents: hideCosts ? 0 : cost.unitCostCents,
        };
      }),
    };
  }),

  saveRecipe: permissionProcedure("catalog.manage").input(recipeInput).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    await assertEnabled(db, ctx.user.companyId);
    const ids = Array.from(new Set([input.productId, ...input.items.map(item => item.productId)]));
    if (new Set(input.items.map(item => item.productId)).size !== input.items.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Un même composant apparaît deux fois : regroupez les quantités sur une seule ligne." });
    if (input.items.some(item => item.productId === input.productId)) throw new TRPCError({ code: "BAD_REQUEST", message: "Un produit ne peut pas entrer dans sa propre recette." });
    const rows = await db.select({ id: products.id, name: products.name, productType: products.productType, decimalQuantities: products.decimalQuantities, unit: products.unit, soldByRecipe: products.soldByRecipe, modelId: products.modelId }).from(products).where(and(companyScope(products.companyId, ctx.user.companyId), inArray(products.id, ids)));
    const byId = new Map<number, (typeof rows)[number]>(rows.map((row: (typeof rows)[number]) => [row.id, row]));
    const output = byId.get(input.productId);
    if (!output || ids.some(id => !byId.has(id))) throw new TRPCError({ code: "NOT_FOUND", message: "Produit introuvable." });
    assertStockable(output, "fini");
    for (const item of input.items) {
      const component = byId.get(item.productId)!;
      assertStockable(component, "composant");
      if (component.soldByRecipe) throw new TRPCError({ code: "BAD_REQUEST", message: `« ${component.name} » est vendu selon sa recette, sans stock propre : utilisez directement ses ingrédients.` });
    }
    if (input.mode === "sale") {
      if (output.productType !== "standard") throw new TRPCError({ code: "BAD_REQUEST", message: `« ${output.name} » est suivi par lot : un produit déduit à la vente doit être un produit simple (ses ingrédients gardent leurs lots).` });
      // Le produit perd son stock propre : il ne doit plus en avoir.
      const [own] = await db.select({ quantity: sql<number>`coalesce(sum(${warehouseStocks.quantity}), 0)` }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, ctx.user.companyId), eq(warehouseStocks.productId, input.productId)));
      if (toQty(own?.quantity) > 0) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Il reste ${formatQuantity(toQty(own?.quantity))} ${output.unit} de « ${output.name} » en stock. Vendez-les ou sortez-les (mouvement de stock) avant de le déduire à la vente : ensuite, seuls ses ingrédients seront décomptés.` });
    }
    const yieldError = quantityError(output, input.yieldQuantity);
    if (yieldError) throw new TRPCError({ code: "BAD_REQUEST", message: `Quantité obtenue : ${yieldError}` });
    const existing = (await db.select({ id: recipes.id, productId: recipes.productId }).from(recipes).where(and(companyScope(recipes.companyId, ctx.user.companyId), eq(recipes.productId, input.productId))).limit(1))[0];
    if (existing && existing.id !== input.id) throw new TRPCError({ code: "CONFLICT", message: `« ${output.name} » a déjà une recette : modifiez-la plutôt que d’en créer une seconde.` });
    if (input.id) {
      const current = (await db.select({ id: recipes.id }).from(recipes).where(and(companyScope(recipes.companyId, ctx.user.companyId), eq(recipes.id, input.id))).limit(1))[0];
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Recette introuvable." });
    }
    // Recettes imbriquées (pâte → pain) : refuser une boucle (A dans B et B dans A).
    const componentIds = input.items.map(item => item.productId);
    const componentRecipes = await loadRecipes(db, ctx.user.companyId, (await db.select({ id: recipes.id }).from(recipes).where(and(companyScope(recipes.companyId, ctx.user.companyId), inArray(recipes.productId, componentIds)))).map((row: { id: number }) => row.id));
    const loop = componentRecipes.find(recipe => recipe.items.some(item => item.productId === input.productId));
    if (loop) throw new TRPCError({ code: "BAD_REQUEST", message: `« ${loop.productName} » est lui-même fabriqué avec « ${output.name} » : la recette tournerait en rond.` });
    const values = { yieldQuantity: roundQty(input.yieldQuantity), extraCostCents: input.extraCostCents, mode: input.mode, note: input.note || null, active: input.active };
    const previousProductId = input.id ? (await db.select({ productId: recipes.productId }).from(recipes).where(and(companyScope(recipes.companyId, ctx.user.companyId), eq(recipes.id, input.id))).limit(1))[0]?.productId : undefined;
    const recipeId = await db.transaction(async (tx: Tx) => {
      let id = input.id;
      if (id) {
        await tx.update(recipes).set({ ...values, productId: input.productId }).where(and(companyScope(recipes.companyId, ctx.user.companyId), eq(recipes.id, id)));
        await tx.delete(recipeItems).where(and(companyScope(recipeItems.companyId, ctx.user.companyId), eq(recipeItems.recipeId, id)));
      } else {
        const [result] = await tx.insert(recipes).values({ companyId: ctx.user.companyId!, productId: input.productId, ...values });
        id = Number((result as { insertId: number }).insertId);
      }
      await tx.insert(recipeItems).values(input.items.map((item, position) => ({ companyId: ctx.user.companyId!, recipeId: id!, productId: item.productId, quantity: roundQty(item.quantity), position })));
      // Vendu selon sa recette : plus de stock propre, et son prix d'achat suit le coût estimé des ingrédients.
      if (previousProductId && previousProductId !== input.productId) await tx.update(products).set({ soldByRecipe: false }).where(and(eq(products.id, previousProductId), companyScope(products.companyId, ctx.user.companyId)));
      await tx.update(products).set({ soldByRecipe: input.mode === "sale" && input.active }).where(and(eq(products.id, input.productId), companyScope(products.companyId, ctx.user.companyId)));
      if (input.mode === "sale") {
        const saleRecipe = (await saleRecipesFor(tx, ctx.user.companyId, [input.productId])).get(input.productId);
        const warehouse = await getDefaultWarehouse(tx, ctx.user.companyId);
        if (saleRecipe) await refreshRecipeProductCost(tx, ctx.user.companyId, saleRecipe, warehouse.id);
      }
      return id!;
    });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: input.id ? "Recette modifiée" : "Recette ajoutée", entityType: "Recette", entityId: String(recipeId), detail: `${output.name} : ${formatQuantity(input.yieldQuantity)} ${output.unit} avec ${input.items.length} composant(s)${input.mode === "sale" ? ", déduit à la vente" : ""}` });
    return { id: recipeId };
  }),

  removeRecipe: permissionProcedure("catalog.manage").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const recipe = (await loadRecipes(db, ctx.user.companyId, [input.id]))[0];
    if (!recipe) throw new TRPCError({ code: "NOT_FOUND", message: "Recette introuvable." });
    await db.transaction(async (tx: Tx) => {
      await tx.delete(recipeItems).where(and(companyScope(recipeItems.companyId, ctx.user.companyId), eq(recipeItems.recipeId, input.id)));
      await tx.delete(recipes).where(and(companyScope(recipes.companyId, ctx.user.companyId), eq(recipes.id, input.id)));
      await tx.update(products).set({ soldByRecipe: false }).where(and(eq(products.id, recipe.productId), companyScope(products.companyId, ctx.user.companyId)));
    });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Recette supprimée", entityType: "Recette", entityId: String(input.id), detail: recipe.productName });
    return { success: true };
  }),

  /** Historique des productions. */
  runs: permissionProcedure("stock.view").input(z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), productId: z.number().int().positive().optional() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const hideCosts = await hidesPurchaseCosts(db, ctx.user as never);
    const rows = await db.select({
      id: productionRuns.id, number: productionRuns.number, productId: productionRuns.productId, productName: productionRuns.productName, warehouseId: productionRuns.warehouseId, warehouseName: warehouses.name,
      plannedQuantity: productionRuns.plannedQuantity, producedQuantity: productionRuns.producedQuantity, componentsCostCents: productionRuns.componentsCostCents, extraCostCents: productionRuns.extraCostCents, unitCostCents: productionRuns.unitCostCents,
      lotNumber: productionRuns.lotNumber, expiryDate: productionRuns.expiryDate, note: productionRuns.note, status: productionRuns.status, cancelReason: productionRuns.cancelReason, createdAt: productionRuns.createdAt, userName: users.name, unit: products.unit,
    }).from(productionRuns).leftJoin(warehouses, eq(warehouses.id, productionRuns.warehouseId)).leftJoin(users, eq(users.id, productionRuns.createdByUserId)).leftJoin(products, eq(products.id, productionRuns.productId))
      .where(and(companyScope(productionRuns.companyId, ctx.user.companyId), gte(productionRuns.createdAt, new Date(`${input.from}T00:00:00`)), lte(productionRuns.createdAt, new Date(`${input.to}T23:59:59.999`)), input.productId ? eq(productionRuns.productId, input.productId) : sql`1=1`))
      .orderBy(desc(productionRuns.createdAt), desc(productionRuns.id)).limit(500);
    const ids = rows.map((row: { id: number }) => row.id);
    const items = ids.length ? await db.select().from(productionRunItems).where(and(companyScope(productionRunItems.companyId, ctx.user.companyId), inArray(productionRunItems.runId, ids))) : [];
    return rows.map((row: any) => ({
      ...row,
      unit: row.unit ?? "",
      plannedQuantity: toQty(row.plannedQuantity), producedQuantity: toQty(row.producedQuantity),
      componentsCostCents: hideCosts ? 0 : row.componentsCostCents, extraCostCents: hideCosts ? 0 : row.extraCostCents, unitCostCents: hideCosts ? 0 : row.unitCostCents,
      items: items.filter((item: any) => item.runId === row.id).map((item: any) => ({ productId: item.productId, productName: item.productName, unit: item.unit, quantity: toQty(item.quantity), unitCostCents: hideCosts ? 0 : item.unitCostCents, totalCostCents: hideCosts ? 0 : item.totalCostCents })),
    })) as Array<{ id: number; number: string; productId: number; productName: string; warehouseId: number; warehouseName: string | null; plannedQuantity: number; producedQuantity: number; componentsCostCents: number; extraCostCents: number; unitCostCents: number; lotNumber: string | null; expiryDate: string | null; note: string | null; status: "done" | "cancelled"; cancelReason: string | null; createdAt: Date; userName: string | null; unit: string; items: Array<{ productId: number; productName: string; unit: string; quantity: number; unitCostCents: number; totalCostCents: number }> }>;
  }),

  /** Lance une production : sort les composants, entre le produit fini au coût de revient. */
  produce: permissionProcedure("stock.adjust").input(produceInput).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const companyId = ctx.user.companyId;
    await assertEnabled(db, companyId);
    const replay = (await db.select({ id: productionRuns.id, number: productionRuns.number }).from(productionRuns).where(and(companyScope(productionRuns.companyId, companyId), eq(productionRuns.operationId, input.operationId))).limit(1))[0];
    if (replay) return { id: replay.id, number: replay.number, replayed: true };
    const recipe = (await loadRecipes(db, companyId, [input.recipeId]))[0];
    if (!recipe) throw new TRPCError({ code: "NOT_FOUND", message: "Recette introuvable." });
    if (!recipe.active) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette recette est désactivée." });
    if (recipe.mode === "sale") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `« ${recipe.productName} » est déduit à la vente : ses ingrédients sortent à chaque encaissement, il ne se produit pas à l’avance.` });
    assertStockable({ name: recipe.productName, productType: recipe.productType }, "fini");
    const output = { name: recipe.productName, unit: recipe.unit, decimalQuantities: recipe.decimalQuantities };
    for (const [label, value] of [["Quantité prévue", input.plannedQuantity], ["Quantité obtenue", input.producedQuantity]] as const) {
      const error = quantityError(output, value);
      if (error) throw new TRPCError({ code: "BAD_REQUEST", message: `${label} : ${error}` });
    }
    const recipeProductIds = new Set(recipe.items.map(item => item.productId));
    if (input.components.some(item => !recipeProductIds.has(item.productId))) throw new TRPCError({ code: "BAD_REQUEST", message: "Un composant ne fait pas partie de la recette : modifiez d’abord la recette." });
    const consumed = new Map(input.components.map(item => [item.productId, roundQty(item.quantity)]));
    const lines = recipe.items.map(item => ({ ...item, quantity: consumed.has(item.productId) ? consumed.get(item.productId)! : scaleRecipe([item], recipe.yieldQuantity, input.plannedQuantity)[0].required })).filter(item => item.quantity > 0);
    if (!lines.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Aucun composant consommé." });
    for (const line of lines) {
      assertStockable({ name: line.name, productType: line.productType }, "composant");
      const error = quantityError(line, line.quantity);
      if (error) throw new TRPCError({ code: "BAD_REQUEST", message: `« ${line.name} » : ${error}` });
    }
    const lotNumber = input.lotNumber?.trim() || null;
    if (recipe.productType === "lot" && (!lotNumber || !input.expiryDate)) throw new TRPCError({ code: "BAD_REQUEST", message: `« ${recipe.productName} » est suivi par lot : indiquez le numéro de lot et la date de péremption.` });
    const now = new Date();
    const result = await db.transaction(async (tx: Tx) => {
      const warehouse = await assertSellerWarehouseAccess(tx, ctx.user as never, input.warehouseId, { requireActive: true, permission: "manage_stock" });
      const [inserted] = await tx.insert(productionRuns).values({
        companyId: companyId!, number: `PRD-TMP-${input.operationId}`.slice(0, 40), recipeId: recipe.id, productId: recipe.productId, productName: recipe.productName, warehouseId: warehouse.id,
        plannedQuantity: roundQty(input.plannedQuantity), producedQuantity: roundQty(input.producedQuantity), lotNumber: recipe.productType === "lot" ? lotNumber : null, expiryDate: recipe.productType === "lot" ? input.expiryDate ?? null : null,
        note: input.note || null, operationId: input.operationId, createdByUserId: ctx.user.id,
      });
      const runId = Number((inserted as { insertId: number }).insertId);
      const number = productionNumber(now, runId);
      const costs: Array<{ quantity: number; unitCostCents: number }> = [];
      for (const line of lines) {
        const before = (await tx.select({ averageCostCents: warehouseStocks.averageCostCents }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.warehouseId, warehouse.id), eq(warehouseStocks.productId, line.productId))).limit(1))[0];
        let debit;
        try {
          debit = await debitWarehouseStock(tx, companyId, warehouse.id, line.productId, line.quantity, { excludeExpired: true, label: line.name });
        } catch (error) {
          if (error instanceof TRPCError && error.message === "Stock insuffisant dans l’entrepôt source.") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Stock insuffisant de « ${line.name} » dans ${warehouse.name} pour ${formatQuantity(line.quantity)} ${line.unit}.` });
          throw error;
        }
        const unitCostCents = componentUnitCost(before?.averageCostCents, line.purchasePriceCents);
        costs.push({ quantity: line.quantity, unitCostCents });
        await tx.insert(productionRunItems).values({ companyId: companyId!, runId, productId: line.productId, productName: line.name, unit: line.unit, quantity: line.quantity, unitCostCents, totalCostCents: Math.round(line.quantity * unitCostCents), lots: debit.lotAllocations.length ? debit.lotAllocations : null });
        await tx.insert(stockMovements).values({ companyId: companyId!, productId: line.productId, warehouseId: warehouse.id, supplierId: null, type: "exit", quantity: -line.quantity, previousQuantity: debit.previousQuantity, resultingQuantity: debit.resultingQuantity, reason: `Production ${number} : ${recipe.productName}`, createdByUserId: ctx.user.id });
        await syncProductTotal(tx, companyId, line.productId);
      }
      const cost = productionCost(costs, input.extraCostCents, input.producedQuantity);
      const credit = await creditWarehouseStock(tx, companyId, warehouse.id, recipe.productId, roundQty(input.producedQuantity), cost.unitCostCents);
      if (recipe.productType === "lot" && lotNumber) await creditLot(tx, companyId, warehouse.id, recipe.productId, { lotNumber, expiryDate: input.expiryDate ?? null, quantity: roundQty(input.producedQuantity), unitCostCents: cost.unitCostCents });
      await tx.insert(stockMovements).values({ companyId: companyId!, productId: recipe.productId, warehouseId: warehouse.id, supplierId: null, type: "entry", quantity: roundQty(input.producedQuantity), previousQuantity: roundQty(credit.resultingQuantity - input.producedQuantity), resultingQuantity: credit.resultingQuantity, reason: `Production ${number}${lotNumber && recipe.productType === "lot" ? ` · lot ${lotNumber}` : ""}`, createdByUserId: ctx.user.id });
      await syncProductTotal(tx, companyId, recipe.productId);
      if (input.updatePurchasePrice && cost.unitCostCents > 0) await tx.update(products).set({ purchasePriceCents: cost.unitCostCents }).where(and(eq(products.id, recipe.productId), companyScope(products.companyId, companyId)));
      await tx.update(productionRuns).set({ number, componentsCostCents: cost.componentsCostCents, extraCostCents: Math.round(input.extraCostCents), unitCostCents: cost.unitCostCents }).where(eq(productionRuns.id, runId));
      await tx.insert(auditLogs).values({ companyId: companyId!, actorUserId: ctx.user.id, action: "Production", entityType: "Production", entityId: String(runId), detail: `${number} : ${formatQuantity(input.producedQuantity)} ${recipe.unit} de ${recipe.productName} (${warehouse.name})` });
      return { id: runId, number, ...cost };
    });
    for (const productId of [recipe.productId, ...lines.map(line => line.productId)]) await syncStockAlert(productId, companyId!);
    return { ...result, replayed: false };
  }),

  /** Annule une production : le produit fini ressort, les composants reviennent en stock (avec leurs lots). */
  cancel: permissionProcedure("stock.adjust").input(z.object({ id: z.number().int().positive(), reason: z.string().trim().min(3, "Indiquez le motif de l’annulation.").max(300) })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const companyId = ctx.user.companyId;
    const touched = await db.transaction(async (tx: Tx) => {
      const run = (await tx.select().from(productionRuns).where(and(companyScope(productionRuns.companyId, companyId), eq(productionRuns.id, input.id))).limit(1).for("update"))[0];
      if (!run) throw new TRPCError({ code: "NOT_FOUND", message: "Production introuvable." });
      if (run.status === "cancelled") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette production est déjà annulée." });
      const warehouse = await assertSellerWarehouseAccess(tx, ctx.user as never, run.warehouseId, { permission: "manage_stock" });
      const produced = toQty(run.producedQuantity);
      let debit;
      try {
        debit = await debitWarehouseStock(tx, companyId, warehouse.id, run.productId, produced, { label: run.productName });
      } catch (error) {
        if (error instanceof TRPCError && error.message === "Stock insuffisant dans l’entrepôt source.") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Il ne reste pas ${formatQuantity(produced)} « ${run.productName} » dans ${warehouse.name} : une partie a déjà été vendue ou déplacée. Corrigez plutôt par un ajustement de stock.` });
        throw error;
      }
      await tx.insert(stockMovements).values({ companyId: companyId!, productId: run.productId, warehouseId: warehouse.id, supplierId: null, type: "exit", quantity: -produced, previousQuantity: debit.previousQuantity, resultingQuantity: debit.resultingQuantity, reason: `Annulation de la production ${run.number}`, createdByUserId: ctx.user.id });
      await syncProductTotal(tx, companyId, run.productId);
      const items = await tx.select().from(productionRunItems).where(and(companyScope(productionRunItems.companyId, companyId), eq(productionRunItems.runId, run.id)));
      for (const item of items) {
        const quantity = toQty(item.quantity);
        const credit = await creditWarehouseStock(tx, companyId, warehouse.id, item.productId, quantity, item.unitCostCents);
        for (const lot of (item.lots ?? []) as Array<{ lotNumber: string; expiryDate: string | null; quantity: number; unitCostCents: number }>) await creditLot(tx, companyId, warehouse.id, item.productId, lot);
        await tx.insert(stockMovements).values({ companyId: companyId!, productId: item.productId, warehouseId: warehouse.id, supplierId: null, type: "entry", quantity, previousQuantity: roundQty(credit.resultingQuantity - quantity), resultingQuantity: credit.resultingQuantity, reason: `Annulation de la production ${run.number}`, createdByUserId: ctx.user.id });
        await syncProductTotal(tx, companyId, item.productId);
      }
      await tx.update(productionRuns).set({ status: "cancelled", cancelledAt: new Date(), cancelledByUserId: ctx.user.id, cancelReason: input.reason }).where(eq(productionRuns.id, run.id));
      await tx.insert(auditLogs).values({ companyId: companyId!, actorUserId: ctx.user.id, action: "Production annulée", entityType: "Production", entityId: String(run.id), detail: `${run.number} : ${input.reason}` });
      return [run.productId, ...items.map((item: { productId: number }) => item.productId)];
    });
    for (const productId of touched) await syncStockAlert(productId, companyId!);
    return { success: true };
  }),
});
