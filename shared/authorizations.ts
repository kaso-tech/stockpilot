function isIsoDateOnly(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

/** Exemples proposés à la saisie ; l'entreprise peut nommer librement le type d'autorisation exigé. */
export const AUTHORIZATION_TYPE_SUGGESTIONS = [
  "Ordonnance médicale",
  "Licence de débit de boissons",
  "Agrément phytosanitaire",
  "Autorisation de détention d'arme",
  "Licence d'importation",
  "Agrément produits chimiques",
  "Autorisation de mise sur le marché",
] as const;

export const MAX_AUTHORIZATION_TYPE_LENGTH = 80;
export const AUTHORIZATION_ALERT_DAYS = 30;

export type AuthorizationRecord = { id?: number; type: string; number: string; issuer?: string | null; validUntil?: string | null };
/** Copie conservée sur la vente : ce qui a été présenté, même si la fiche du client change ensuite. */
export type SaleAuthorization = { authorizationId?: number; type: string; number: string; issuer: string | null; validUntil: string | null; holderName: string | null };

/** Clé de comparaison : « Ordonnance  médicale » = « ordonnance médicale ». */
export function authorizationKey(type: string | null | undefined): string {
  return (type ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

export function cleanAuthorizationType(type: string | null | undefined): string | null {
  const value = (type ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_AUTHORIZATION_TYPE_LENGTH);
  return value || null;
}

/** Valide à la date du jour (sans date de fin = toujours valide). */
export function isAuthorizationValid(record: { validUntil?: string | null }, today: string): boolean {
  return !record.validUntil || record.validUntil >= today;
}

/** Types exigés par les produits, dédoublonnés (libellé de la première occurrence). */
export function requiredAuthorizationTypes(products: Array<{ authorizationType?: string | null }>): string[] {
  const byKey = new Map<string, string>();
  for (const product of products) {
    const type = cleanAuthorizationType(product.authorizationType);
    if (type && !byKey.has(authorizationKey(type))) byKey.set(authorizationKey(type), type);
  }
  return Array.from(byKey.values());
}

/** Pour chaque type exigé, l'autorisation valide qui le couvre (celle qui expire le plus tard), ou rien. */
export function matchAuthorizations<T extends AuthorizationRecord>(required: string[], records: T[], today: string): { covered: Map<string, T>; missing: string[] } {
  const covered = new Map<string, T>();
  const missing: string[] = [];
  for (const type of required) {
    const candidates = records.filter(record => authorizationKey(record.type) === authorizationKey(type) && isAuthorizationValid(record, today));
    candidates.sort((left, right) => (right.validUntil ?? "9999-12-31").localeCompare(left.validUntil ?? "9999-12-31"));
    if (candidates[0]) covered.set(type, candidates[0]);
    else missing.push(type);
  }
  return { covered, missing };
}

export function isValidAuthorizationDate(value: string | null | undefined): boolean {
  return value == null || value === "" || isIsoDateOnly(value);
}

export function parseSaleAuthorizations(json: string | null | undefined): SaleAuthorization[] {
  if (!json) return [];
  try {
    const value = JSON.parse(json);
    return Array.isArray(value) ? value.filter(item => item && typeof item.type === "string" && typeof item.number === "string") : [];
  } catch {
    return [];
  }
}

/** Message affiché quand une vente ou un achat manque d'autorisation : la liste des types sert aussi au client. */
export const MISSING_AUTHORIZATION_PREFIX = "Autorisation requise :";
export function missingAuthorizationMessage(missing: string[], who: "customer" | "company"): string {
  return `${MISSING_AUTHORIZATION_PREFIX} ${missing.join(", ")}. ${who === "customer" ? "Enregistrez le document présenté par le client." : "Enregistrez une autorisation valide de l’entreprise (menu Autorisations)."}`;
}

/** Types manquants annoncés par le serveur, quand il attend le document du client (pas quand le client manque). */
export function missingCustomerAuthorizationTypes(message: string): string[] | null {
  if (!message.startsWith(MISSING_AUTHORIZATION_PREFIX) || !message.includes("Enregistrez le document présenté par le client")) return null;
  const list = message.slice(MISSING_AUTHORIZATION_PREFIX.length).split(". Enregistrez")[0]?.trim() ?? "";
  const types = list.split(", ").map(type => type.trim()).filter(Boolean);
  return types.length ? types : null;
}
