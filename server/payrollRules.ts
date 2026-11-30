import { dailyWeekdays } from "@shared/dailyWeekdays";
import { fixedRemunerationCents } from "./commerceRules";

/** Nombre de jours du mois (YYYY-MM) qui tombent sur les jours de la semaine retenus. */
export function allowanceDaysInMonth(periodLabel: string, weekdaysCode: number | null | undefined) {
  const [year, month] = periodLabel.split("-").map(Number);
  const days = dailyWeekdays(weekdaysCode);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let count = 0;
  for (let day = 1; day <= last; day += 1) { const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); if (days.includes(weekday === 0 ? 7 : weekday)) count += 1; }
  return count;
}

type Profile = { remunerationMode: "fixed" | "commission" | "fixed_plus_commission"; fixedMonthlyCents: number; dailyAllowanceCents?: number | null; allowanceWeekdays?: number | null; allowancePayout?: "daily" | "monthly" | null } | null | undefined;

/** Montants calculés d’une ligne de paie : salaire fixe, commissions du mois, indemnités cumulées (si versées au mois). */
export function computedPayrollAmounts(profile: Profile, commissionCents: number, periodLabel: string) {
  const fixedCents = profile ? fixedRemunerationCents(profile.remunerationMode, profile.fixedMonthlyCents) : 0;
  const allowanceCents = profile && profile.allowancePayout === "monthly" && (profile.dailyAllowanceCents ?? 0) > 0 ? (profile.dailyAllowanceCents ?? 0) * allowanceDaysInMonth(periodLabel, profile.allowanceWeekdays) : 0;
  return { fixedCents, commissionCents: Math.max(0, commissionCents), allowanceCents };
}

/** Net à payer d’une ligne (jamais négatif). */
export function payrollLineNet(line: { fixedCents: number; commissionCents: number; allowanceCents: number; bonusCents: number; deductionCents: number }) {
  return Math.max(0, line.fixedCents + line.commissionCents + line.allowanceCents + line.bonusCents - line.deductionCents);
}

export type EarningsStatus = "estimate" | "draft" | "validated";
type EarningsLine = { fixedCents: number; commissionCents: number; allowanceCents: number; bonusCents: number; deductionCents: number; note?: string | null };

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
    deductionCents: base.deductionCents,
    note: base.note ?? null,
    netCents,
    paidCents: input.paidCents,
    remainingCents: Math.max(0, netCents - input.paidCents),
  };
}
