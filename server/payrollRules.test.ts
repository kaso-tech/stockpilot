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
