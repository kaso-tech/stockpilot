import { TRPCError } from "@trpc/server";
import { and, eq, gt, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, productModels, productPackagings, productPriceTiers, products, productSerials, saleSettings, stockLots, stockMovements, warehouses, warehouseStocks } from "../drizzle/schema";
import { isCompleteVariant, MAX_VARIANTS_PER_MODEL, normalizeVariantAxes, variantKey, variantLabel, variantProductName, type VariantAxis, type VariantValues } from "@shared/variants";
import { formatQuantity, roundQty } from "@shared/quantity";
import { companyScope } from "./companyScope";
import { assertSubscriptionQuota } from "./subscriptionQuotas";
import { creditLot, creditWarehouseStock, syncWarehouseStockAlert, warehouseStockQuantity } from "./warehouseStock";

/**
 * Passage d'un produit vendu seul à un modèle à variantes.
 * Le produit garde son identité (stock, ventes, référence, code-barres) et devient la première variante ;
 * les autres variantes reprennent ses réglages. Le stock déjà en rayon peut être réparti entre les variantes
 * (par entrepôt, par lot, ou unité par unité pour les numéros de série).
 */

const bad = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });
const money = z.number().int().min(0).max(2_000_000_000);
const quantity = z.number().positive().max(1_000_000);

export const variantConversionInput = z.object({
  /** Nom du modèle (par défaut, le nom actuel du produit). */
  modelName: z.string().trim().min(2).max(160).optional(),
  baseReference: z.string().trim().min(1).max(60),
  axes: z.array(z.object({ id: z.string().max(24).optional(), name: z.string().max(60), values: z.array(z.string().max(60)).max(60) })).min(1).max(5),
  /** Variante que représente le produit actuel. */
  values: z.record(z.string().max(24), z.string().max(60)),
  variants: z.array(z.object({
    values: z.record(z.string().max(24), z.string().max(60)),
    reference: z.string().trim().min(2).max(80),
    retailPriceCents: money.optional(),
    wholesalePriceCents: money.optional(),
    purchasePriceCents: money.optional(),
    /** Stock neuf (création du produit seulement). */
    initialQuantity: z.number().min(0).max(1_000_000).default(0),
    /** Stock existant déplacé depuis le produit actuel : entrepôt, et lot pour un produit suivi par lot. */
    moves: z.array(z.object({ warehouseId: z.number().int().positive(), lotId: z.number().int().positive().nullable().optional(), quantity })).max(500).default([]),
    /** Numéros de série (unités en stock) qui appartiennent en fait à cette variante. */
    serialIds: z.array(z.number().int().positive()).max(5000).default([]),
  })).min(1).max(MAX_VARIANTS_PER_MODEL - 1),
});
export type VariantConversion = z.infer<typeof variantConversionInput>;

type Bucket = { warehouseId: number; warehouseName: string; lotId: number | null; lotNumber: string | null; expiryDate: string | null; quantity: number };

