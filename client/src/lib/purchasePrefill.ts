/** Bon de commande prérempli depuis une autre page (quantités conseillées…), transmis par la session du navigateur. */
export type PurchasePrefill = { warehouseId: number | null; /** Fournisseur imposé ; sinon le fournisseur habituel des produits. */ supplierId?: number | null; lines: Array<{ productId: number; quantity: number }>; notes?: string; createdAt: number };
const KEY = "kasocaisse-purchase-prefill";

export function savePurchasePrefill(prefill: Omit<PurchasePrefill, "createdAt">) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ ...prefill, createdAt: Date.now() })); return true; } catch { return false; }
}

/** Lit puis efface le préremplissage (valable 15 minutes). */
export function takePurchasePrefill(): PurchasePrefill | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as PurchasePrefill;
    if (!value || !Array.isArray(value.lines) || Date.now() - Number(value.createdAt) > 15 * 60_000) return null;
    const lines = value.lines.filter(line => Number.isInteger(line.productId) && line.productId > 0 && Number(line.quantity) > 0);
    return lines.length ? { ...value, lines } : null;
  } catch { return null; }
}

/** Fournisseur le plus fréquent parmi les produits (null si aucun). */
export function usualSupplier(products: ReadonlyArray<{ supplierId?: number | null }>) {
  const counts = new Map<number, number>();
  for (const product of products) if (product.supplierId) counts.set(product.supplierId, (counts.get(product.supplierId) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
}
