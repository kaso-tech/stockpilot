import { roundQty } from "@shared/quantity";

/** Quantité suivante d'une ligne de facture, bornée entre `min` (1, ou 0,001 au poids) et le stock disponible. */
export function nextInvoiceQuantity(current: number, delta: number, available: number, min = 1) {
  return roundQty(Math.min(Math.max(min, available), Math.max(min, current + delta)));
}

export function isMaximumInvoiceQuantity(quantity: number, available: number) {
  return available > 0 && quantity >= available;
}
