import type { SoldLot } from "./productTypes";
import { roundQty } from "./quantity";

/** Règles de péremption communes au serveur et aux écrans (dates « AAAA-MM-JJ »). */

export const DEFAULT_EXPIRY_ALERT_DAYS = 30;
export const MAX_EXPIRY_ALERT_DAYS = 365;
export type ExpiryStatus = "expired" | "soon" | "ok" | "none";

/** Date du jour (UTC, comme les dates de lot saisies). */
export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function addDaysIso(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Jours restants avant la date (négatif si dépassée, 0 le jour même). */
export function daysUntil(expiryDate: string, today: string = todayIso()): number {
  return Math.round((Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** Un lot est périmé le lendemain de sa date de péremption. */
export function isExpired(expiryDate: string | null | undefined, today: string = todayIso()): boolean {
  return Boolean(expiryDate) && expiryDate! < today;
}

export function expiryStatus(expiryDate: string | null | undefined, alertDays: number, today: string = todayIso()): ExpiryStatus {
  if (!expiryDate) return "none";
  if (expiryDate < today) return "expired";
  return daysUntil(expiryDate, today) <= alertDays ? "soon" : "ok";
}

/** Délai d'alerte de la catégorie s'il est renseigné, sinon celui de l'entreprise. */
export function effectiveAlertDays(companyDays: number | null | undefined, categoryDays?: number | null): number {
  const value = categoryDays ?? companyDays ?? DEFAULT_EXPIRY_ALERT_DAYS;
  return Math.max(0, Math.min(MAX_EXPIRY_ALERT_DAYS, Math.round(value)));
}

/** « Périmé depuis 3 j », « Périme aujourd'hui », « Périme dans 12 j ». */
export function expiryLabel(expiryDate: string, today: string = todayIso()): string {
  const days = daysUntil(expiryDate, today);
  if (days < 0) return `Périmé depuis ${-days} j`;
  if (days === 0) return "Périme aujourd’hui";
  return `Périme dans ${days} j`;
}

/**
 * Lots à remettre en stock lors d'un retour : les unités reviennent dans les lots vendus,
 * en partant du dernier lot sorti (les retours précédents ont déjà « consommé » la fin de la liste).
 */
export function restockLots(soldLots: readonly SoldLot[], alreadyReturned: number, quantity: number): SoldLot[] {
  const result: SoldLot[] = [];
  let skip = Math.max(0, alreadyReturned);
  let remaining = Math.max(0, quantity);
  for (let index = soldLots.length - 1; index >= 0 && remaining > 0; index -= 1) {
    const lot = soldLots[index];
    let available = lot.quantity;
    const skipped = Math.min(skip, available);
    available = roundQty(available - skipped);
    skip = roundQty(skip - skipped);
    if (available <= 0) continue;
    const taken = Math.min(available, remaining);
    result.push({ lotNumber: lot.lotNumber, expiryDate: lot.expiryDate, quantity: taken });
    remaining = roundQty(remaining - taken);
  }
  return result;
}
