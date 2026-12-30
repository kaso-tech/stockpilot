/**
 * Changement de nom (StockPilot → KasoCaisse) : les préférences et données locales enregistrées sous l'ancien
 * préfixe (entrepôt actif, code entreprise, session hors ligne, file d'étiquettes…) sont reprises sous le nouveau,
 * une seule fois, avant le démarrage de l'application. Rien n'est perdu pour les appareils déjà installés.
 */
export const LEGACY_BRAND_PREFIX = "stockpilot";
const NEW_PREFIX = "kasocaisse";

export function migrateLegacyStorage(storage: Storage) {
  const legacy: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key?.toLowerCase().startsWith(LEGACY_BRAND_PREFIX)) legacy.push(key);
  }
  for (const key of legacy) {
    const value = storage.getItem(key);
    const target = NEW_PREFIX + key.slice(LEGACY_BRAND_PREFIX.length);
    if (value !== null && storage.getItem(target) === null) storage.setItem(target, value);
    storage.removeItem(key);
  }
  return legacy.length;
}

function run() {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try { if (typeof window !== "undefined" && window[name]) migrateLegacyStorage(window[name]); } catch { /* Stockage refusé : rien à reprendre. */ }
  }
  // Anciens caches de photos : vidés, ils se reconstruisent sous le nouveau nom.
  if (typeof caches !== "undefined") void caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(`${LEGACY_BRAND_PREFIX}-product-photos-`)).map(key => caches.delete(key)))).catch(() => undefined);
}

run();
