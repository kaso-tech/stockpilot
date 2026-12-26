import { AsyncLocalStorage } from "node:async_hooks";
import { eq } from "drizzle-orm";
import { saleSettings } from "../drizzle/schema";
import { CURRENCY_SYMBOLS, isCurrency, type CurrencyCode } from "@shared/countries";

/**
 * Monnaie de l'entreprise pour la requête en cours : les messages du serveur (erreurs, journal,
 * notifications, relances) affichent les montants dans la monnaie de l'entreprise.
 */
const store = new AsyncLocalStorage<CurrencyCode>();

export function currentCurrency(): CurrencyCode { return store.getStore() ?? "XOF"; }
export function currentCurrencySymbol() { const currency = currentCurrency(); return CURRENCY_SYMBOLS[currency] ?? currency; }
export function runWithCurrency<T>(currency: unknown, fn: () => T): T { return store.run(isCurrency(currency) ? currency : "XOF", fn); }

export async function companyCurrency(db: any, companyId: number): Promise<CurrencyCode> {
  if (!db || typeof db.select !== "function") return "XOF";
  const row = (await db.select({ currency: saleSettings.currency }).from(saleSettings).where(eq(saleSettings.companyId, companyId)).limit(1))[0];
  return isCurrency(row?.currency) ? row.currency : "XOF";
}

/** Tâches planifiées (sans requête utilisateur) : exécute le travail d'une entreprise dans sa monnaie. */
export async function withCompanyCurrency<T>(db: any, companyId: number, fn: () => Promise<T>): Promise<T> {
  return runWithCurrency(await companyCurrency(db, companyId), fn);
}

// Lu à chaque requête : cache court par entreprise, vidé quand les réglages changent.
const cache = new Map<number, { currency: CurrencyCode; at: number }>();
const CACHE_MS = 60_000;
export async function cachedCompanyCurrency(db: any, companyId: number): Promise<CurrencyCode> {
  const hit = cache.get(companyId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.currency;
  let currency: CurrencyCode = "XOF";
  try { currency = await companyCurrency(db, companyId); } catch { /* doubles de test sans table : FCFA */ }
  cache.set(companyId, { currency, at: Date.now() });
  return currency;
}
export function forgetCompanyCurrency(companyId: number) { cache.delete(companyId); }