/** Stock répartissable du produit : un bloc par entrepôt (et par lot pour un produit suivi par lot). */
export async function stockBuckets(tx: any, companyId: number | null, productId: number): Promise<Bucket[]> {
  const [stocks, lots, warehouseRows] = await Promise.all([
    tx.select({ warehouseId: warehouseStocks.warehouseId, quantity: warehouseStocks.quantity }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.productId, productId), gt(warehouseStocks.quantity, 0))),
    tx.select().from(stockLots).where(and(companyScope(stockLots.companyId, companyId), eq(stockLots.productId, productId), gt(stockLots.quantity, 0))).orderBy(stockLots.expiryDate, stockLots.id),
    tx.select({ id: warehouses.id, name: warehouses.name }).from(warehouses).where(companyScope(warehouses.companyId, companyId)),
  ]);
  const nameOf = (id: number) => warehouseRows.find((row: { id: number }) => row.id === id)?.name ?? `Entrepôt ${id}`;
  const buckets: Bucket[] = [];
  for (const stock of stocks as Array<{ warehouseId: number; quantity: number }>) {
    const own = (lots as any[]).filter(lot => lot.warehouseId === stock.warehouseId);
    for (const lot of own) buckets.push({ warehouseId: stock.warehouseId, warehouseName: nameOf(stock.warehouseId), lotId: lot.id, lotNumber: lot.lotNumber, expiryDate: lot.expiryDate, quantity: Number(lot.quantity) });
    const untracked = roundQty(Number(stock.quantity) - own.reduce((sum, lot) => sum + Number(lot.quantity), 0));
    if (untracked > 0) buckets.push({ warehouseId: stock.warehouseId, warehouseName: nameOf(stock.warehouseId), lotId: null, lotNumber: null, expiryDate: null, quantity: untracked });
  }
  return buckets.sort((left, right) => left.warehouseName.localeCompare(right.warehouseName, "fr") || (left.lotId === null ? 1 : 0) - (right.lotId === null ? 1 : 0));
}

const bucketKey = (warehouseId: number, lotId: number | null | undefined) => `${warehouseId}:${lotId ?? "-"}`;

/** Vérifie la répartition demandée sans rien modifier : chaque bloc reste positif. */
export function checkMoves(buckets: readonly Bucket[], requested: ReadonlyArray<{ warehouseId: number; lotId?: number | null; quantity: number }>, decimal: boolean) {
  const totals = new Map<string, number>();
  for (const move of requested) {
    if (!decimal && !Number.isInteger(move.quantity)) throw bad("Ce produit se compte à l’unité : répartissez des quantités entières.");
    const key = bucketKey(move.warehouseId, move.lotId);
    totals.set(key, roundQty((totals.get(key) ?? 0) + move.quantity));
  }
  for (const [key, total] of Array.from(totals.entries())) {
    const bucket = buckets.find(item => bucketKey(item.warehouseId, item.lotId) === key);
    if (!bucket) throw bad("Une partie du stock à répartir n’existe plus. Rechargez la page.");
    if (total > bucket.quantity) throw bad(`${bucket.warehouseName}${bucket.lotNumber ? ` · lot ${bucket.lotNumber}` : ""} : ${formatQuantity(total)} à répartir pour ${formatQuantity(bucket.quantity)} en stock.`);
  }
}

