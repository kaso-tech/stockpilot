import { TRPCError } from "@trpc/server";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, products, productModels, saleSettings, warehouses, warehouseStocks } from "../../drizzle/schema";
import { isCompleteVariant, mergeAxes, MAX_VARIANTS_PER_MODEL, normalizeVariantAxes, variantKey, variantLabel, variantProductName, type VariantAxis, type VariantValues } from "@shared/variants";
import { assertProductTypeAllowed, hidesPurchaseCosts, resolveCatalogRefs, syncStockAlert } from "../catalogHelpers";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { isIsoDateOnly } from "../lotRules";
import { assertSubscriptionQuota } from "../subscriptionQuotas";
import { creditLot, getDefaultWarehouse, getScopedWarehouse } from "../warehouseStock";
import { permissionProcedure, router } from "../_core/trpc";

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

  /** Produits vendus seuls qui peuvent être rattachés à un modèle. */
  attachable: permissionProcedure("catalog.manage").query(async ({ ctx }) => {
    const db = await requireDb();
    return db.select({ id: products.id, name: products.name, reference: products.reference }).from(products).where(and(companyScope(products.companyId, ctx.user.companyId), isNull(products.modelId), ne(products.productType, "service"))).orderBy(products.name);
  }),
});
