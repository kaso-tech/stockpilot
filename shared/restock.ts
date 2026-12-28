import { roundQty } from "./quantity";

/** Calcul des quantités conseillées : juste au-dessus du seuil, ou de quoi couvrir N jours de ventes. */
export type RestockMode = "threshold" | "sales";
export const RESTOCK_HISTORY_DAYS = 30;
export const RESTOCK_COVER_DAYS = [7, 15, 30, 45, 60, 90] as const;
export const RESTOCK_MODE_LABELS: Record<RestockMode, string> = { threshold: "Juste au-dessus du seuil", sales: "Selon les ventes" };

export function restockMode(value: unknown): RestockMode { return value === "sales" ? "sales" : "threshold"; }
export function restockCoverDays(value: unknown) { const days = Math.round(Number(value)); return Number.isFinite(days) && days >= 1 && days <= 180 ? days : 30; }

/** Quantité pour repasser au-dessus du seuil (au millième pour les produits au poids ou au volume). */
export function thresholdRestock(stock: number, threshold: number) {
  return Math.max(1, roundQty(threshold + 1 - stock));
}

/**
 * Quantité conseillée d'un produit.
 * - « seuil » : juste au-dessus du seuil ;
 * - « ventes » : ventes moyennes par jour × jours à couvrir − stock, jamais moins que la règle du seuil.
 *   Sans vente sur la période, on revient à la règle du seuil.
 */
export function suggestedRestock(input: { stock: number; threshold: number; sold: number; mode: RestockMode; coverDays: number; historyDays?: number; decimal?: boolean }) {
  const base = thresholdRestock(input.stock, input.threshold);
  const historyDays = input.historyDays ?? RESTOCK_HISTORY_DAYS;
  const dailyRate = input.sold > 0 ? input.sold / historyDays : 0;
  if (input.mode !== "sales" || dailyRate <= 0) return { quantity: base, basis: "threshold" as const, dailyRate };
  const needed = dailyRate * input.coverDays - input.stock;
  const bySales = input.decimal ? Math.ceil(roundQty(needed) * 1000) / 1000 : Math.ceil(roundQty(needed));
  return bySales > base ? { quantity: bySales, basis: "sales" as const, dailyRate } : { quantity: base, basis: "threshold" as const, dailyRate };
}
