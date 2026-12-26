import { CURRENCY_SYMBOLS, ZERO_DECIMAL_CURRENCIES, type CurrencyCode } from "./countries";

/** « 25 000 FCFA », « 1 250,50 € » : montant stocké en centimes (× 100), dans la monnaie donnée. */
export function formatMoney(cents: number, currency: CurrencyCode = "XOF") {
  const zero = ZERO_DECIMAL_CURRENCIES.includes(currency);
  const amount = zero ? Math.round(cents / 100) : Math.round(cents) / 100;
  const digits = zero ? 0 : 2;
  const number = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount).replace(/\u202f|\u00a0/g, " ");
  return `${number} ${CURRENCY_SYMBOLS[currency] ?? currency}`;
}
