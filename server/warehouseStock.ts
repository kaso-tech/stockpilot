import { and, eq, gt, gte, inArray, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { products, saleItems, sales, stockLots, warehouseReorderThresholds, warehouseStockAlerts, warehouseStocks, warehouses } from "../drizzle/schema";
import { companyScope } from "./companyScope";
import { classifyWarehouseAlertUrgency, normalizeCoverageDays } from "./warehouseAlertUrgency";
import { allocateFefo, weightedAverageCost } from "./lotRules";
import { isExpired, todayIso } from "@shared/expiry";
import { formatQuantity, roundQty } from "@shared/quantity";
import { takeSerials, type SerialExit } from "./serials";

type DbTransaction = any;

export async function getScopedWarehouse(tx: DbTransaction, companyId: number | null, warehouseId: number, options?: { requireActive?: boolean }) {
  const warehouse = (await tx.select().from(warehouses).where(and(eq(warehouses.id, warehouseId), companyScope(warehouses.companyId, companyId))).limit(1))[0];
  if (!warehouse) throw new TRPCError({ code: "NOT_FOUND", message: "Entrepôt introuvable." });
  if (options?.requireActive && !warehouse.active) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cet entrepôt est inactif." });
  return warehouse;
}

export async function getDefaultWarehouse(tx: DbTransaction, companyId: number | null) {
  const warehouse = (await tx.select().from(warehouses).where(and(companyScope(warehouses.companyId, companyId), eq(warehouses.isDefault, true), eq(warehouses.active, true))).limit(1))[0];
  if (!warehouse) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Aucun entrepôt principal actif n’est configuré pour cette entreprise." });
  return warehouse;
}

export async function getScopedProduct(tx: DbTransaction, companyId: number | null, productId: number) {
  const product = (await tx.select().from(products).where(and(eq(products.id, productId), companyScope(products.companyId, companyId))).limit(1))[0];
  if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Produit introuvable." });
  return product;
}

export async function warehouseStockQuantity(tx: DbTransaction, companyId: number | null, warehouseId: number, productId: number) {
  const row = (await tx.select({ quantity: warehouseStocks.quantity }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.warehouseId, warehouseId), eq(warehouseStocks.productId, productId))).limit(1))[0];
  return row?.quantity ?? 0;
}

async function warehouseCoverageDays(tx: DbTransaction, companyId: number | null, warehouseId: number, productId: number, quantity: number) {
  const since = new Date(Date.now() - 1000 * 60 * 60 * 24 * 30);
  const sold = (await tx.select({ quantity: sql<number>`coalesce(sum(${saleItems.quantity}), 0)` }).from(saleItems).innerJoin(sales, eq(sales.id, saleItems.saleId)).where(and(companyScope(sales.companyId, companyId), eq(sales.warehouseId, warehouseId), eq(saleItems.productId, productId), inArray(sales.status, ["paid", "partial"]), gte(sales.createdAt, since))))[0];
  return normalizeCoverageDays(quantity, Number(sold?.quantity ?? 0));
}

export async function syncWarehouseStockAlert(tx: DbTransaction, companyId: number | null, warehouseId: number, productId: number, observedQuantity?: number) {
  const quantity = observedQuantity ?? await warehouseStockQuantity(tx, companyId, warehouseId, productId);
  const thresholdRow = (await tx.select({ threshold: warehouseReorderThresholds.threshold }).from(warehouseReorderThresholds).where(and(companyScope(warehouseReorderThresholds.companyId, companyId), eq(warehouseReorderThresholds.warehouseId, warehouseId), eq(warehouseReorderThresholds.productId, productId))).limit(1))[0];
  const threshold = thresholdRow?.threshold ?? 0;
  if (threshold > 0 && quantity <= threshold) {
    const coverageDays = await warehouseCoverageDays(tx, companyId, warehouseId, productId, quantity);
    const urgency = classifyWarehouseAlertUrgency(coverageDays, quantity);
    const existing = (await tx.select({ status: warehouseStockAlerts.status }).from(warehouseStockAlerts).where(and(companyScope(warehouseStockAlerts.companyId, companyId), eq(warehouseStockAlerts.warehouseId, warehouseId), eq(warehouseStockAlerts.productId, productId))).limit(1))[0];
    const reactivated = existing?.status === "resolved";
    const update: Record<string, unknown> = { threshold, observedQuantity: quantity, coverageDays: coverageDays === null ? null : String(coverageDays), urgency, status: "active", resolvedAt: null, updatedAt: new Date() };
    if (reactivated) Object.assign(update, { triggeredAt: new Date(), acknowledgedAt: null, acknowledgedByUserId: null });
    await tx.insert(warehouseStockAlerts).values({ companyId: companyId!, warehouseId, productId, threshold, observedQuantity: quantity, coverageDays: coverageDays === null ? null : String(coverageDays), urgency, status: "active" }).onDuplicateKeyUpdate({ set: update });
  } else {
    await tx.update(warehouseStockAlerts).set({ observedQuantity: quantity, threshold, status: "resolved", resolvedAt: new Date(), updatedAt: new Date() }).where(and(companyScope(warehouseStockAlerts.companyId, companyId), eq(warehouseStockAlerts.warehouseId, warehouseId), eq(warehouseStockAlerts.productId, productId), eq(warehouseStockAlerts.status, "active")));
  }
  return { quantity, threshold, active: threshold > 0 && quantity <= threshold };
}

