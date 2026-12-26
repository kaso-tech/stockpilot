function isIsoDateOnly(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

export const MAX_AUTHORIZATION_TYPE_LENGTH = 80;
/** Alerte de renouvellement des autorisations de l'entreprise (deux rappels : 60 puis 30 jours). */
export const AUTHORIZATION_ALERT_DAYS = 60;
export const AUTHORIZATION_URGENT_DAYS = 30;

/** Pour quelles opérations l'autorisation de l'entreprise est exigée. */
export const COMPANY_AUTHORIZATION_SCOPES = ["none", "sale", "purchase", "both"] as const;
export type CompanyAuthorizationScope = (typeof COMPANY_AUTHORIZATION_SCOPES)[number];
export const COMPANY_AUTHORIZATION_SCOPE_LABELS: Record<CompanyAuthorizationScope, string> = { none: "Non exigée", sale: "Pour vendre", purchase: "Pour acheter", both: "Pour vendre et pour acheter" };
export const requiresCompanyAuthorizationFor = (scope: string | null | undefined, operation: "sale" | "purchase") => scope === "both" || scope === operation;

/** Informations demandées sur le document de l'acheteur, en plus du numéro, de l'émetteur et de la date de fin. */
export const DOCUMENT_FIELDS = ["holderName", "registrationNumber", "corps", "rank", "unit", "taxNumber", "tradeRegister", "issuer", "validUntil"] as const;
export type DocumentField = (typeof DOCUMENT_FIELDS)[number];
export const DOCUMENT_FIELD_LABELS: Record<DocumentField, string> = {
  holderName: "Titulaire", registrationNumber: "Matricule", corps: "Service / administration", rank: "Grade", unit: "Unité / affectation", taxNumber: "N° d’identification fiscale", tradeRegister: "N° de registre du commerce", issuer: "Autorité de délivrance", validUntil: "Date de validité",
};
export const CORPS_SUGGESTIONS = ["Armée de terre", "Armée de l’air", "Gendarmerie nationale", "Police nationale", "Douanes", "Eaux et Forêts", "Garde de sécurité pénitentiaire", "Sapeurs-pompiers", "Police municipale"] as const;

/** Informations proposées selon le titulaire : une personne (carte, matricule…) ou une entreprise (raison sociale, identifiants). */
export const DOCUMENT_FIELDS_BY_HOLDER: Record<"person" | "company", readonly DocumentField[]> = {
  person: ["holderName", "registrationNumber", "corps", "rank", "unit", "issuer", "validUntil"],
  company: ["holderName", "taxNumber", "tradeRegister", "issuer", "validUntil"],
};
/** Champs enregistrés à part (colonnes du document), et non dans les détails. */
export const DOCUMENT_COLUMN_FIELDS: readonly DocumentField[] = ["issuer", "validUntil"];

/** Libellé du numéro selon le document : « N° d’agrément ou d’autorisation », « N° de carte »… */
export function documentNumberLabel(type: string) {
  const key = authorizationKey(type);
  if (key.startsWith("carte")) return "N° de carte";
  if (key.includes("agrement") || key.includes("autorisation")) return "N° d’agrément ou d’autorisation";
  if (key.includes("licence")) return "N° de licence";
  if (key.includes("ordonnance")) return "N° d’ordonnance";
  if (key.includes("permis")) return "N° de permis";
  return "N° du document";
}
/** Noms de documents suggérés à la création d'un profil. */
export const DOCUMENT_TYPE_SUGGESTIONS: Record<"person" | "company", readonly string[]> = {
  person: ["Carte professionnelle", "Ordonnance médicale", "Permis", "Carte d’applicateur agréé", "Pièce d’identité"],
  company: ["Agrément", "Autorisation d’exercer", "Agrément ou autorisation", "Licence d’exploitation", "Licence de débit de boissons"],
};

export type AcceptedDocument = { type: string; holder: "person" | "company"; fields: DocumentField[] };
export type RegulationProfileShape = { id: number; name: string; companyAuthorizationType: string | null; companyAuthorizationScope: CompanyAuthorizationScope; companyAuthorizationMonths: number | null; acceptedDocuments: AcceptedDocument[] };

/** Libellé du champ « Titulaire » selon le porteur du document. */
export function fieldLabel(field: DocumentField, holder: "person" | "company") {
  return field === "holderName" ? (holder === "company" ? "Raison sociale" : "Nom du titulaire") : DOCUMENT_FIELD_LABELS[field];
}

/** Modèles proposés à la création d'un profil : tout reste modifiable. */
export const REGULATION_TEMPLATES: Array<Omit<RegulationProfileShape, "id"> & { key: string; description: string }> = [
  {
    key: "security", name: "Armes et équipements de sécurité", description: "Vente réservée aux professionnels habilités (forces de l’ordre, sociétés agréées) ; autorisation de l’autorité compétente, renouvelée chaque année.",
    companyAuthorizationType: "Autorisation de commerce d’armes et d’équipements de sécurité", companyAuthorizationScope: "both", companyAuthorizationMonths: 12,
    acceptedDocuments: [
      { type: "Carte professionnelle (forces de l’ordre ou de défense)", holder: "person", fields: ["holderName", "registrationNumber", "corps", "rank", "unit", "validUntil"] },
      { type: "Agrément ou autorisation de l’acheteur (équipements de sécurité)", holder: "company", fields: ["holderName", "taxNumber", "tradeRegister", "issuer", "validUntil"] },
    ],
  },
  {
    key: "prescription", name: "Médicaments sur ordonnance", description: "Délivrance sur présentation d’une ordonnance.",
    companyAuthorizationType: "Autorisation d’exploitation d’officine", companyAuthorizationScope: "both", companyAuthorizationMonths: null,
    acceptedDocuments: [{ type: "Ordonnance médicale", holder: "person", fields: ["holderName"] }],
  },
  {
    key: "alcohol", name: "Boissons alcoolisées (gros)", description: "Vente en gros aux débits de boissons détenteurs d’une licence.",
    companyAuthorizationType: "Licence de commerce de boissons", companyAuthorizationScope: "sale", companyAuthorizationMonths: 12,
    acceptedDocuments: [{ type: "Licence de débit de boissons", holder: "company", fields: ["holderName", "taxNumber", "validUntil"] }],
  },
  {
    key: "phyto", name: "Produits phytosanitaires", description: "Produits homologués : vente aux revendeurs et applicateurs agréés.",
    companyAuthorizationType: "Agrément de distributeur phytosanitaire", companyAuthorizationScope: "both", companyAuthorizationMonths: 12,
    acceptedDocuments: [{ type: "Agrément ou autorisation phytosanitaire", holder: "company", fields: ["holderName", "taxNumber", "issuer", "validUntil"] }, { type: "Carte d’applicateur agréé", holder: "person", fields: ["holderName"] }],
  },
];

export type AuthorizationRecord = { id?: number; type: string; number: string; issuer?: string | null; validUntil?: string | null; holderName?: string | null; details?: Record<string, string> | null };
/** Copie conservée sur la vente : ce qui a été présenté, même si la fiche du client change ensuite. */
export type SaleAuthorization = { authorizationId?: number; profile?: string; type: string; number: string; issuer: string | null; validUntil: string | null; holderName: string | null; details?: Record<string, string> | null; scanUrl?: string | null };

/** Clé de comparaison : « Carte  professionnelle » = « carte professionnelle ». */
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

/** L'autorisation valide (celle qui expire le plus tard) parmi celles d'un des types acceptés. */
export function bestAuthorization<T extends AuthorizationRecord>(types: string[], records: T[], today: string): T | null {
  const keys = new Set(types.map(authorizationKey));
  const candidates = records.filter(record => keys.has(authorizationKey(record.type)) && isAuthorizationValid(record, today));
  candidates.sort((left, right) => (right.validUntil ?? "9999-12-31").localeCompare(left.validUntil ?? "9999-12-31"));
  return candidates[0] ?? null;
}

export function isValidAuthorizationDate(value: string | null | undefined): boolean {
  return value == null || value === "" || isIsoDateOnly(value);
}

/** Date de fin proposée : délivrance + durée habituelle (ex. 12 mois). */
export function suggestedValidUntil(issuedAt: string, months: number | null | undefined): string | null {
  if (!months || !isIsoDateOnly(issuedAt)) return null;
  const date = new Date(`${issuedAt}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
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

/** Résumé lisible du document : « Carte professionnelle n° 1234 · Jean Dupont · Matricule 55 · Police nationale ». */
export function describeAuthorization(item: { type: string; number: string; holderName?: string | null; issuer?: string | null; validUntil?: string | null; details?: Record<string, string> | null }): string {
  const details = Object.entries(item.details ?? {}).filter(([, value]) => value).map(([key, value]) => `${key in DOCUMENT_FIELD_LABELS ? DOCUMENT_FIELD_LABELS[key as DocumentField] : key} ${value}`);
  return [`${item.type} n° ${item.number}`, item.holderName, ...details, item.issuer ? `délivré par ${item.issuer}` : null, item.validUntil ? `valable jusqu’au ${item.validUntil.split("-").reverse().join("/")}` : null].filter(Boolean).join(" · ");
}

/** Message affiché quand le client n'a pas de document : la liste des profils sert au dialogue de la caisse. */
export const MISSING_AUTHORIZATION_PREFIX = "Autorisation requise :";
const CUSTOMER_DOCUMENT_HINT = "Enregistrez le document présenté par le client";
export function missingCustomerMessage(profiles: string[]): string {
  return `${MISSING_AUTHORIZATION_PREFIX} ${profiles.join(" ; ")}. ${CUSTOMER_DOCUMENT_HINT}.`;
}

/** Profils pour lesquels le serveur attend le document du client (pas quand le client manque ou que l'entreprise est en défaut). */
export function missingCustomerProfiles(message: string): string[] | null {
  if (!message.startsWith(MISSING_AUTHORIZATION_PREFIX) || !message.includes(CUSTOMER_DOCUMENT_HINT)) return null;
  const list = message.slice(MISSING_AUTHORIZATION_PREFIX.length).split(`. ${CUSTOMER_DOCUMENT_HINT}`)[0]?.trim() ?? "";
  const names = list.split(" ; ").map(name => name.trim()).filter(Boolean);
  return names.length ? names : null;
}
