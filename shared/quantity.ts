/**
 * Quantités de stock : entières pour les articles comptés à la pièce, décimales (3 chiffres après
 * la virgule au plus) pour les articles vendus au poids ou à la mesure (2,5 kg, 1,75 m, 0,250 L).
 * Les colonnes SQL sont en DECIMAL(14,3) ; côté JavaScript on arrondit après chaque calcul pour
 * éviter les erreurs de virgule flottante (0,1 + 0,2).
 */
import { z } from "zod";

export const QUANTITY_DECIMALS = 3;
const FACTOR = 10 ** QUANTITY_DECIMALS;
export const MAX_STOCK_QUANTITY = 1_000_000;

/** Arrondit au millième (0,001). */
export function roundQty(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round((value + Number.EPSILON * Math.sign(value)) * FACTOR) / FACTOR;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Valeur lue d'une requête SQL brute (DECIMAL renvoyé en texte) → nombre arrondi. */
export function toQty(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0);
  return roundQty(Number.isFinite(parsed) ? parsed : 0);
}

export function hasAtMostThreeDecimals(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value * FACTOR - Math.round(value * FACTOR)) < 1e-6;
}

/** Schéma zod d'une quantité (le contrôle entier / décimal par produit se fait ensuite). */
export function quantitySchema(options: { min?: "positive" | "zero"; max?: number } = {}) {
  const max = options.max ?? MAX_STOCK_QUANTITY;
  const base = options.min === "zero" ? z.number().min(0) : z.number().positive();
  return base.max(max).refine(hasAtMostThreeDecimals, "Trois chiffres après la virgule au maximum (ex. 2,125).");
}

/** Quantité non nulle, positive ou négative (ajustements de stock). */
export function signedQuantitySchema(max = MAX_STOCK_QUANTITY) {
  return z.number().min(-max).max(max).refine(value => value !== 0, "La quantité doit être différente de zéro.").refine(hasAtMostThreeDecimals, "Trois chiffres après la virgule au maximum (ex. 2,125).");
}

export type QuantityRule = { decimalQuantities?: boolean | null; unit?: string | null; name?: string | null };

/** Message d'erreur si la quantité ne convient pas au produit (null si elle convient). */
export function quantityError(product: QuantityRule, quantity: number): string | null {
  if (!Number.isFinite(quantity)) return "Quantité invalide.";
  if (!hasAtMostThreeDecimals(quantity)) return "Trois chiffres après la virgule au maximum (ex. 2,125).";
  if (!product.decimalQuantities && !Number.isInteger(roundQty(quantity))) {
    const label = product.name ? `« ${product.name} »` : "Ce produit";
    return `${label} se compte à l'unité : saisissez un nombre entier, ou activez « Vente au poids ou à la mesure » sur sa fiche.`;
  }
  return null;
}

/** Unités usuelles pour la vente au poids ou à la mesure. */
export const DECIMAL_UNITS = ["kg", "g", "l", "litre", "litres", "ml", "cl", "m", "mètre", "mètres", "cm", "m²", "m2", "m³", "m3", "tonne", "tonnes", "t"];
export function suggestsDecimal(unit: string | null | undefined): boolean {
  return DECIMAL_UNITS.includes(String(unit ?? "").trim().toLowerCase());
}

/** « 2,5 » / « 12 » / « 0,125 » : format français, sans zéros inutiles. */
export function formatQuantity(value: number | string | null | undefined, maximumFractionDigits = QUANTITY_DECIMALS): string {
  const numeric = toQty(value);
  return new Intl.NumberFormat("fr-FR", { maximumFractionDigits, minimumFractionDigits: 0 }).format(numeric).replace(/\u202f/g, "\u00a0");
}

/** Lit une saisie (« 2,5 », « 2.5 », « 1 250,75 ») ; renvoie null si ce n'est pas un nombre. */
export function parseQuantity(input: string | number | null | undefined): number | null {
  if (typeof input === "number") return Number.isFinite(input) ? roundQty(input) : null;
  const cleaned = String(input ?? "").trim().replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  if (!cleaned || !/^-?\d*(\.\d*)?$/.test(cleaned) || cleaned === "." || cleaned === "-") return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? roundQty(parsed) : null;
}

/** Montant en centimes d'une quantité décimale × prix unitaire, arrondi au centime. */
export function lineAmountCents(quantity: number, unitPriceCents: number): number {
  return Math.round(roundQty(quantity) * unitPriceCents);
}

/** Pas de saisie d'un champ quantité (attribut HTML step). */
export function quantityStep(product: QuantityRule | null | undefined): string {
  return product?.decimalQuantities ? "0.001" : "1";
}
