import { MAX_QUANTITY } from "./numericLimits";
import { hasAtMostThreeDecimals, roundQty } from "../shared/quantity";

const validQty = (value: number) => Number.isFinite(value) && hasAtMostThreeDecimals(value);

export type StockMovementType = "entry" | "exit" | "adjustment";

export function signedMovementQuantity(type: StockMovementType, quantity: number) {
  if (!validQty(quantity) || quantity === 0 || Math.abs(quantity) > MAX_QUANTITY) throw new Error("La quantité doit être non nulle (3 décimales au plus) et rester dans les limites autorisées.");
  if (type === "entry") return Math.abs(quantity);
  if (type === "exit") return -Math.abs(quantity);
  return quantity;
}

export function resultingStock(previousQuantity: number, type: StockMovementType, quantity: number) {
  if (!validQty(previousQuantity) || previousQuantity < 0 || previousQuantity > MAX_QUANTITY) throw new Error("Le stock initial est invalide.");
  const result = roundQty(previousQuantity + signedMovementQuantity(type, quantity));
  if (result < 0) throw new Error("Le mouvement créerait un stock négatif.");
  if (result > MAX_QUANTITY) throw new Error("Le mouvement créerait un stock hors limites.");
  return result;
}

export function isBelowMinimum(quantity: number, minimumQuantity: number) {
  if (!validQty(quantity) || quantity < 0 || quantity > MAX_QUANTITY || !validQty(minimumQuantity) || minimumQuantity < 0 || minimumQuantity > MAX_QUANTITY) throw new Error("Les paramètres de seuil de stock sont invalides.");
  return quantity <= minimumQuantity;
}
