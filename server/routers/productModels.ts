import { TRPCError } from "@trpc/server";
import { and, eq, gte, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, products, productModels, saleItems, sales, saleSettings, stockMovements, warehouses, warehouseStocks } from "../../drizzle/schema";
import { isCompleteVariant, mergeAxes, MAX_VARIANTS_PER_MODEL, normalizeVariantAxes, variantKey, variantLabel, variantProductName, totalsByValue, variantPerformance, type VariantAxis, type VariantStockRow, type VariantValues } from "@shared/variants";
import { assertProductTypeAllowed, hidesPurchaseCosts, resolveCatalogRefs, syncStockAlert } from "../catalogHelpers";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { isIsoDateOnly } from "../lotRules";
import { assertSubscriptionQuota } from "../subscriptionQuotas";
import { creditLot, creditWarehouseStock, getDefaultWarehouse, getScopedWarehouse } from "../warehouseStock";
import { assignedWarehouseIds, assertSellerWarehouseAccess } from "../sellerWarehouseAccess";
import { permissionProcedure, router } from "../_core/trpc";
import { convertProductToVariants, stockBuckets, variantConversionInput } from "../variantConversion";
import { productSerials } from "../../drizzle/schema";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

const bad = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });
const axisInput = z.object({ id: z.string().max(24).optional(), name: z.string().max(60), values: z.array(z.string().max(60)).max(60) });
const valuesInput = z.record(z.string().max(24), z.string().max(60));
const money = z.number().int().min(0).max(2_000_000_000);
const variantInput = z.object({
  values: valuesInput,
  reference: z.string().trim().min(2).max(80),
  retailPriceCents: money.optional(),
  wholesalePriceCents: money.optional(),
  purchasePriceCents: money.optional(),
  initialQuantity: z.number().int().min(0).max(1_000_000).default(0),
  lot: z.object({ lotNumber: z.string().trim().min(1).max(80), expiryDate: z.string().refine(isIsoDateOnly, "Date de péremption invalide.") }).optional(),
});
/** Informations communes à toutes les variantes du modèle. */
const commonInput = z.object({
  description: z.string().trim().max(2000).nullable(),
  category: z.string().trim().min(2).max(100),
  unit: z.string().trim().min(1).max(30),
  categoryId: z.number().int().positive().optional(),
  unitId: z.number().int().positive().optional(),
  purchasePriceCents: money,
  retailPriceCents: money,
  wholesalePriceCents: money,
  minimumQuantity: z.number().int().min(0).max(1_000_000),
  vatRateBasisPoints: z.number().int().min(0).max(10_000).nullable().optional(),
  supplierId: z.number().int().positive().nullable(),
  productType: z.enum(["standard", "lot"]).default("standard"),
});

function checkedAxes(input: unknown): VariantAxis[] {
  try { return normalizeVariantAxes(input); } catch (error) { throw bad(error instanceof Error ? error.message : "Axes invalides."); }
}

