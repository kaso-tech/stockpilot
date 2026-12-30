/**
 * Contrats de l'équipe : type, début, durée ou fin, période d'essai, préavis, indemnité de fin de contrat et durée
 * de l'indemnité journalière. Dates au format AAAA-MM-JJ ; montants en centimes.
 */

export const CONTRACT_TYPES = ["cdi", "cdd", "stage", "seasonal", "service", "other"] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];
export const CONTRACT_TYPE_LABELS: Record<ContractType, string> = {
  cdi: "Durée indéterminée (CDI)",
  cdd: "Durée déterminée (CDD)",
  stage: "Stage",
  seasonal: "Saisonnier",
  service: "Prestation / journalier",
  other: "Autre",
};
export const CONTRACT_TYPE_SHORT: Record<ContractType, string> = { cdi: "CDI", cdd: "CDD", stage: "Stage", seasonal: "Saisonnier", service: "Prestation", other: "Contrat" };
/** Le CDI n'a pas de date de fin ; un CDD en a toujours une ; les autres au choix. */
export const contractNeedsEnd = (type: ContractType) => type === "cdd";
export const contractHasNoEnd = (type: ContractType) => type === "cdi";

/** Indemnité de fin de contrat. Valeur : centimes (fixed), centièmes de mois (salary_months, salary_months_per_year), points de base (percent_paid). */
export const INDEMNITY_MODES = ["none", "fixed", "salary_months", "salary_months_per_year", "percent_paid"] as const;
export type IndemnityMode = (typeof INDEMNITY_MODES)[number];
export const INDEMNITY_MODE_LABELS: Record<IndemnityMode, string> = {
  none: "Aucune",
  fixed: "Montant fixe",
  salary_months: "Mois de salaire",
  salary_months_per_year: "Mois de salaire par année d’ancienneté",
  percent_paid: "Pourcentage des sommes versées pendant le contrat",
};

/** Indemnité journalière (repas, transport) : sans limite, jusqu'à la fin du contrat, ou pendant un nombre de jours. */
export const ALLOWANCE_LIMITS = ["none", "contract", "days"] as const;
export type AllowanceLimit = (typeof ALLOWANCE_LIMITS)[number];

/** Façons dont un contrat se termine. */
export const END_KINDS = ["term", "employer", "resignation", "mutual", "trial"] as const;
export type EndKind = (typeof END_KINDS)[number];
export const END_KIND_LABELS: Record<EndKind, string> = {
  term: "Arrivé à son terme",
  employer: "Fin décidée par l’entreprise",
  resignation: "Démission",
  mutual: "Accord des deux parties",
  trial: "Fin de la période d’essai",
};
/** Indemnité proposée d'office : pas pour une démission ni une fin d'essai (modifiable au cas par cas). */
export const indemnityByDefault = (kind: EndKind) => kind !== "resignation" && kind !== "trial";
/** Pas de préavis pendant l'essai, ni quand le contrat arrive simplement à son terme. */
export const noticeByDefault = (kind: EndKind) => kind !== "trial" && kind !== "term";

const DAY = 86_400_000;
const parse = (day: string) => { const [y, m, d] = day.split("-").map(Number); return Date.UTC(y!, m! - 1, d!); };
const format = (time: number) => new Date(time).toISOString().slice(0, 10);
export const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parse(value)) && format(parse(value)) === value;

export function addDays(day: string, days: number) { return format(parse(day) + Math.round(days) * DAY); }
/** Jours de `from` à `to` (positif si `to` est après). */
export function daysBetween(from: string, to: string) { return Math.round((parse(to) - parse(from)) / DAY); }

/** Fin d'un contrat de N mois : la veille du même jour N mois plus tard (1er janvier + 6 mois → 30 juin). */
export function endAfterMonths(start: string, months: number) {
  const [y, m, d] = start.split("-").map(Number);
  const target = new Date(Date.UTC(y!, m! - 1 + Math.round(months), 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return addDays(format(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d!, last))), -1);
}

/** Durée lisible : « 6 mois », « 1 an et 2 mois », « 12 jours ». */
export function durationLabel(start: string, end: string) {
  const days = daysBetween(start, end) + 1;
  if (days <= 0) return "0 jour";
  const [sy, sm, sd] = start.split("-").map(Number);
  const [ey, em, ed] = addDays(end, 1).split("-").map(Number);
  let months = (ey! - sy!) * 12 + (em! - sm!);
  if (ed! < sd!) months -= 1;
  if (months < 1) return `${days} jour${days > 1 ? "s" : ""}`;
  const years = Math.floor(months / 12); const rest = months % 12;
  const parts = [years ? `${years} an${years > 1 ? "s" : ""}` : "", rest ? `${rest} mois` : ""].filter(Boolean);
  const exact = endAfterMonths(start, months) === end;
  return `${exact ? "" : "environ "}${parts.join(" et ")}`;
}

