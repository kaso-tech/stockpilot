import { and, eq, inArray, isNull, like, not } from "drizzle-orm";
import {
  inventoryItems, productPriceTiers, products, purchaseOrderItems, saleItems, saleReturnItems, stockAlerts, stockLots, stockLotWriteOffs, productModels, productSerials, productSerialEvents, productPackagings,
  stockMovements, stockTransferItems, warehouseReorderThresholds, warehouseStockAlerts, warehouseStocks,
} from "../drizzle/schema";
import { companyScope } from "./companyScope";

type Db = any;
type CompanyId = Parameters<typeof companyScope>[1];
const CHUNK = 1000;

function chunks<T>(values: readonly T[]) {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += CHUNK) result.push(values.slice(index, index + CHUNK) as T[]);
  return result;
}

/** Traces laissées par d'anciennes réinitialisations d'entrepôt : elles ne comptent pas comme un historique. */
export const resetTraceMovement = () => and(isNull(stockMovements.warehouseId), eq(stockMovements.type, "adjustment"), like(stockMovements.reason, "Réinitialisation de l’entrepôt%"))!;

export type ProductBlockReason = "movements" | "sales" | "purchases" | "transfers" | "inventories";
export const PRODUCT_BLOCK_LABELS: Record<ProductBlockReason, string> = {
  movements: "a des mouvements de stock",
  sales: "figure sur des ventes, factures ou devis",
  purchases: "figure sur des bons de commande",
  transfers: "figure sur des transferts",
  inventories: "figure sur des inventaires",
};

/** Raison la plus parlante, dans l'ordre où l'utilisateur la comprend le mieux. */
export function firstBlockReason(reasons: ReadonlySet<ProductBlockReason>): ProductBlockReason | null {
  for (const reason of ["sales", "purchases", "transfers", "inventories", "movements"] as const) if (reasons.has(reason)) return reason;
  return null;
}

/**
 * Produits qui ont un historique (ventes, achats, transferts, inventaires, mouvements) : les supprimer casserait
 * des documents ou des comptes de stock. Retourne, pour chaque produit protégé, sa raison.
 */
export async function productHistoryBlocks(db: Db, companyId: CompanyId, ids: readonly number[]): Promise<Map<number, ProductBlockReason>> {
  const reasons = new Map<number, Set<ProductBlockReason>>();
  const add = (rows: Array<{ productId: number }>, reason: ProductBlockReason) => rows.forEach(row => { const set = reasons.get(row.productId) ?? new Set(); set.add(reason); reasons.set(row.productId, set); });
  for (const chunk of chunks(ids)) {
    const [movements, sold, returned, ordered, transferred, counted] = await Promise.all([
      db.select({ productId: stockMovements.productId }).from(stockMovements).where(and(inArray(stockMovements.productId, chunk), companyScope(stockMovements.companyId, companyId), not(resetTraceMovement()))),
      db.select({ productId: saleItems.productId }).from(saleItems).where(inArray(saleItems.productId, chunk)),
      db.select({ productId: saleReturnItems.productId }).from(saleReturnItems).where(inArray(saleReturnItems.productId, chunk)),
      db.select({ productId: purchaseOrderItems.productId }).from(purchaseOrderItems).where(inArray(purchaseOrderItems.productId, chunk)),
      db.select({ productId: stockTransferItems.productId }).from(stockTransferItems).where(inArray(stockTransferItems.productId, chunk)),
      db.select({ productId: inventoryItems.productId }).from(inventoryItems).where(inArray(inventoryItems.productId, chunk)),
    ]);
    add(movements, "movements"); add(sold, "sales"); add(returned, "sales"); add(ordered, "purchases"); add(transferred, "transfers"); add(counted, "inventories");
  }
  const result = new Map<number, ProductBlockReason>();
  reasons.forEach((set, productId) => { const reason = firstBlockReason(set); if (reason) result.set(productId, reason); });
  return result;
}

/**
 * Supprime des produits sans historique et tout ce qui ne vit qu'avec eux (stock par dépôt, tarifs, seuils, alertes,
 * lots, traces de réinitialisation). Retourne les photos à effacer du stockage après la transaction.
 */
export async function deleteProductsInTx(tx: Db, companyId: CompanyId, ids: readonly number[]): Promise<Array<string | null>> {
  const images: Array<string | null> = [];
  for (const chunk of chunks(ids)) {
    const rows = await tx.select({ id: products.id, modelId: products.modelId, imageUrl: products.imageUrl, imageThumbUrl: products.imageThumbUrl }).from(products).where(and(inArray(products.id, chunk), companyScope(products.companyId, companyId))).for("update");
    const owned = rows.map((row: { id: number }) => row.id);
    if (!owned.length) continue;
    rows.forEach((row: { imageUrl: string | null; imageThumbUrl: string | null }) => images.push(row.imageUrl, row.imageThumbUrl));
    await tx.delete(stockMovements).where(and(inArray(stockMovements.productId, owned), companyScope(stockMovements.companyId, companyId), resetTraceMovement()));
    await tx.delete(productPriceTiers).where(inArray(productPriceTiers.productId, owned));
    await tx.delete(warehouseStocks).where(and(inArray(warehouseStocks.productId, owned), companyScope(warehouseStocks.companyId, companyId)));
    await tx.delete(warehouseReorderThresholds).where(and(inArray(warehouseReorderThresholds.productId, owned), companyScope(warehouseReorderThresholds.companyId, companyId)));
    await tx.delete(warehouseStockAlerts).where(and(inArray(warehouseStockAlerts.productId, owned), companyScope(warehouseStockAlerts.companyId, companyId)));
    await tx.delete(stockAlerts).where(and(inArray(stockAlerts.productId, owned), companyScope(stockAlerts.companyId, companyId)));
    await tx.delete(stockLots).where(and(inArray(stockLots.productId, owned), companyScope(stockLots.companyId, companyId)));
    const serialIds = (await tx.select({ id: productSerials.id }).from(productSerials).where(and(inArray(productSerials.productId, owned), companyScope(productSerials.companyId, companyId)))).map((row: { id: number }) => row.id);
    if (serialIds.length) await tx.delete(productSerialEvents).where(and(inArray(productSerialEvents.serialId, serialIds), companyScope(productSerialEvents.companyId, companyId)));
    await tx.delete(productSerials).where(and(inArray(productSerials.productId, owned), companyScope(productSerials.companyId, companyId)));
    await tx.delete(productPackagings).where(and(inArray(productPackagings.productId, owned), companyScope(productPackagings.companyId, companyId)));
    await tx.delete(stockLotWriteOffs).where(and(inArray(stockLotWriteOffs.productId, owned), companyScope(stockLotWriteOffs.companyId, companyId)));
    await tx.delete(products).where(and(inArray(products.id, owned), companyScope(products.companyId, companyId)));
    // Modèle à variantes devenu vide : il disparaît avec sa dernière variante.
    const modelIds: number[] = Array.from(new Set<number>(rows.map((row: { modelId: number | null }) => row.modelId).filter((id: number | null): id is number => id !== null)));
    for (const modelId of modelIds) {
      const remaining = await tx.select({ id: products.id }).from(products).where(and(eq(products.modelId, modelId), companyScope(products.companyId, companyId))).limit(1);
      if (!remaining.length) await tx.delete(productModels).where(and(eq(productModels.id, modelId), companyScope(productModels.companyId, companyId)));
    }
  }
  return images;
}
