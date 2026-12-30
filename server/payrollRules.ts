import { dailyWeekdays } from "@shared/dailyWeekdays";
import { fixedRemunerationCents } from "./commerceRules";
import { moneyLabel } from "./moneyLabel";

/** Nombre de jours du mois (YYYY-MM) qui tombent sur les jours de la semaine retenus. */
export function allowanceDaysInMonth(periodLabel: string, weekdaysCode: number | null | undefined, until?: string | null) {
  const [year, month] = periodLabel.split("-").map(Number);
  const days = dailyWeekdays(weekdaysCode);
  const monthEnd = new Date(Date.UTC(year, month, 0)).getUTCDate();
  // Indemnité limitée par le contrat : on ne compte pas les jours après sa fin.
  if (until && until < `${periodLabel}-01`) return 0;
  const last = until && until.slice(0, 7) === periodLabel ? Math.min(monthEnd, Number(until.slice(8, 10))) : monthEnd;
  let count = 0;
  for (let day = 1; day <= last; day += 1) { const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); if (days.includes(weekday === 0 ? 7 : weekday)) count += 1; }
  return count;
}

type Profile = { remunerationMode: "fixed" | "commission" | "fixed_plus_commission"; fixedMonthlyCents: number; dailyAllowanceCents?: number | null; allowanceWeekdays?: number | null; allowancePayout?: "daily" | "monthly" | null } | null | undefined;

/** Montants calculés d’une ligne de paie : salaire fixe, commissions du mois, indemnités cumulées (si versées au mois). */
export function computedPayrollAmounts(profile: Profile, commissionCents: number, periodLabel: string, allowanceUntil?: string | null) {
  const fixedCents = profile ? fixedRemunerationCents(profile.remunerationMode, profile.fixedMonthlyCents) : 0;
  const allowanceCents = profile && profile.allowancePayout === "monthly" && (profile.dailyAllowanceCents ?? 0) > 0 ? (profile.dailyAllowanceCents ?? 0) * allowanceDaysInMonth(periodLabel, profile.allowanceWeekdays, allowanceUntil) : 0;
  return { fixedCents, commissionCents: Math.max(0, commissionCents), allowanceCents };
}

/** Net à payer d’une ligne (jamais négatif). */
export function payrollLineNet(line: { fixedCents: number; commissionCents: number; allowanceCents: number; bonusCents: number; deductionCents: number; absenceDeductionCents?: number | null }) {
  return Math.max(0, line.fixedCents + line.commissionCents + line.allowanceCents + line.bonusCents - line.deductionCents - (line.absenceDeductionCents ?? 0));
}

/** Retenue d'absence : part du salaire fixe correspondant aux jours prévus non travaillés. */
export function absenceDeductionCents(fixedCents: number, absentDays: number, plannedDays: number) {
  if (fixedCents <= 0 || absentDays <= 0 || plannedDays <= 0) return 0;
  return Math.min(fixedCents, Math.round(fixedCents * Math.min(absentDays, plannedDays) / plannedDays));
}

export type EarningsStatus = "estimate" | "draft" | "validated";
type EarningsLine = { fixedCents: number; commissionCents: number; allowanceCents: number; bonusCents: number; deductionCents: number; absenceDeductionCents?: number | null; note?: string | null };

/**
 * Gains d’un membre pour un mois, avec la même source que « Paie du mois » : la ligne de paie si la paie
 * du mois existe (préparée ou validée), sinon une estimation depuis sa fiche et ses commissions du mois.
 */
export function memberEarnings(input: { line: EarningsLine | null; runStatus: "draft" | "validated" | null; profile: Profile; commissionCents: number; periodLabel: string; paidCents: number }) {
  const base: EarningsLine = input.line ?? { ...computedPayrollAmounts(input.profile, input.commissionCents, input.periodLabel), bonusCents: 0, deductionCents: 0, note: null };
  const netCents = payrollLineNet(base);
  const status: EarningsStatus = input.line && input.runStatus ? input.runStatus : "estimate";
  return {
    status,
    fixedCents: base.fixedCents,
    commissionCents: base.commissionCents,
    allowanceCents: base.allowanceCents,
    bonusCents: base.bonusCents,
    deductionCents: base.deductionCents + (base.absenceDeductionCents ?? 0),
    note: base.note ?? null,
    netCents,
    paidCents: input.paidCents,
    remainingCents: Math.max(0, netCents - input.paidCents),
  };
}

/**
 * Mois proposé pour un paiement de salaire saisi à la main : le mois précédent si sa paie existe et n’est pas
 * soldée (salaire payé en début de mois suivant), sinon le mois en cours.
 */
export function defaultPaymentPeriod(months: Array<{ periodLabel: string; status: EarningsStatus; remainingCents: number }>, current: string) {
  const [year, month] = current.split("-").map(Number);
  const previous = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
  const prev = months.find(item => item.periodLabel === previous);
  return prev && prev.status !== "estimate" && prev.remainingCents > 0 ? previous : current;
}

/** Message de refus quand un paiement dépasse le reste de la paie du mois (null si le paiement passe). */
export function payrollOverpaymentMessage(input: { status: EarningsStatus; remainingCents: number; amountCents: number; monthLabel: string }) {
  if (input.status === "estimate" || input.amountCents <= input.remainingCents) return null;
  return input.remainingCents <= 0
    ? `La paie ${input.monthLabel} est déjà soldée pour ce membre. Pour verser plus, ajoutez une prime dans la paie (rouvrez-la si besoin).`
    : `Ce paiement dépasse le reste de la paie ${input.monthLabel} (${moneyLabel(input.remainingCents)}). Pour verser plus, ajoutez une prime dans la paie.`;
}

/** « 2026-11 » → « novembre 2026 » (messages du serveur). */
export function periodName(periodLabel: string) {
  const [year, month] = periodLabel.split("-").map(Number);
  return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
}

/** « de novembre 2026 » / « d’octobre 2026 ». */
export function ofPeriod(periodLabel: string) {
  const name = periodName(periodLabel);
  return /^[aeiouyàâéèêh]/i.test(name) ? `d’${name}` : `de ${name}`;
}
