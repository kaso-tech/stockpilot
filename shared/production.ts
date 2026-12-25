/**
 * Recettes et production : calculs partagés entre le serveur et l'interface.
 * Une recette décrit ce qu'il faut pour obtenir `yieldQuantity` unités de produit fini ;
 * produire une autre quantité met chaque composant à l'échelle.
 */
import { roundQty } from "./quantity";

export type RecipeLine = { productId: number; quantity: number; decimalQuantities?: boolean | null };

/** Quantité d'un composant pour produire `target` unités (arrondie à l'unité supérieure si le composant se compte à la pièce). */
export function scaledQuantity(line: RecipeLine, yieldQuantity: number, target: number): number {
  if (!(yieldQuantity > 0) || !(target > 0)) return 0;
  const raw = roundQty((line.quantity * target) / yieldQuantity);
  return line.decimalQuantities ? raw : Math.ceil(raw - 1e-9);
}

/** Composants à sortir pour produire `target` unités. */
export function scaleRecipe<T extends RecipeLine>(lines: T[], yieldQuantity: number, target: number): Array<T & { required: number }> {
  return lines.map(line => ({ ...line, required: scaledQuantity(line, yieldQuantity, target) }));
}

/** Frais annexes de la recette (par fournée) ramenés à la quantité produite. */
export function scaledExtraCost(extraCostCents: number, yieldQuantity: number, target: number): number {
  if (!(yieldQuantity > 0) || !(target > 0) || !extraCostCents) return 0;
  return Math.round((extraCostCents * target) / yieldQuantity);
}

/**
 * Quantité maximale productible avec le stock disponible : le composant le plus limitant décide.
 * `outputDecimal` faux → arrondie à l'unité inférieure.
 */
export function producibleQuantity(lines: RecipeLine[], yieldQuantity: number, stockByProduct: Map<number, number>, outputDecimal = false): number {
  if (!lines.length || !(yieldQuantity > 0)) return 0;
  let max = Infinity;
  for (const line of lines) {
    if (!(line.quantity > 0)) continue;
    const available = Math.max(0, stockByProduct.get(line.productId) ?? 0);
    max = Math.min(max, (available * yieldQuantity) / line.quantity);
  }
  if (!Number.isFinite(max)) return 0;
  let result = outputDecimal ? Math.floor(max * 1000 + 1e-6) / 1000 : Math.floor(max + 1e-9);
  // Les composants à la pièce sont arrondis vers le haut : on redescend tant qu'ils ne suffisent plus.
  while (result > 0 && lines.some(line => scaledQuantity(line, yieldQuantity, result) > (stockByProduct.get(line.productId) ?? 0) + 1e-9)) result = outputDecimal ? roundQty(result - 0.001) : result - 1;
  return Math.max(0, roundQty(result));
}

/** Coût de revient : composants consommés + frais annexes, divisé par la quantité réellement obtenue. */
export function productionCost(components: Array<{ quantity: number; unitCostCents: number }>, extraCostCents: number, producedQuantity: number) {
  const componentsCostCents = components.reduce((sum, item) => sum + Math.round(item.quantity * item.unitCostCents), 0);
  const totalCostCents = componentsCostCents + Math.max(0, Math.round(extraCostCents));
  const unitCostCents = producedQuantity > 0 ? Math.round(totalCostCents / producedQuantity) : 0;
  return { componentsCostCents, totalCostCents, unitCostCents };
}

/** Numéro lisible d'une production : PRD-20261225-0042. */
export function productionNumber(date: Date, sequence: number) {
  const day = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
  return `PRD-${day}-${String(sequence).padStart(4, "0")}`;
}
