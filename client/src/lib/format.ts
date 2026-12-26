import { formatQuantity } from "@shared/quantity";
import { CURRENCY_SYMBOLS, ZERO_DECIMAL_CURRENCIES, type CurrencyCode } from "@shared/countries";
let activeCurrency: CurrencyCode = "XOF";
export type PriceGrouping = "space" | "comma" | "none";
export type PriceRounding = "none" | "unit" | "ten" | "hundred" | "thousand";
let activePriceGrouping: PriceGrouping = "space";
let activePriceRounding: PriceRounding = "none";
export function setActiveCurrency(currency: CurrencyCode) { activeCurrency = currency; }
/** Symbole de la monnaie de l'entreprise, pour les libellés de saisie : « Montant (FCFA) ». */
export function currencyLabel() { return CURRENCY_SYMBOLS[activeCurrency] ?? activeCurrency; }
export function setActivePriceFormat(grouping: PriceGrouping, rounding: PriceRounding) { activePriceGrouping = grouping; activePriceRounding = rounding; }
export function formatCurrency(cents: number) {
  const steps: Record<PriceRounding, number> = { none: 0, unit: 1, ten: 10, hundred: 100, thousand: 1000 };
  const rawAmount = cents / 100; const step = steps[activePriceRounding]; const amount = step ? Math.round(rawAmount / step) * step : rawAmount;
  const locale = activePriceGrouping === "comma" ? "en-US" : "fr-FR";
  const useGrouping = activePriceGrouping !== "none";
  const digits = ZERO_DECIMAL_CURRENCIES.includes(activeCurrency) || step ? 0 : 2;
  if (activeCurrency === "XOF" || activeCurrency === "XAF") return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits, minimumFractionDigits: digits, useGrouping }).format(amount)} FCFA`;
  return new Intl.NumberFormat(locale, { style: "currency", currency: activeCurrency, maximumFractionDigits: digits, minimumFractionDigits: digits, useGrouping }).format(amount);
}

const expenseCategoryNames: Record<string, string> = { rent: "Loyer", energy: "Énergie", connection: "Connexion", salary: "Salaire", marketing: "Marketing", supplies: "Fournitures", taxes: "Impôts", other: "Autre", food: "Alimentation" };
/** Texte affiché : « XOF » devient « FCFA » et les montants anciennement notés en centimes sont convertis. */
export function displayCurrencyLabel(value: string | null | undefined) {
  return (value || "")
    .replace(/(-?\d+)\s*centimes?\b/g, (_, cents: string) => formatCurrency(Number(cents)))
    // Anciens messages : code interne de la catégorie de dépense → libellé.
    .replace(/\bDépense (rent|energy|connection|salary|marketing|supplies|taxes|other|food) de\b/g, (_, code: string) => `Dépense « ${expenseCategoryNames[code] ?? code} » de`)
    .replace(/\bX[OA]F\b/g, "FCFA");
}

export function formatDate(value: Date | string | number | null | undefined, withTime = false) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  }).format(new Date(value));
}

export function formatSignedQuantity(quantity: number) {
  return `${quantity > 0 ? "+" : ""}${formatQuantity(quantity)}`;
}

export const movementLabels = {
  entry: "Entrée",
  exit: "Sortie",
  adjustment: "Ajustement",
} as const;

/** Date de lot « AAAA-MM-JJ » affichée « JJ/MM/AAAA » (sans décalage de fuseau). */
export function formatLotDate(value: string | null | undefined) {
  if (!value) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}