/** Débite le stock avec une clause conditionnelle pour bloquer les sorties concurrentes insuffisantes. */
export async function debitWarehouseStock(tx: DbTransaction, companyId: number | null, warehouseId: number, productId: number, quantity: number, options: { /** Ventes et transferts : un lot périmé ne sort pas (il se retire depuis « Péremptions »). */ excludeExpired?: boolean; label?: string; /** Produit à numéros de série : unités choisies et ce qu’elles deviennent (sinon : retrait, unités sans numéro d’abord). */ serials?: SerialExit } = {}) {
  const allLots = await tx.select().from(stockLots).where(and(companyScope(stockLots.companyId, companyId), eq(stockLots.warehouseId, warehouseId), eq(stockLots.productId, productId), gt(stockLots.quantity, 0))).orderBy(sql`${stockLots.expiryDate} IS NULL`, sql`${stockLots.expiryDate} ASC`, stockLots.receivedAt).for("update");
  const sourceStock = (await tx.select().from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.warehouseId, warehouseId), eq(warehouseStocks.productId, productId))).limit(1))[0];
  let lots = allLots;
  // Seuls les produits « Lot et péremption » sont bloqués à la date de péremption.
  const tracksExpiry = options.excludeExpired && (await tx.select({ productType: products.productType }).from(products).where(and(companyScope(products.companyId, companyId), eq(products.id, productId))).limit(1))[0]?.productType === "lot";
  if (tracksExpiry) {
    const today = todayIso();
    const expiredQuantity = allLots.filter((lot: { expiryDate: string | null }) => isExpired(lot.expiryDate, today)).reduce((sum: number, lot: { quantity: number }) => roundQty(sum + lot.quantity), 0);
    lots = allLots.filter((lot: { expiryDate: string | null }) => !isExpired(lot.expiryDate, today));
    const available = Math.max(0, roundQty(Number(sourceStock?.quantity ?? 0) - expiredQuantity));
    if (expiredQuantity > 0 && quantity > available) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${options.label ? `« ${options.label} » : ` : ""}${formatQuantity(expiredQuantity)} unité(s) périmée(s) ne peuvent pas sortir. Disponible : ${formatQuantity(available)}. Retirez les lots périmés depuis Péremptions.` });
  }
  // Numéros de série : on choisit les unités avant de débiter, sur le stock de l'entrepôt avant la sortie.
  const productRow = (await tx.select({ productType: products.productType }).from(products).where(eq(products.id, productId)).limit(1))[0];
  const serialNumbers = productRow?.productType === "serial" ? await takeSerials(tx, companyId, warehouseId, productId, quantity, Number(sourceStock?.quantity ?? 0), options.serials, options.label) : [];
  const trackedQuantity = lots.reduce((sum: number, lot: { quantity: number }) => roundQty(sum + lot.quantity), 0);
  const trackedToConsume = Math.min(quantity, trackedQuantity);
  const lotAllocations: Array<{ lotNumber: string; expiryDate: string | null; quantity: number; unitCostCents: number }> = [];
  if (trackedToConsume > 0) {
    const allocations = allocateFefo(lots, trackedToConsume);
    for (const allocation of allocations) {
      const lot = lots.find((candidate: { id: number }) => candidate.id === allocation.lotId);
      if (!lot) continue;
      lotAllocations.push({ lotNumber: lot.lotNumber, expiryDate: lot.expiryDate, quantity: allocation.quantity, unitCostCents: lot.unitCostCents });
      const changed = await tx.update(stockLots).set({ quantity: roundQty(lot.quantity - allocation.quantity) }).where(and(eq(stockLots.id, lot.id), companyScope(stockLots.companyId, companyId), gte(stockLots.quantity, allocation.quantity)));
      const lotAffected = Number((changed as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0);
      if (!lotAffected) throw new TRPCError({ code: "CONFLICT", message: "Un lot a changé pendant la sortie. Réessayez." });
    }
  }
  const result = await tx.update(warehouseStocks)
    .set({ quantity: sql`${warehouseStocks.quantity} - ${quantity}` })
    .where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.warehouseId, warehouseId), eq(warehouseStocks.productId, productId), gte(warehouseStocks.quantity, quantity)));
  const affected = Number((result as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0);
  if (!affected) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Stock insuffisant dans l’entrepôt source." });
  const resultingQuantity = await warehouseStockQuantity(tx, companyId, warehouseId, productId);
  await syncWarehouseStockAlert(tx, companyId, warehouseId, productId, resultingQuantity);
  return { previousQuantity: roundQty(resultingQuantity + quantity), resultingQuantity, lotAllocations, serialNumbers, unitCostCents: Number(sourceStock?.averageCostCents ?? 0) };
}

/** Crédit atomiquement une ligne de stock, en la créant au besoin. */
export async function creditWarehouseStock(tx: DbTransaction, companyId: number | null, warehouseId: number, productId: number, quantity: number, unitCostCents?: number) {
  await tx.select({ id: products.id }).from(products).where(and(eq(products.id, productId), companyScope(products.companyId, companyId))).limit(1).for("update");
  const current = (await tx.select({ quantity: warehouseStocks.quantity, averageCostCents: warehouseStocks.averageCostCents }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.warehouseId, warehouseId), eq(warehouseStocks.productId, productId))).limit(1))[0];
  const averageCostCents = unitCostCents === undefined ? current?.averageCostCents ?? 0 : weightedAverageCost(current?.quantity ?? 0, current?.averageCostCents ?? 0, quantity, unitCostCents);
  await tx.insert(warehouseStocks).values({ companyId, warehouseId, productId, quantity, averageCostCents })
    .onDuplicateKeyUpdate({ set: { quantity: sql`${warehouseStocks.quantity} + ${quantity}`, averageCostCents } });
  const resultingQuantity = await warehouseStockQuantity(tx, companyId, warehouseId, productId);
  await syncWarehouseStockAlert(tx, companyId, warehouseId, productId, resultingQuantity);
  return { previousQuantity: roundQty(resultingQuantity - quantity), resultingQuantity };
}

export function transferNumber() {
  return `TRF-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
}

