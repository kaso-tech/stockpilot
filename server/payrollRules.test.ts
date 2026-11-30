import { describe, expect, it } from "vitest";
import { allowanceDaysInMonth, computedPayrollAmounts, payrollLineNet } from "./payrollRules";

describe("paie du mois", () => {
  it("compte les jours d’indemnité du mois selon les jours retenus", () => {
    expect(allowanceDaysInMonth("2026-11", 7)).toBe(30);
    expect(allowanceDaysInMonth("2026-11", 6)).toBe(25); // novembre 2026 : 5 dimanches
    expect(allowanceDaysInMonth("2026-02", 7)).toBe(28);
  });
  it("calcule fixe, commissions et indemnités cumulées au mois", () => {
    expect(computedPayrollAmounts({ remunerationMode: "fixed_plus_commission", fixedMonthlyCents: 5_000_000, dailyAllowanceCents: 100_000, allowanceWeekdays: 6, allowancePayout: "monthly" }, 120_000, "2026-11")).toEqual({ fixedCents: 5_000_000, commissionCents: 120_000, allowanceCents: 2_500_000 });
    expect(computedPayrollAmounts({ remunerationMode: "commission", fixedMonthlyCents: 5_000_000, dailyAllowanceCents: 100_000, allowanceWeekdays: 6, allowancePayout: "daily" }, 0, "2026-11")).toEqual({ fixedCents: 0, commissionCents: 0, allowanceCents: 0 });
  });
  it("net = fixe + commissions + indemnités + prime − retenue, jamais négatif", () => {
    expect(payrollLineNet({ fixedCents: 100, commissionCents: 20, allowanceCents: 30, bonusCents: 10, deductionCents: 40 })).toBe(120);
    expect(payrollLineNet({ fixedCents: 0, commissionCents: 0, allowanceCents: 0, bonusCents: 0, deductionCents: 50 })).toBe(0);
  });
});

import { memberEarnings } from "./payrollRules";
import { lastMonths } from "./routers/myEarnings";
describe("memberEarnings", () => {
  const profile = { remunerationMode: "fixed_plus_commission" as const, fixedMonthlyCents: 5_000_000, dailyAllowanceCents: 0 };
  it("sans paie du mois : estimation depuis la fiche et les commissions", () => {
    expect(memberEarnings({ line: null, runStatus: null, profile, commissionCents: 120_000, periodLabel: "2026-11", paidCents: 2_000_000 })).toMatchObject({ status: "estimate", fixedCents: 5_000_000, commissionCents: 120_000, bonusCents: 0, netCents: 5_120_000, remainingCents: 3_120_000 });
  });
  it("paie préparée ou validée : reprend exactement la ligne (primes et retenues comprises)", () => {
    const line = { fixedCents: 5_000_000, commissionCents: 100_000, allowanceCents: 0, bonusCents: 500_000, deductionCents: 200_000, note: "Avance du 12" };
    expect(memberEarnings({ line, runStatus: "validated", profile, commissionCents: 999_999, periodLabel: "2026-11", paidCents: 5_400_000 })).toMatchObject({ status: "validated", netCents: 5_400_000, remainingCents: 0, note: "Avance du 12" });
  });
  it("le reste à recevoir n’est jamais négatif", () => {
    expect(memberEarnings({ line: null, runStatus: null, profile: null, commissionCents: 0, periodLabel: "2026-11", paidCents: 10_000 }).remainingCents).toBe(0);
  });
});
describe("lastMonths", () => {
  it("donne les 12 derniers mois en passant l’année", () => {
    const months = lastMonths("2026-02");
    expect(months.slice(0, 3)).toEqual(["2026-02", "2026-01", "2025-12"]);
    expect(months).toHaveLength(12);
  });
});
