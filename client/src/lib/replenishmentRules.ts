import { roundQty } from "@shared/quantity";
/** Quantité pour repasser au-dessus du seuil (arrondie au millième pour les produits au poids ou au volume). */
export function recommendedRestockQuantity(currentQuantity: number, minimumQuantity: number) {
  return Math.max(1, roundQty(minimumQuantity + 1 - currentQuantity));
}

export function restockEstimateCents(quantityToOrder: number, purchasePriceCents: number) {
  return Math.max(0, quantityToOrder * purchasePriceCents);
}

export type RestockLine = { productId: number; supplierId: number | null; quantity: number; purchasePriceCents: number };
export type RestockGroup<T extends RestockLine> = { supplierId: number | null; lines: T[]; totalCents: number };

/** Regroupe les lignes à commander par fournisseur (sans fournisseur en dernier) ; ignore les quantités nulles. */
export function groupRestockBySupplier<T extends RestockLine>(lines: ReadonlyArray<T>, supplierName: (id: number) => string = id => String(id)): RestockGroup<T>[] {
  const groups = new Map<number | null, T[]>();
  for (const line of lines) if (line.quantity > 0) groups.set(line.supplierId ?? null, [...(groups.get(line.supplierId ?? null) ?? []), line]);
  return [...groups.entries()]
    .map(([supplierId, items]) => ({ supplierId, lines: items, totalCents: items.reduce((sum, line) => sum + restockEstimateCents(line.quantity, line.purchasePriceCents), 0) }))
    .sort((a, b) => a.supplierId === null ? 1 : b.supplierId === null ? -1 : supplierName(a.supplierId).localeCompare(supplierName(b.supplierId), "fr"));
}