/**
 * Règle unique « sous le seuil » d'un entrepôt (accueil, page Alertes) : produit stocké dans l'entrepôt
 * dont la quantité locale est inférieure ou égale au seuil de l'entrepôt, ou à défaut au seuil minimum
 * de la fiche produit.
 */
export async function warehouseLowStock(db: DbTransaction, companyId: number | null, warehouseId: number) {
  const [stocks, overrides, catalog] = await Promise.all([
    db.select({ productId: warehouseStocks.productId, quantity: warehouseStocks.quantity }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.warehouseId, warehouseId))),
    db.select({ productId: warehouseReorderThresholds.productId, threshold: warehouseReorderThresholds.threshold }).from(warehouseReorderThresholds).where(and(companyScope(warehouseReorderThresholds.companyId, companyId), eq(warehouseReorderThresholds.warehouseId, warehouseId))),
    db.select({ id: products.id, minimumQuantity: products.minimumQuantity, productType: products.productType }).from(products).where(companyScope(products.companyId, companyId)),
  ]);
  const thresholds = new Map<number, number>();
  // Un service n'a pas de stock : jamais en alerte.
  const services = new Set(catalog.filter((product: { productType?: string }) => product.productType === "service").map((product: { id: number }) => product.id));
  for (const product of catalog) if (!services.has(product.id)) thresholds.set(product.id, product.minimumQuantity);
  for (const override of overrides) if (override.threshold > 0 && !services.has(override.productId)) thresholds.set(override.productId, override.threshold);
  const low = new Map<number, { quantity: number; threshold: number }>();
  for (const stock of stocks) {
    const threshold = thresholds.get(stock.productId);
    if (threshold !== undefined && stock.quantity <= threshold) low.set(stock.productId, { quantity: stock.quantity, threshold });
  }
  return { low, thresholds };
}

/** Produits listés d’un dépôt en mode « produits choisis » : ses lignes de stock, même à 0. */
export function assortmentProductIds(stockRows: Array<{ productId: number }>) {
  return new Set(stockRows.map(row => row.productId));
}