async function assertVariantsEnabled(tx: any, companyId: number | null) {
  const settings = (await tx.select({ variantsEnabled: saleSettings.variantsEnabled }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  if (!settings?.variantsEnabled) throw bad("Les produits à variantes ne sont pas activés. Activez-les dans Paramètres › Types de produits.");
}

async function loadModel(tx: any, companyId: number | null, id: number, lock = false) {
  const query = tx.select().from(productModels).where(and(eq(productModels.id, id), companyScope(productModels.companyId, companyId))).limit(1);
  const model = (await (lock ? query.for("update") : query))[0];
  if (!model) throw new TRPCError({ code: "NOT_FOUND", message: "Modèle introuvable." });
  return model as { id: number; name: string; baseReference: string; axes: VariantAxis[] };
}

async function modelVariants(tx: any, companyId: number | null, modelId: number) {
  return tx.select().from(products).where(and(eq(products.modelId, modelId), companyScope(products.companyId, companyId))).orderBy(products.id);
}

/** Valeurs complètes, combinaisons uniques (entre elles et avec les variantes existantes), références libres. */
async function assertNewVariants(tx: any, companyId: number | null, axes: VariantAxis[], variants: Array<z.infer<typeof variantInput>>, existing: Array<{ variantValues: VariantValues | null }>) {
  const keys = new Set(existing.map(row => variantKey(axes, row.variantValues)));
  const references = new Set<string>();
  for (const variant of variants) {
    if (!isCompleteVariant(axes, variant.values)) throw bad(`Variante incomplète : choisissez une valeur pour chaque axe (${axes.map(axis => axis.name).join(", ")}).`);
    const key = variantKey(axes, variant.values);
    if (keys.has(key)) throw bad(`La variante « ${variantLabel(axes, variant.values)} » existe déjà.`);
    keys.add(key);
    const reference = variant.reference.trim();
    if (references.has(reference.toLowerCase())) throw bad(`La référence ${reference} est utilisée deux fois.`);
    references.add(reference.toLowerCase());
  }
  if (keys.size > MAX_VARIANTS_PER_MODEL) throw bad(`${MAX_VARIANTS_PER_MODEL} variantes au maximum par modèle.`);
  const taken = variants.length ? await tx.select({ reference: products.reference }).from(products).where(and(companyScope(products.companyId, companyId), inArray(products.reference, variants.map(variant => variant.reference.trim())))) : [];
  if (taken.length) throw new TRPCError({ code: "CONFLICT", message: `Référence déjà utilisée : ${taken.map((row: { reference: string }) => row.reference).join(", ")}.` });
}

/** Crée les variantes (produits) d'un modèle, avec leur stock initial dans l'entrepôt choisi. */
async function insertVariants(tx: any, companyId: number | null, model: { id: number; name: string; axes: VariantAxis[] }, common: Record<string, any>, variants: Array<z.infer<typeof variantInput>>, warehouseId: number) {
  const ids: number[] = [];
  for (const variant of variants) {
    if (common.productType === "lot" && variant.initialQuantity > 0 && !variant.lot) throw bad(`${variantLabel(model.axes, variant.values)} : indiquez le lot et la date de péremption du stock initial.`);
    const values = Object.fromEntries(model.axes.map(axis => [axis.id, variant.values[axis.id]!]));
    const result = await tx.insert(products).values({
      ...common,
      companyId,
      modelId: model.id,
      variantValues: values,
      reference: variant.reference.trim(),
      name: variantProductName(model.name, model.axes, values),
      retailPriceCents: variant.retailPriceCents ?? common.retailPriceCents,
      wholesalePriceCents: variant.wholesalePriceCents ?? common.wholesalePriceCents,
      purchasePriceCents: variant.purchasePriceCents ?? common.purchasePriceCents,
      quantity: variant.initialQuantity,
    });
    const id = Number(result[0].insertId);
    await tx.insert(warehouseStocks).values({ companyId, warehouseId, productId: id, quantity: variant.initialQuantity });
    if (variant.lot && variant.initialQuantity > 0 && common.productType === "lot") await creditLot(tx, companyId, warehouseId, id, { ...variant.lot, quantity: variant.initialQuantity, unitCostCents: variant.purchasePriceCents ?? common.purchasePriceCents });
    ids.push(id);
  }
  return ids;
}

async function audit(tx: any, companyId: number | null, userId: number, action: string, entityId: number, detail: string) {
  await tx.insert(auditLogs).values({ companyId, actorUserId: userId, action, entityType: "Modèle à variantes", entityId: String(entityId), detail: detail.slice(0, 1000) });
}

/** Renomme toutes les variantes d'après le nom et les axes du modèle. */
async function renameVariants(tx: any, companyId: number | null, model: { id: number; name: string; axes: VariantAxis[] }) {
  for (const variant of await modelVariants(tx, companyId, model.id)) {
    const name = variantProductName(model.name, model.axes, variant.variantValues);
    if (name !== variant.name) await tx.update(products).set({ name }).where(eq(products.id, variant.id));
  }
}

type VariantPerformanceRows = Array<ReturnType<typeof variantPerformance>[number] & { reference: string; variantValues: VariantValues | null; label: string; revenueCents: number; lastSoldAt: Date | null; unit: string }>;

export const productModelsRouter = router({
  /** Modèle et ses variantes, avec le stock par entrepôt. */
  get: permissionProcedure("catalog.view").input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const model = await loadModel(db, ctx.user.companyId, input.id);
    const rank = (values: VariantValues | null) => model.axes.reduce((score, axis) => score * 100 + Math.max(0, axis.values.indexOf(values?.[axis.id] ?? "")), 0);
    const variants = (await modelVariants(db, ctx.user.companyId, model.id)).sort((left: any, right: any) => rank(left.variantValues) - rank(right.variantValues));
    const ids = variants.map((variant: { id: number }) => variant.id);
    const [stocks, warehouseRows] = await Promise.all([
      ids.length ? db.select({ productId: warehouseStocks.productId, warehouseId: warehouseStocks.warehouseId, quantity: warehouseStocks.quantity }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, ctx.user.companyId), inArray(warehouseStocks.productId, ids))) : [],
      db.select({ id: warehouses.id, name: warehouses.name, active: warehouses.active }).from(warehouses).where(companyScope(warehouses.companyId, ctx.user.companyId)).orderBy(warehouses.name),
    ]);
    const hideCosts = await hidesPurchaseCosts(db, ctx.user);
    return {
      model,
      warehouses: warehouseRows.filter((warehouse: { active: boolean }) => warehouse.active),
      variants: variants.map((variant: any) => ({ ...variant, purchasePriceCents: hideCosts ? 0 : variant.purchasePriceCents, label: variantLabel(model.axes, variant.variantValues), stocks: stocks.filter((stock: { productId: number }) => stock.productId === variant.id).map((stock: any) => ({ warehouseId: stock.warehouseId, quantity: stock.quantity })) })),
    };
  }),

  /** Nouveau modèle et ses variantes (une par combinaison retenue). */
  create: permissionProcedure("catalog.manage").input(z.object({
    name: z.string().trim().min(2).max(160),
    baseReference: z.string().trim().min(1).max(60),
    axes: z.array(axisInput).min(1).max(5),
    common: commonInput,
    variants: z.array(variantInput).min(1).max(MAX_VARIANTS_PER_MODEL),
    warehouseId: z.number().int().positive().optional(),
  })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const axes = checkedAxes(input.axes);
    const result = await db.transaction(async tx => {
      await assertVariantsEnabled(tx, ctx.user.companyId);
      await assertProductTypeAllowed(tx, ctx.user.companyId, input.common.productType);
      await assertSubscriptionQuota(tx, ctx.user.companyId, "products");
      const { categoryId, unitId, ...common } = input.common;
      const refs = await resolveCatalogRefs(tx, ctx.user.companyId, common, { categoryId, unitId });
      await assertNewVariants(tx, ctx.user.companyId, axes, input.variants, []);
      const inserted = await tx.insert(productModels).values({ companyId: ctx.user.companyId!, name: input.name, baseReference: input.baseReference, axes });
      const model = { id: Number(inserted[0].insertId), name: input.name, axes };
      const warehouse = input.warehouseId ? await getScopedWarehouse(tx, ctx.user.companyId, input.warehouseId, { requireActive: true }) : await getDefaultWarehouse(tx, ctx.user.companyId);
      const ids = await insertVariants(tx, ctx.user.companyId, model, { ...common, category: refs.category, unit: refs.unit, categoryId: refs.categoryId, unitId: refs.unitId }, input.variants, warehouse.id);
      await audit(tx, ctx.user.companyId, ctx.user.id, "Création", model.id, `Modèle ${input.name} créé avec ${ids.length} variante(s)`);
      return { id: model.id, productIds: ids };
    });
    for (const id of result.productIds) await syncStockAlert(id, ctx.user.companyId!);
    return result;
  }),

  /** Nom, base de référence et informations communes appliquées à toutes les variantes. */
  update: permissionProcedure("catalog.manage").input(z.object({
    id: z.number().int().positive(),
    name: z.string().trim().min(2).max(160),
    baseReference: z.string().trim().min(1).max(60),
    /** Champs à recopier sur toutes les variantes (les prix ne sont recopiés que s'ils sont fournis). */
    apply: commonInput.omit({ productType: true }).partial().optional(),
  })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const ids = await db.transaction(async tx => {
      const model = await loadModel(tx, ctx.user.companyId, input.id, true);
      await tx.update(productModels).set({ name: input.name, baseReference: input.baseReference }).where(eq(productModels.id, model.id));
      await renameVariants(tx, ctx.user.companyId, { ...model, name: input.name });
      const variants = await modelVariants(tx, ctx.user.companyId, model.id);
      if (input.apply && Object.keys(input.apply).length) {
        const { categoryId, unitId, category, unit, ...rest } = input.apply;
        const changes: Record<string, unknown> = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined));
        if (category && unit) { const refs = await resolveCatalogRefs(tx, ctx.user.companyId, { category, unit }, { categoryId, unitId }); Object.assign(changes, { category: refs.category, unit: refs.unit, categoryId: refs.categoryId, unitId: refs.unitId }); }
        if (Object.keys(changes).length) await tx.update(products).set(changes).where(and(eq(products.modelId, model.id), companyScope(products.companyId, ctx.user.companyId)));
      }
      await audit(tx, ctx.user.companyId, ctx.user.id, "Modification", model.id, `Modèle ${input.name} modifié${input.apply ? ` (appliqué à ${variants.length} variante(s))` : ""}`);
      return variants.map((variant: { id: number }) => variant.id);
    });
    for (const id of ids) await syncStockAlert(id, ctx.user.companyId!);
    return { success: true };
  }),

  /** Ajoute des valeurs (nouvelle taille, nouvelle couleur) et les variantes correspondantes. */
  addVariants: permissionProcedure("catalog.manage").input(z.object({
    id: z.number().int().positive(),
    axes: z.array(axisInput).min(1).max(5),
    variants: z.array(variantInput).max(MAX_VARIANTS_PER_MODEL),
    warehouseId: z.number().int().positive().optional(),
  })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const result = await db.transaction(async tx => {
      const model = await loadModel(tx, ctx.user.companyId, input.id, true);
      const existing = await modelVariants(tx, ctx.user.companyId, model.id);
      let axes: VariantAxis[];
      try { axes = mergeAxes(model.axes, checkedAxes(input.axes), existing.map((row: any) => row.variantValues ?? {})); } catch (error) { throw bad(error instanceof Error ? error.message : "Axes invalides."); }
      await assertNewVariants(tx, ctx.user.companyId, axes, input.variants, existing);
      await tx.update(productModels).set({ axes }).where(eq(productModels.id, model.id));
      const template = existing[0];
      if (!template && input.variants.length) throw bad("Ce modèle n’a plus de variante de référence : recréez-le.");
      const common = template ? { description: template.description, category: template.category, unit: template.unit, categoryId: template.categoryId, unitId: template.unitId, purchasePriceCents: template.purchasePriceCents, retailPriceCents: template.retailPriceCents, wholesalePriceCents: template.wholesalePriceCents, minimumQuantity: template.minimumQuantity, vatRateBasisPoints: template.vatRateBasisPoints, supplierId: template.supplierId, productType: template.productType, attributes: template.attributes } : {};
      const warehouse = input.warehouseId ? await getScopedWarehouse(tx, ctx.user.companyId, input.warehouseId, { requireActive: true }) : await getDefaultWarehouse(tx, ctx.user.companyId);
      const ids = await insertVariants(tx, ctx.user.companyId, { ...model, axes }, common, input.variants, warehouse.id);
      await renameVariants(tx, ctx.user.companyId, { ...model, axes });
      await audit(tx, ctx.user.companyId, ctx.user.id, "Modification", model.id, `Modèle ${model.name} : ${ids.length} variante(s) ajoutée(s)`);
      return { productIds: ids };
    });
    for (const id of result.productIds) await syncStockAlert(id, ctx.user.companyId!);
    return result;
  }),

  /** Produit vendu seul : stock à répartir (entrepôts, lots, numéros de série) avant de lui ajouter des variantes. */
  conversionSource: permissionProcedure("catalog.manage").input(z.object({ productId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const product = (await db.select({ id: products.id, name: products.name, reference: products.reference, productType: products.productType, decimalQuantities: products.decimalQuantities, unit: products.unit, quantity: products.quantity, retailPriceCents: products.retailPriceCents, modelId: products.modelId, soldByRecipe: products.soldByRecipe }).from(products).where(and(eq(products.id, input.productId), companyScope(products.companyId, ctx.user.companyId))).limit(1))[0];
    if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Produit introuvable." });
    const buckets = product.productType === "serial" ? [] : await stockBuckets(db, ctx.user.companyId, product.id);
    const serials = product.productType === "serial" ? await db.select({ id: productSerials.id, serialNumber: productSerials.serialNumber, warehouseId: productSerials.warehouseId, warehouseName: warehouses.name }).from(productSerials).leftJoin(warehouses, eq(warehouses.id, productSerials.warehouseId)).where(and(companyScope(productSerials.companyId, ctx.user.companyId), eq(productSerials.productId, product.id), eq(productSerials.status, "in_stock"))).orderBy(productSerials.serialNumber).limit(2000) : [];
    return { product, buckets, serials };
  }),

  /** Ajoute des variantes à un produit vendu seul : il devient la première variante d'un nouveau modèle. */
  convertProduct: permissionProcedure("catalog.manage").input(variantConversionInput.safeExtend({ productId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const { productId, ...conversion } = input;
    const result = await db.transaction(tx => convertProductToVariants(tx, ctx.user.companyId!, ctx.user.id, productId, conversion));
    for (const id of result.productIds) await syncStockAlert(id, ctx.user.companyId!);
    return result;
  }),

  /** Rattache un produit existant (vendu seul jusque-là) comme variante du modèle. */
  attachProduct: permissionProcedure("catalog.manage").input(z.object({ id: z.number().int().positive(), productId: z.number().int().positive(), values: valuesInput })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    await db.transaction(async tx => {
      const model = await loadModel(tx, ctx.user.companyId, input.id, true);
      const product = (await tx.select().from(products).where(and(eq(products.id, input.productId), companyScope(products.companyId, ctx.user.companyId))).limit(1))[0];
      if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Produit introuvable." });
      if (product.modelId) throw bad(`${product.name} fait déjà partie d’un modèle.`);
      if (product.productType === "service") throw bad("Un service ne peut pas être une variante.");
      if (!isCompleteVariant(model.axes, input.values)) throw bad("Choisissez une valeur pour chaque axe.");
      const existing = await modelVariants(tx, ctx.user.companyId, model.id);
      if (existing.some((row: any) => variantKey(model.axes, row.variantValues) === variantKey(model.axes, input.values))) throw bad(`La variante « ${variantLabel(model.axes, input.values)} » existe déjà.`);
      const values = Object.fromEntries(model.axes.map(axis => [axis.id, input.values[axis.id]!]));
      await tx.update(products).set({ modelId: model.id, variantValues: values, name: variantProductName(model.name, model.axes, values) }).where(eq(products.id, product.id));
      await audit(tx, ctx.user.companyId, ctx.user.id, "Modification", model.id, `${product.reference} (« ${product.name} ») rattaché au modèle ${model.name} (${variantLabel(model.axes, values)})`);
    });
    return { success: true };
  }),

  /** Sort une variante du modèle : elle redevient un produit vendu seul (stock et historique intacts). */
  detachProduct: permissionProcedure("catalog.manage").input(z.object({ productId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    await db.transaction(async tx => {
      const product = (await tx.select().from(products).where(and(eq(products.id, input.productId), companyScope(products.companyId, ctx.user.companyId))).limit(1))[0];
      if (!product?.modelId) throw new TRPCError({ code: "NOT_FOUND", message: "Variante introuvable." });
      await tx.update(products).set({ modelId: null, variantValues: null }).where(eq(products.id, product.id));
      const remaining = await tx.select({ id: products.id }).from(products).where(and(eq(products.modelId, product.modelId), companyScope(products.companyId, ctx.user.companyId))).limit(1);
      if (!remaining.length) await tx.delete(productModels).where(and(eq(productModels.id, product.modelId), companyScope(productModels.companyId, ctx.user.companyId)));
      await audit(tx, ctx.user.companyId, ctx.user.id, "Modification", product.modelId, `${product.reference} retiré du modèle`);
    });
    return { success: true };
  }),

  /** Dissout le modèle : chaque variante redevient un produit vendu seul. */
  ungroup: permissionProcedure("catalog.manage").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    await db.transaction(async tx => {
      const model = await loadModel(tx, ctx.user.companyId, input.id, true);
      await tx.update(products).set({ modelId: null, variantValues: null }).where(and(eq(products.modelId, model.id), companyScope(products.companyId, ctx.user.companyId)));
      await tx.delete(productModels).where(eq(productModels.id, model.id));
      await audit(tx, ctx.user.companyId, ctx.user.id, "Suppression", model.id, `Modèle ${model.name} dissous (variantes conservées comme produits)`);
    });
    return { success: true };
  }),

  /**
   * Stock et ventes cumulés par taille, couleur… sur tous les modèles (« combien de XL au total ? »).
   * Portée : un entrepôt, ou tous ceux du compte.
   */
  /** Ventes d'un modèle variante par variante sur la période : quantités, chiffre d'affaires, couverture et commande conseillée. */
  performance: permissionProcedure("stock.view").input(z.object({ id: z.number().int().positive(), days: z.number().int().min(1).max(365).default(30), warehouseId: z.number().int().positive().optional(), coverDays: z.number().int().min(1).max(180).default(30) })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const companyId = ctx.user.companyId;
    const model = await loadModel(db, companyId, input.id);
    let ids: number[] | null;
    if (input.warehouseId) { await assertSellerWarehouseAccess(db, ctx.user, input.warehouseId, { permission: "view_stock" }); ids = [input.warehouseId]; }
    else ids = await assignedWarehouseIds(db, ctx.user);
    const variants = await modelVariants(db, companyId, model.id);
    if (!variants.length || (ids && !ids.length)) return { days: input.days, coverDays: input.coverDays, rows: [] as VariantPerformanceRows };
    const variantIds = variants.map((variant: { id: number }) => variant.id);
    const since = new Date(Date.now() - input.days * 86_400_000);
    const [stockRows, soldRows] = await Promise.all([
      ids ? db.select({ productId: warehouseStocks.productId, quantity: sql<number>`coalesce(sum(${warehouseStocks.quantity}), 0)` }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), inArray(warehouseStocks.warehouseId, ids), inArray(warehouseStocks.productId, variantIds))).groupBy(warehouseStocks.productId) : Promise.resolve([] as Array<{ productId: number; quantity: number }>),
      db.select({ productId: saleItems.productId, sold: sql<number>`coalesce(sum(${saleItems.quantity} - ${saleItems.returnedQuantity}), 0)`, revenue: sql<number>`coalesce(sum(${saleItems.lineTotalCents}), 0)`, lastSoldAt: sql<Date | null>`max(${sales.createdAt})` }).from(saleItems).innerJoin(sales, eq(sales.id, saleItems.saleId))
        .where(and(companyScope(sales.companyId, companyId), inArray(sales.status, ["paid", "partial"]), gte(sales.createdAt, since), inArray(saleItems.productId, variantIds), ...(ids ? [inArray(sales.warehouseId, ids)] : []))).groupBy(saleItems.productId),
    ]);
    const stockOf = new Map(stockRows.map(row => [row.productId, Number(row.quantity)]));
    const soldOf = new Map(soldRows.map(row => [row.productId, row]));
    const computed = variantPerformance(variants.map((variant: any) => ({ id: variant.id, sold: Number(soldOf.get(variant.id)?.sold ?? 0), stock: ids ? stockOf.get(variant.id) ?? 0 : Number(variant.quantity) })), input.days, input.coverDays);
    return {
      days: input.days, coverDays: input.coverDays,
      rows: (variants as any[]).map((variant: any, index: number) => ({ ...computed[index]!, reference: variant.reference, variantValues: variant.variantValues as VariantValues | null, label: variantLabel(model.axes, variant.variantValues), revenueCents: Number(soldOf.get(variant.id)?.revenue ?? 0), lastSoldAt: soldOf.get(variant.id)?.lastSoldAt ?? null, unit: variant.unit as string, supplierId: (variant.supplierId ?? null) as number | null })) as VariantPerformanceRows,
    };
  }),

  stockByValue: permissionProcedure("stock.view").input(z.object({ warehouseId: z.number().int().positive().optional(), categoryId: z.number().int().positive().optional(), days: z.number().int().min(1).max(365).default(30) })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const companyId = ctx.user.companyId;
    let ids: number[] | null;
    if (input.warehouseId) { await assertSellerWarehouseAccess(db, ctx.user, input.warehouseId, { permission: "view_stock" }); ids = [input.warehouseId]; }
    else ids = await assignedWarehouseIds(db, ctx.user);
    const empty = { axes: [], models: 0, variants: 0, quantity: 0, stockCostCents: 0, sold: 0, costsHidden: false };
    if (ids && !ids.length) return empty;
    const [models, variants] = await Promise.all([
      db.select({ id: productModels.id, axes: productModels.axes }).from(productModels).where(companyScope(productModels.companyId, companyId)),
      db.select({ id: products.id, modelId: products.modelId, variantValues: products.variantValues, quantity: products.quantity, minimumQuantity: products.minimumQuantity, purchasePriceCents: products.purchasePriceCents, retailPriceCents: products.retailPriceCents }).from(products).where(and(companyScope(products.companyId, companyId), isNotNull(products.modelId), ...(input.categoryId ? [eq(products.categoryId, input.categoryId)] : []))),
    ]);
    if (!variants.length) return empty;
    const variantIds = variants.map(variant => variant.id);
    const since = new Date(Date.now() - input.days * 86_400_000);
    const [stockRows, soldRows] = await Promise.all([
      ids ? db.select({ productId: warehouseStocks.productId, quantity: sql<number>`coalesce(sum(${warehouseStocks.quantity}), 0)` }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), inArray(warehouseStocks.warehouseId, ids), inArray(warehouseStocks.productId, variantIds))).groupBy(warehouseStocks.productId) : Promise.resolve([]),
      db.select({ productId: saleItems.productId, sold: sql<number>`coalesce(sum(${saleItems.quantity} - ${saleItems.returnedQuantity}), 0)`, revenue: sql<number>`coalesce(sum(${saleItems.lineTotalCents}), 0)` }).from(saleItems).innerJoin(sales, eq(sales.id, saleItems.saleId))
        .where(and(companyScope(sales.companyId, companyId), inArray(sales.status, ["paid", "partial"]), gte(sales.createdAt, since), inArray(saleItems.productId, variantIds), ...(ids ? [inArray(sales.warehouseId, ids)] : []))).groupBy(saleItems.productId),
    ]);
    const hideCosts = await hidesPurchaseCosts(db, ctx.user);
    const axesOf = new Map(models.map(model => [model.id, model.axes as VariantAxis[]]));
    const stockOf = new Map(stockRows.map(row => [row.productId, Number(row.quantity)]));
    const soldOf = new Map(soldRows.map(row => [row.productId, row]));
    const rows: VariantStockRow[] = variants.map(variant => ({
      modelId: variant.modelId!, axes: axesOf.get(variant.modelId!) ?? [], values: variant.variantValues,
      quantity: ids ? stockOf.get(variant.id) ?? 0 : variant.quantity, minimumQuantity: variant.minimumQuantity,
      costCents: hideCosts ? 0 : variant.purchasePriceCents, retailCents: variant.retailPriceCents,
      sold: Number(soldOf.get(variant.id)?.sold ?? 0), revenueCents: Number(soldOf.get(variant.id)?.revenue ?? 0),
    }));
    return {
      axes: totalsByValue(rows), models: new Set(rows.map(row => row.modelId)).size, variants: rows.length,
      quantity: rows.reduce((sum, row) => sum + Math.max(0, row.quantity), 0), stockCostCents: rows.reduce((sum, row) => sum + Math.max(0, row.quantity) * row.costCents, 0),
      sold: rows.reduce((sum, row) => sum + row.sold, 0), costsHidden: hideCosts,
    };
  }),

  /** Arrivage saisi dans la grille du modèle : une entrée de stock tracée par case remplie. */
  receiveGrid: permissionProcedure("stock.adjust").input(z.object({
    id: z.number().int().positive(),
    warehouseId: z.number().int().positive().optional(),
    reason: z.string().trim().min(3).max(200),
    lines: z.array(z.object({ productId: z.number().int().positive(), quantity: z.number().int().positive().max(1_000_000) })).min(1, "Saisissez au moins une quantité.").max(MAX_VARIANTS_PER_MODEL),
    lot: z.object({ lotNumber: z.string().trim().min(1).max(80), expiryDate: z.string().refine(isIsoDateOnly, "Date de péremption invalide.") }).optional(),
  })).mutation(async ({ ctx, input }) => {
    if (ctx.user.role === "seller") throw new TRPCError({ code: "FORBIDDEN", message: "Un vendeur ne peut pas enregistrer d’entrée de stock." });
    const db = await requireDb();
    const result = await db.transaction(async tx => {
      const model = await loadModel(tx, ctx.user.companyId, input.id);
      const warehouse = await assertSellerWarehouseAccess(tx, ctx.user, input.warehouseId ?? (await getDefaultWarehouse(tx, ctx.user.companyId)).id, { requireActive: true, permission: "manage_stock" });
      const variants = await modelVariants(tx, ctx.user.companyId, model.id);
      const seen = new Set<number>();
      let units = 0;
      for (const line of input.lines) {
        const variant = variants.find((row: { id: number }) => row.id === line.productId);
        if (!variant) throw bad("Une ligne ne correspond à aucune variante de ce modèle.");
        if (seen.has(variant.id)) throw bad(`${variantLabel(model.axes, variant.variantValues)} apparaît deux fois.`);
        seen.add(variant.id);
        if (variant.productType === "serial") throw bad(`${variantLabel(model.axes, variant.variantValues)} est suivi par numéro de série : enregistrez son entrée dans Mouvements, avec les numéros.`);
        if (variant.productType === "lot" && !input.lot) throw bad("Ces variantes sont suivies par lot : indiquez le numéro de lot et la date de péremption.");
        const local = await creditWarehouseStock(tx, ctx.user.companyId, warehouse.id, variant.id, line.quantity);
        await tx.update(products).set({ quantity: sql`${products.quantity} + ${line.quantity}` }).where(eq(products.id, variant.id));
        if (variant.productType === "lot" && input.lot) await creditLot(tx, ctx.user.companyId, warehouse.id, variant.id, { ...input.lot, quantity: line.quantity, unitCostCents: variant.purchasePriceCents });
        await tx.insert(stockMovements).values({ companyId: ctx.user.companyId, productId: variant.id, warehouseId: warehouse.id, supplierId: null, type: "entry", quantity: line.quantity, previousQuantity: local.previousQuantity, resultingQuantity: local.resultingQuantity, reason: `${input.reason}${input.lot ? ` — lot ${input.lot.lotNumber}` : ""}`.slice(0, 255), createdByUserId: ctx.user.id });
        units += line.quantity;
      }
      await audit(tx, ctx.user.companyId, ctx.user.id, "Mouvement enregistré", model.id, `Entrée par grille ${model.name} : ${units} unité(s) sur ${seen.size} variante(s) dans ${warehouse.name} — ${input.reason}`);
      return { units, variants: seen.size, productIds: Array.from(seen) };
    });
    for (const id of result.productIds) await syncStockAlert(id, ctx.user.companyId!);
    return { units: result.units, variants: result.variants };
  }),

  /** Produits vendus seuls qui peuvent être rattachés à un modèle. */
  attachable: permissionProcedure("catalog.manage").query(async ({ ctx }) => {
    const db = await requireDb();
    return db.select({ id: products.id, name: products.name, reference: products.reference, category: products.category, unit: products.unit, quantity: products.quantity, retailPriceCents: products.retailPriceCents, productType: products.productType }).from(products).where(and(companyScope(products.companyId, ctx.user.companyId), isNull(products.modelId), ne(products.productType, "service"), eq(products.soldByRecipe, false))).orderBy(products.name);
  }),

  /** Regroupe des produits vendus seuls en un modèle : chacun devient une variante (stock, ventes, référence intacts). */
  groupProducts: permissionProcedure("catalog.manage").input(z.object({
    name: z.string().trim().min(2).max(160),
    baseReference: z.string().trim().min(1).max(60),
    axes: z.array(axisInput).min(1).max(5),
    items: z.array(z.object({ productId: z.number().int().positive(), values: valuesInput })).min(2).max(MAX_VARIANTS_PER_MODEL),
  })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const axes = checkedAxes(input.axes);
    return db.transaction(async tx => {
      await assertVariantsEnabled(tx, ctx.user.companyId);
      const ids = input.items.map(item => item.productId);
      if (new Set(ids).size !== ids.length) throw bad("Un produit est choisi deux fois.");
      const rows = await tx.select().from(products).where(and(companyScope(products.companyId, ctx.user.companyId), inArray(products.id, ids))).for("update");
      if (rows.length !== ids.length) throw new TRPCError({ code: "NOT_FOUND", message: "Un des produits est introuvable." });
      const keys = new Set<string>();
      for (const item of input.items) {
        const product = rows.find((row: { id: number }) => row.id === item.productId)!;
        if (product.modelId) throw bad(`${product.name} fait déjà partie d’un modèle.`);
        if (product.productType === "service") throw bad(`${product.name} est un service : il ne peut pas être une variante.`);
        if (product.soldByRecipe) throw bad(`${product.name} est vendu selon sa recette : il ne peut pas être une variante.`);
        if (!isCompleteVariant(axes, item.values)) throw bad(`${product.name} : choisissez une valeur pour chaque axe (${axes.map(axis => axis.name).join(", ")}).`);
        const key = variantKey(axes, item.values);
        if (keys.has(key)) throw bad(`Deux produits correspondent à la même variante « ${variantLabel(axes, item.values)} ».`);
        keys.add(key);
      }
      const inserted = await tx.insert(productModels).values({ companyId: ctx.user.companyId!, name: input.name, baseReference: input.baseReference, axes });
      const modelId = Number(inserted[0].insertId);
      for (const item of input.items) {
        const values = Object.fromEntries(axes.map(axis => [axis.id, item.values[axis.id]!]));
        await tx.update(products).set({ modelId, variantValues: values, name: variantProductName(input.name, axes, values) }).where(eq(products.id, item.productId));
      }
      await audit(tx, ctx.user.companyId, ctx.user.id, "Création", modelId, `Modèle ${input.name} créé en regroupant ${input.items.length} produits : ${rows.map((row: { reference: string }) => row.reference).join(", ")}`);
      return { id: modelId };
    });
  }),
});
