import { describe, expect, it } from "vitest";
import { allowanceDaysInMonth, computedPayrollAmounts, payrollLineNet } from "./payrollRules";

describe("paie du mois", () => {
  it("compte les jours d’indemnité du mois selon les jours retenus", () => {
    expect(allowanceDaysInMonth("2026-11", 7)).toBe(30);
    expect(allowanceDaysInMonth("2026-11", 6)).toBe(25); // novembre 2026 : 5 dimanches
    // Contrat : l'indemnité s'arrête au dernier jour prévu.
    expect(allowanceDaysInMonth("2026-11", 7, "2026-11-10")).toBe(10);
    expect(allowanceDaysInMonth("2026-11", 7, "2026-10-31")).toBe(0);
    expect(allowanceDaysInMonth("2026-11", 7, "2026-12-15")).toBe(30);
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

import { defaultPaymentPeriod, payrollOverpaymentMessage } from "./payrollRules";
describe("defaultPaymentPeriod", () => {
  it("propose le mois précédent si sa paie existe et n’est pas soldée", () => {
    expect(defaultPaymentPeriod([{ periodLabel: "2026-11", status: "draft", remainingCents: 10 }], "2026-12")).toBe("2026-11");
    expect(defaultPaymentPeriod([{ periodLabel: "2025-12", status: "validated", remainingCents: 10 }], "2026-01")).toBe("2025-12");
  });
  it("sinon le mois en cours (paie soldée ou pas encore préparée)", () => {
    expect(defaultPaymentPeriod([{ periodLabel: "2026-11", status: "validated", remainingCents: 0 }], "2026-12")).toBe("2026-12");
    expect(defaultPaymentPeriod([{ periodLabel: "2026-11", status: "estimate", remainingCents: 500 }], "2026-12")).toBe("2026-12");
  });
});
describe("payrollOverpaymentMessage", () => {
  it("laisse passer un paiement dans le reste, ou sans paie préparée (avance)", () => {
    expect(payrollOverpaymentMessage({ status: "validated", remainingCents: 5000, amountCents: 5000, monthLabel: "de novembre 2026" })).toBeNull();
    expect(payrollOverpaymentMessage({ status: "estimate", remainingCents: 0, amountCents: 99_999, monthLabel: "de novembre 2026" })).toBeNull();
  });
  it("refuse au-delà du reste de la paie (préparée ou validée)", () => {
    expect(payrollOverpaymentMessage({ status: "draft", remainingCents: 5000, amountCents: 6000, monthLabel: "de novembre 2026" })).toMatch(/dépasse le reste de la paie de novembre 2026/);
    expect(payrollOverpaymentMessage({ status: "validated", remainingCents: 0, amountCents: 100, monthLabel: "de novembre 2026" })).toMatch(/déjà soldée/);
  });
});

import { ofPeriod } from "./payrollRules";
describe("ofPeriod", () => { it("élide devant une voyelle", () => { expect(ofPeriod("2026-10")).toBe("d’octobre 2026"); expect(ofPeriod("2026-08")).toBe("d’août 2026"); expect(ofPeriod("2026-11")).toBe("de novembre 2026"); }); });
