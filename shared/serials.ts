/**
 * Numéros de série (IMEI, numéro de châssis…) : saisie, contrôle, garantie et impression.
 */

export const MAX_SERIAL_LENGTH = 100;
/** Unités enregistrées en une seule opération (entrée, réception, vente d'une ligne). */
export const MAX_SERIALS_PER_OPERATION = 500;

export const SERIAL_STATUS_LABELS = {
  in_stock: "En stock",
  in_transit: "En transfert",
  sold: "Vendu",
  removed: "Retiré",
} as const;
export type SerialStatus = keyof typeof SERIAL_STATUS_LABELS;

export const SERIAL_EVENT_LABELS = {
  received: "Entrée en stock",
  sold: "Vendu",
  returned: "Retour client",
  transfer_out: "Parti en transfert",
  transfer_in: "Reçu par transfert",
  removed: "Retiré du stock",
  corrected: "Correction",
} as const;

/** Clé de comparaison : la casse et les espaces autour ne distinguent pas deux numéros. */
export function serialKey(value: string) {
  return value.trim().toLocaleUpperCase("fr");
}

/** Découpe une saisie (une ligne par numéro, ou séparés par virgule, point-virgule, tabulation). */
export function parseSerialList(text: string): string[] {
  return text.split(/[\n\r,;\t]+/).map(value => value.trim()).filter(Boolean);
}

/**
 * Contrôle une liste de numéros : pas de vide, pas trop long, pas de doublon.
 * Renvoie les numéros nettoyés ou lève une erreur en français.
 */
export function normalizeSerialNumbers(values: readonly string[], expectedCount?: number): string[] {
  const cleaned = values.map(value => value.trim()).filter(Boolean);
  if (cleaned.length > MAX_SERIALS_PER_OPERATION) throw new Error(`${MAX_SERIALS_PER_OPERATION} numéros de série au maximum par opération.`);
  const tooLong = cleaned.find(value => value.length > MAX_SERIAL_LENGTH);
  if (tooLong) throw new Error(`Numéro de série trop long (${MAX_SERIAL_LENGTH} caractères au maximum) : ${tooLong.slice(0, 30)}…`);
  const seen = new Set<string>();
  for (const value of cleaned) {
    const key = serialKey(value);
    if (seen.has(key)) throw new Error(`Le numéro de série ${value} est saisi deux fois.`);
    seen.add(key);
  }
  if (expectedCount !== undefined && cleaned.length !== expectedCount) throw new Error(`Saisissez ${expectedCount} numéro(s) de série : ${cleaned.length} saisi(s).`);
  return cleaned;
}

/** Fin de garantie (AAAA-MM-JJ) : date de vente + N mois, au dernier jour du mois si besoin (31 janv. + 1 mois → 28/29 févr.). */
export function warrantyEndDate(soldAt: Date, months: number | null | undefined): string | null {
  if (!months || months <= 0) return null;
  const year = soldAt.getUTCFullYear();
  const month = soldAt.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(year, month, Math.min(soldAt.getUTCDate(), lastDay)));
  return end.toISOString().slice(0, 10);
}

/** État de la garantie à une date donnée (AAAA-MM-JJ). */
export function warrantyStatus(endsAt: string | null | undefined, today: string): "none" | "active" | "expired" {
  if (!endsAt) return "none";
  return endsAt >= today ? "active" : "expired";
}

/** Numéros sortis sur une ligne de vente ou de transfert (colonne serialsJson). */
export function parseSerialsJson(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** Ligne imprimée sous l'article sur la facture et le ticket. */
export function soldSerialsLabel(value: string | null | undefined, warrantyEndsAt?: string | null): string | null {
  const serials = parseSerialsJson(value);
  if (!serials.length) return null;
  const warranty = warrantyEndsAt ? ` · garantie jusqu’au ${warrantyEndsAt.split("-").reverse().join("/")}` : "";
  return `N° de série : ${serials.join(", ")}${warranty}`;
}