/** Retire de la sélection : seulement les lignes à 0 ; un produit qui a encore du stock reste listé. */
export function assortmentChanges(current: Array<{ productId: number; quantity: number }>, selectedIds: readonly number[]) {
  const selected = new Set(selectedIds);
  const existing = new Set(current.map(row => row.productId));
  const toAdd = Array.from(selected).filter(id => !existing.has(id));
  const toRemove = current.filter(row => !selected.has(row.productId) && row.quantity === 0).map(row => row.productId);
  const keptWithStock = current.filter(row => !selected.has(row.productId) && row.quantity !== 0).map(row => row.productId);
  return { toAdd, toRemove, keptWithStock };
}

/**
 * Enregistre les produits proposés par un dépôt. En mode « selected », les produits cochés reçoivent une ligne
 * de stock à 0 et les produits décochés sans stock sont retirés (avec leurs seuils et alertes locaux).
 */
export async function saveWarehouseAssortment(tx: DbTransaction, companyId: number | null, warehouseId: number, scope: "all" | "selected", productIds: readonly number[]) {
  await tx.update(warehouses).set({ productScope: scope }).where(and(eq(warehouses.id, warehouseId), companyScope(warehouses.companyId, companyId)));
  if (scope === "all") return { added: 0, removed: 0, keptWithStock: 0 };
  const unique = Array.from(new Set(productIds));
  const valid = new Set<number>();
  for (let index = 0; index < unique.length; index += 1000) {
    const chunk = unique.slice(index, index + 1000);
    const rows = await tx.select({ id: products.id }).from(products).where(and(inArray(products.id, chunk), companyScope(products.companyId, companyId)));
    rows.forEach((row: { id: number }) => valid.add(row.id));
  }
  if (valid.size !== unique.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Certains produits sélectionnés sont introuvables." });
  const current = await tx.select({ productId: warehouseStocks.productId, quantity: warehouseStocks.quantity }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.warehouseId, warehouseId)));
  const { toAdd, toRemove, keptWithStock } = assortmentChanges(current, unique);
  for (let index = 0; index < toAdd.length; index += 500) {
    await tx.insert(warehouseStocks).values(toAdd.slice(index, index + 500).map(productId => ({ companyId: companyId!, warehouseId, productId, quantity: 0 }))).onDuplicateKeyUpdate({ set: { productId: sql`${warehouseStocks.productId}` } });
  }
  for (let index = 0; index < toRemove.length; index += 1000) {
    const chunk = toRemove.slice(index, index + 1000);
    const where = (table: typeof warehouseStocks | typeof warehouseReorderThresholds | typeof warehouseStockAlerts) => and(companyScope(table.companyId, companyId), eq(table.warehouseId, warehouseId), inArray(table.productId, chunk));
    await tx.delete(warehouseStocks).where(and(where(warehouseStocks), eq(warehouseStocks.quantity, 0)));
    await tx.delete(warehouseReorderThresholds).where(where(warehouseReorderThresholds));
    await tx.delete(warehouseStockAlerts).where(where(warehouseStockAlerts));
  }
  return { added: toAdd.length, removed: toRemove.length, keptWithStock: keptWithStock.length };
}

/** Ajoute des unités à un lot de l'entrepôt (même numéro et même date), en le créant au besoin. */
export async function creditLot(tx: DbTransaction, companyId: number | null, warehouseId: number, productId: number, lot: { lotNumber: string; expiryDate: string | null; quantity: number; unitCostCents?: number }) {
  if (lot.quantity <= 0) return;
  const existing = (await tx.select({ id: stockLots.id }).from(stockLots).where(and(companyScope(stockLots.companyId, companyId), eq(stockLots.warehouseId, warehouseId), eq(stockLots.productId, productId), eq(stockLots.lotNumber, lot.lotNumber), lot.expiryDate ? eq(stockLots.expiryDate, lot.expiryDate) : sql`${stockLots.expiryDate} IS NULL`)).limit(1).for("update"))[0];
  if (existing) await tx.update(stockLots).set({ quantity: sql`${stockLots.quantity} + ${lot.quantity}` }).where(eq(stockLots.id, existing.id));
  else await tx.insert(stockLots).values({ companyId: companyId!, warehouseId, productId, lotNumber: lot.lotNumber, expiryDate: lot.expiryDate, quantity: lot.quantity, unitCostCents: lot.unitCostCents ?? 0 });
}