async function moveStock(tx: any, companyId: number | null, userId: number, source: { id: number; reference: string }, target: { id: number; reference: string }, warehouseId: number, amount: number, lot: { id: number; lotNumber: string; expiryDate: string | null; unitCostCents: number } | null) {
  const sourceRow = (await tx.select({ averageCostCents: warehouseStocks.averageCostCents }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.warehouseId, warehouseId), eq(warehouseStocks.productId, source.id))).limit(1))[0];
  const debited = await tx.update(warehouseStocks).set({ quantity: sql`${warehouseStocks.quantity} - ${amount}` }).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.warehouseId, warehouseId), eq(warehouseStocks.productId, source.id), gte(warehouseStocks.quantity, amount)));
  if (!Number((debited as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0)) throw new TRPCError({ code: "CONFLICT", message: "Le stock a changé pendant la répartition. Réessayez." });
  if (lot) {
    const lotDebited = await tx.update(stockLots).set({ quantity: sql`${stockLots.quantity} - ${amount}` }).where(and(eq(stockLots.id, lot.id), companyScope(stockLots.companyId, companyId), gte(stockLots.quantity, amount)));
    if (!Number((lotDebited as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0)) throw new TRPCError({ code: "CONFLICT", message: "Un lot a changé pendant la répartition. Réessayez." });
    await creditLot(tx, companyId, warehouseId, target.id, { lotNumber: lot.lotNumber, expiryDate: lot.expiryDate, quantity: amount, unitCostCents: lot.unitCostCents });
  }
  const credited = await creditWarehouseStock(tx, companyId, warehouseId, target.id, amount, Number(sourceRow?.averageCostCents ?? 0));
  await tx.update(products).set({ quantity: sql`${products.quantity} - ${amount}` }).where(eq(products.id, source.id));
  await tx.update(products).set({ quantity: sql`${products.quantity} + ${amount}` }).where(eq(products.id, target.id));
  const remaining = await warehouseStockQuantity(tx, companyId, warehouseId, source.id);
  await syncWarehouseStockAlert(tx, companyId, warehouseId, source.id, remaining);
  const lotNote = lot ? ` (lot ${lot.lotNumber})` : "";
  await tx.insert(stockMovements).values([
    { companyId, productId: source.id, warehouseId, supplierId: null, type: "exit", quantity: amount, previousQuantity: roundQty(remaining + amount), resultingQuantity: remaining, reason: `Répartition en variantes : vers ${target.reference}${lotNote}`, createdByUserId: userId },
    { companyId, productId: target.id, warehouseId, supplierId: null, type: "entry", quantity: amount, previousQuantity: credited.previousQuantity, resultingQuantity: credited.resultingQuantity, reason: `Répartition en variantes : depuis ${source.reference}${lotNote}`, createdByUserId: userId },
  ]);
}

/**
 * Transforme le produit en modèle à variantes, dans la transaction appelante.
 * `initial` : création du produit (stock neuf des nouvelles variantes dans cet entrepôt, avec ce lot).
 */
export async function convertProductToVariants(tx: any, companyId: number, userId: number, productId: number, input: VariantConversion, initial?: { warehouseId: number; lot?: { lotNumber: string; expiryDate: string } }) {
  const settings = (await tx.select({ variantsEnabled: saleSettings.variantsEnabled }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  if (!settings?.variantsEnabled) throw bad("Les produits à variantes ne sont pas activés. Activez-les dans Paramètres › Types de produits.");
  const product = (await tx.select().from(products).where(and(eq(products.id, productId), companyScope(products.companyId, companyId))).limit(1).for("update"))[0];
  if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Produit introuvable." });
  if (product.modelId) throw bad("Ce produit a déjà des variantes : ajoutez-en depuis la page du modèle.");
  if (product.productType === "service") throw bad("Un service n’a pas de stock : il ne peut pas avoir de variantes.");
  if (product.soldByRecipe) throw bad("Ce produit est vendu selon sa recette : il ne peut pas avoir de variantes.");

  let axes: VariantAxis[];
  try { axes = normalizeVariantAxes(input.axes); } catch (error) { throw bad(error instanceof Error ? error.message : "Axes invalides."); }
  const pick = (values: VariantValues) => Object.fromEntries(axes.map(axis => [axis.id, values[axis.id]!]));
  if (!isCompleteVariant(axes, input.values)) throw bad(`Indiquez à quelle variante correspond « ${product.name} » (${axes.map(axis => axis.name).join(", ")}).`);
  const keys = new Set([variantKey(axes, input.values)]);
  const references = new Set([product.reference.toLowerCase()]);
  for (const variant of input.variants) {
    if (!isCompleteVariant(axes, variant.values)) throw bad(`Variante incomplète : choisissez une valeur pour chaque axe (${axes.map(axis => axis.name).join(", ")}).`);
    const key = variantKey(axes, variant.values);
    if (keys.has(key)) throw bad(`La variante « ${variantLabel(axes, variant.values)} » est en double.`);
    keys.add(key);
    if (references.has(variant.reference.toLowerCase())) throw bad(`La référence ${variant.reference} est utilisée deux fois.`);
    references.add(variant.reference.toLowerCase());
    if (variant.initialQuantity > 0 && !initial) throw bad("Le stock d’une variante existante se répartit ; le stock neuf entre par une réception.");
    if (product.productType === "serial" && (variant.moves.length || variant.initialQuantity > 0)) throw bad("Produit suivi par numéro de série : choisissez les numéros de chaque variante.");
    if (product.productType !== "serial" && variant.serialIds.length) throw bad("Seuls les produits suivis par numéro de série se répartissent par numéro.");
    if (product.productType === "lot" && variant.initialQuantity > 0 && !initial?.lot) throw bad("Indiquez le lot et la date de péremption du stock initial.");
    if (!product.decimalQuantities && !Number.isInteger(variant.initialQuantity)) throw bad("Ce produit se compte à l’unité : saisissez des quantités entières.");
  }
  const taken = await tx.select({ reference: products.reference }).from(products).where(and(companyScope(products.companyId, companyId), inArray(products.reference, input.variants.map(variant => variant.reference))));
  if (taken.length) throw new TRPCError({ code: "CONFLICT", message: `Référence déjà utilisée : ${taken.map((row: { reference: string }) => row.reference).join(", ")}.` });
  await assertSubscriptionQuota(tx, companyId, "products", input.variants.length);

  // Stock existant à répartir : contrôle d'ensemble avant toute écriture.
  const buckets = await stockBuckets(tx, companyId, product.id);
  checkMoves(buckets, input.variants.flatMap(variant => variant.moves), Boolean(product.decimalQuantities));
  if (product.productType !== "lot" && input.variants.some(variant => variant.moves.some(move => move.lotId))) throw bad("Ce produit n’est pas suivi par lot.");
  const serialIds = input.variants.flatMap(variant => variant.serialIds);
  if (new Set(serialIds).size !== serialIds.length) throw bad("Un numéro de série est attribué à deux variantes.");
  const serialRows = serialIds.length ? await tx.select({ id: productSerials.id, warehouseId: productSerials.warehouseId, serialNumber: productSerials.serialNumber }).from(productSerials).where(and(companyScope(productSerials.companyId, companyId), eq(productSerials.productId, product.id), eq(productSerials.status, "in_stock"), inArray(productSerials.id, serialIds))) : [];
  if (serialRows.length !== serialIds.length) throw bad("Certains numéros de série ne sont plus en stock. Rechargez la page.");

  const modelName = input.modelName?.trim() || product.name;
  const inserted = await tx.insert(productModels).values({ companyId, name: modelName, baseReference: input.baseReference.trim(), axes });
  const modelId = Number(inserted[0].insertId);
  const currentValues = pick(input.values);
  await tx.update(products).set({ modelId, variantValues: currentValues, name: variantProductName(modelName, axes, currentValues) }).where(eq(products.id, product.id));

  const { id: _id, reference: _reference, name: _name, barcode: _barcode, quantity: _quantity, imageUrl: _imageUrl, imageThumbUrl: _imageThumbUrl, modelId: _modelId, variantValues: _values, createdAt: _createdAt, updatedAt: _updatedAt, ...template } = product;
  const [stockRows, tiers, packagings, lots] = await Promise.all([
    tx.select({ warehouseId: warehouseStocks.warehouseId }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.productId, product.id))),
    tx.select().from(productPriceTiers).where(eq(productPriceTiers.productId, product.id)),
    tx.select().from(productPackagings).where(and(companyScope(productPackagings.companyId, companyId), eq(productPackagings.productId, product.id))),
    tx.select().from(stockLots).where(and(companyScope(stockLots.companyId, companyId), eq(stockLots.productId, product.id))),
  ]);
  const warehouseIds = Array.from(new Set<number>([...stockRows.map((row: { warehouseId: number }) => row.warehouseId), ...(initial ? [initial.warehouseId] : [])]));
  const source = { id: product.id, reference: product.reference };
  const ids: number[] = [];
  for (const variant of input.variants) {
    const values = pick(variant.values);
    const result = await tx.insert(products).values({
      ...template,
      companyId,
      modelId,
      variantValues: values,
      reference: variant.reference,
      name: variantProductName(modelName, axes, values),
      barcode: null,
      quantity: 0,
      retailPriceCents: variant.retailPriceCents ?? product.retailPriceCents,
      wholesalePriceCents: variant.wholesalePriceCents ?? product.wholesalePriceCents,
      purchasePriceCents: variant.purchasePriceCents ?? product.purchasePriceCents,
    });
    const id = Number(result[0].insertId);
    ids.push(id);
    if (warehouseIds.length) await tx.insert(warehouseStocks).values(warehouseIds.map(warehouseId => ({ companyId, warehouseId, productId: id, quantity: 0 })));
    if (tiers.length) await tx.insert(productPriceTiers).values(tiers.map(({ id: _tierId, createdAt: _c, updatedAt: _u, ...tier }: any) => ({ ...tier, productId: id })));
    // Le code-barres d'un conditionnement reste au produit d'origine (il est unique).
    if (packagings.length) await tx.insert(productPackagings).values(packagings.map(({ id: _packagingId, createdAt: _c, updatedAt: _u, ...packaging }: any) => ({ ...packaging, productId: id, barcode: null })));
    const target = { id, reference: variant.reference };
    if (initial && variant.initialQuantity > 0) {
      await creditWarehouseStock(tx, companyId, initial.warehouseId, id, variant.initialQuantity, variant.purchasePriceCents ?? product.purchasePriceCents);
      await tx.update(products).set({ quantity: sql`${products.quantity} + ${variant.initialQuantity}` }).where(eq(products.id, id));
      if (product.productType === "lot" && initial.lot) await creditLot(tx, companyId, initial.warehouseId, id, { ...initial.lot, quantity: variant.initialQuantity, unitCostCents: variant.purchasePriceCents ?? product.purchasePriceCents });
    }
    for (const move of variant.moves) {
      const lot = move.lotId ? lots.find((row: { id: number; warehouseId: number }) => row.id === move.lotId && row.warehouseId === move.warehouseId) : null;
      if (move.lotId && !lot) throw bad("Lot introuvable dans cet entrepôt.");
      await moveStock(tx, companyId, userId, source, target, move.warehouseId, move.quantity, lot ?? null);
    }
    if (variant.serialIds.length) {
      const own = serialRows.filter((row: { id: number }) => variant.serialIds.includes(row.id));
      const byWarehouse = new Map<number, number[]>();
      for (const row of own) { if (!row.warehouseId) throw bad(`Le numéro ${row.serialNumber} n’est rattaché à aucun entrepôt.`); byWarehouse.set(row.warehouseId, [...(byWarehouse.get(row.warehouseId) ?? []), row.id]); }
      for (const [warehouseId, group] of Array.from(byWarehouse.entries())) {
        const changed = await tx.update(productSerials).set({ productId: id }).where(and(inArray(productSerials.id, group), eq(productSerials.productId, product.id), eq(productSerials.status, "in_stock")));
        if (Number((changed as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0) !== group.length) throw new TRPCError({ code: "CONFLICT", message: "Des numéros de série ont changé pendant la répartition. Réessayez." });
        await moveStock(tx, companyId, userId, source, target, warehouseId, group.length, null);
      }
    }
  }
  const moved = input.variants.reduce((sum, variant) => sum + variant.moves.reduce((total, move) => total + move.quantity, 0) + variant.serialIds.length, 0);
  await tx.insert(auditLogs).values({ companyId, actorUserId: userId, action: "Création", entityType: "Modèle à variantes", entityId: String(modelId), detail: `${product.reference} (« ${product.name} ») devient le modèle ${modelName} : ${variantLabel(axes, currentValues)} + ${ids.length} variante(s)${moved > 0 ? `, ${formatQuantity(roundQty(moved))} unité(s) de stock réparties` : ""}`.slice(0, 1000) });
  return { modelId, productIds: [product.id, ...ids] };
}