/** Ancienneté en années (décimales), du début du contrat à la date de fin. */
export function seniorityYears(start: string, end: string) { return Math.max(0, (daysBetween(start, end) + 1) / 365.25); }

export type ContractTerms = { indemnityMode: IndemnityMode; indemnityValue: number };
/** Montant de l'indemnité de fin de contrat. */
export function endIndemnityCents(terms: ContractTerms, context: { monthlySalaryCents: number; paidDuringContractCents: number; startDate: string; endDate: string }) {
  const value = Math.max(0, terms.indemnityValue);
  switch (terms.indemnityMode) {
    case "fixed": return value;
    case "salary_months": return Math.round((context.monthlySalaryCents * value) / 100);
    case "salary_months_per_year": return Math.round((context.monthlySalaryCents * value * seniorityYears(context.startDate, context.endDate)) / 100);
    case "percent_paid": return Math.round((Math.max(0, context.paidDuringContractCents) * value) / 10_000);
    default: return 0;
  }
}

export function indemnityRuleLabel(terms: ContractTerms, money: (cents: number) => string) {
  const v = terms.indemnityValue;
  switch (terms.indemnityMode) {
    case "fixed": return money(v);
    case "salary_months": return `${(v / 100).toLocaleString("fr-FR")} mois de salaire`;
    case "salary_months_per_year": return `${(v / 100).toLocaleString("fr-FR")} mois de salaire par année d’ancienneté`;
    case "percent_paid": return `${(v / 100).toLocaleString("fr-FR")} % des sommes versées pendant le contrat`;
    default: return "Aucune";
  }
}

/** Dernier jour de l'indemnité journalière, ou null si elle n'est pas limitée. */
export function allowanceEndDate(input: { allowanceLimit: AllowanceLimit; allowanceDays: number | null; startDate: string; endDate: string | null }) {
  if (input.allowanceLimit === "contract") return input.endDate;
  if (input.allowanceLimit === "days" && input.allowanceDays && input.allowanceDays > 0) {
    const end = addDays(input.startDate, input.allowanceDays - 1);
    return input.endDate && input.endDate < end ? input.endDate : end;
  }
  return null;
}

export type ContractPhase = "upcoming" | "trial" | "active" | "ending" | "expired" | "ended";
/** État d'un contrat en cours à une date : à venir, en essai, en cours, bientôt fini (alerte), échu (fin passée) ou terminé. */
export function contractPhase(contract: { status: string; startDate: string; endDate: string | null; trialEndDate: string | null }, today: string, alertDays: number): ContractPhase {
  if (contract.status !== "active") return "ended";
  if (contract.startDate > today) return "upcoming";
  if (contract.endDate && contract.endDate < today) return "expired";
  if (contract.endDate && daysBetween(today, contract.endDate) <= alertDays) return "ending";
  if (contract.trialEndDate && contract.trialEndDate >= today) return "trial";
  return "active";
}

/** Erreur de saisie d'un contrat (ou null). */
export function contractError(input: { contractType: ContractType; startDate: string; endDate: string | null; trialEndDate: string | null; noticeDays: number; allowanceLimit: AllowanceLimit; allowanceDays: number | null; indemnityMode: IndemnityMode; indemnityValue: number }) {
  if (!isDay(input.startDate)) return "Indiquez la date de début du contrat.";
  if (input.endDate && !isDay(input.endDate)) return "La date de fin est invalide.";
  if (contractNeedsEnd(input.contractType) && !input.endDate) return "Un contrat à durée déterminée a une date de fin.";
  if (input.endDate && input.endDate < input.startDate) return "La fin du contrat ne peut pas précéder son début.";
  if (input.trialEndDate && (!isDay(input.trialEndDate) || input.trialEndDate < input.startDate)) return "La fin de la période d’essai doit suivre le début du contrat.";
  if (input.trialEndDate && input.endDate && input.trialEndDate > input.endDate) return "La période d’essai ne peut pas dépasser la fin du contrat.";
  if (input.noticeDays < 0 || input.noticeDays > 365) return "Le préavis va de 0 à 365 jours.";
  if (input.allowanceLimit === "days" && !(input.allowanceDays && input.allowanceDays > 0 && input.allowanceDays <= 3660)) return "Indiquez pendant combien de jours l’indemnité journalière est versée.";
  if (input.allowanceLimit === "contract" && !input.endDate) return "Sans date de fin, l’indemnité journalière ne peut pas s’arrêter « à la fin du contrat ».";
  if (input.indemnityMode !== "none" && !(input.indemnityValue > 0)) return "Indiquez la valeur de l’indemnité de fin de contrat.";
  if (input.indemnityMode === "percent_paid" && input.indemnityValue > 10_000) return "Le pourcentage ne peut pas dépasser 100 %.";
  return null;
}
