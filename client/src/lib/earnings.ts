import { formatCurrency } from "@/lib/format";

/** « 2026-11 » → « Novembre 2026 ». */
export function monthLabel(period: string) {
  const [year, month] = period.split("-").map(Number);
  const label = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(new Date(year, month - 1, 1));
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export type RemunerationSummary = { mode: string; fixedMonthlyCents: number; commissionBasis: string; rateBasisPoints: number; dailyAllowanceCents?: number; allowancePayout?: string } | null;

/** Phrase qui résume la rémunération prévue sur la fiche. */
export function remunerationText(remuneration: RemunerationSummary) {
  if (!remuneration) return "Rémunération non renseignée : rapprochez-vous de votre administrateur.";
  const rate = `${(remuneration.rateBasisPoints / 100).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} % ${remuneration.commissionBasis === "net_profit" ? "de la marge" : "du chiffre d’affaires"}`;
  const allowance = remuneration.dailyAllowanceCents ? ` Indemnité de ${formatCurrency(remuneration.dailyAllowanceCents)} par jour travaillé${remuneration.allowancePayout === "daily" ? ", versée chaque jour" : ""}.` : "";
  if (remuneration.mode === "fixed") return `Salaire fixe de ${formatCurrency(remuneration.fixedMonthlyCents)} par mois.${allowance}`;
  if (remuneration.mode === "commission") return `Commission de ${rate} de vos ventes.${allowance}`;
  return `Fixe de ${formatCurrency(remuneration.fixedMonthlyCents)} par mois + ${rate} de vos ventes.${allowance}`;
}

export type EarningsStatus = "estimate" | "draft" | "validated";
/** Statut affiché du mois : estimation tant que la paie n’est pas validée, « Payée » quand tout est versé. */
export function earningsStatusLabel(status: EarningsStatus, netCents: number, remainingCents: number) {
  if (status === "validated" && netCents > 0 && remainingCents === 0) return { label: "Payée", className: "bg-success-soft text-success" };
  if (status === "validated") return { label: "Paie validée", className: "bg-primary/10 text-primary" };
  if (status === "draft") return { label: "Paie en préparation", className: "bg-warning-soft text-warning" };
  return { label: "Estimation", className: "bg-muted text-muted-foreground" };
}

export const paymentKindLabels: Record<string, string> = { commission: "Commission", salary: "Salaire", mixed: "Salaire et commission", food_allowance: "Indemnité journalière" };

/** « de novembre 2026 » / « d’octobre 2026 » (élision devant une voyelle). */
export function ofMonth(period: string) {
  const [year, month] = period.split("-").map(Number);
  const name = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(new Date(year, month - 1, 1));
  return /^[aeiouyàâéèêh]/i.test(name) ? `d’${name}` : `de ${name}`;
}
