import { describe, expect, it } from "vitest";
import { addDays, allowanceEndDate, contractError, contractPhase, durationLabel, endAfterMonths, endIndemnityCents } from "./staffContracts";

describe("contrats de l'équipe", () => {
  it("calcule la fin après N mois (veille du même jour)", () => {
    expect(endAfterMonths("2027-01-01", 6)).toBe("2027-06-30");
    expect(endAfterMonths("2027-01-31", 1)).toBe("2027-02-27");
    expect(endAfterMonths("2027-03-15", 12)).toBe("2028-03-14");
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
  });
  it("affiche une durée lisible", () => {
    expect(durationLabel("2027-01-01", "2027-06-30")).toBe("6 mois");
    expect(durationLabel("2027-01-01", "2028-02-29")).toBe("1 an et 2 mois");
    expect(durationLabel("2027-01-01", "2027-01-12")).toBe("12 jours");
  });
  it("calcule l'indemnité de fin selon la règle", () => {
    const ctx = { monthlySalaryCents: 100_000_00, paidDuringContractCents: 1_200_000_00, startDate: "2025-01-01", endDate: "2026-12-31" };
    expect(endIndemnityCents({ indemnityMode: "fixed", indemnityValue: 50_000_00 }, ctx)).toBe(50_000_00);
    expect(endIndemnityCents({ indemnityMode: "salary_months", indemnityValue: 150 }, ctx)).toBe(150_000_00);
    expect(endIndemnityCents({ indemnityMode: "percent_paid", indemnityValue: 1000 }, ctx)).toBe(120_000_00);
    // 2 ans d'ancienneté × 0,3 mois par an = 0,6 mois
    expect(Math.round(endIndemnityCents({ indemnityMode: "salary_months_per_year", indemnityValue: 30 }, ctx) / 100)).toBe(Math.round(100_000 * 0.3 * (730 / 365.25)));
    expect(endIndemnityCents({ indemnityMode: "none", indemnityValue: 0 }, ctx)).toBe(0);
  });
  it("limite l'indemnité journalière", () => {
    expect(allowanceEndDate({ allowanceLimit: "days", allowanceDays: 30, startDate: "2027-01-01", endDate: null })).toBe("2027-01-30");
    expect(allowanceEndDate({ allowanceLimit: "days", allowanceDays: 90, startDate: "2027-01-01", endDate: "2027-02-28" })).toBe("2027-02-28");
    expect(allowanceEndDate({ allowanceLimit: "contract", allowanceDays: null, startDate: "2027-01-01", endDate: "2027-06-30" })).toBe("2027-06-30");
    expect(allowanceEndDate({ allowanceLimit: "none", allowanceDays: null, startDate: "2027-01-01", endDate: "2027-06-30" })).toBeNull();
  });
  it("donne l'état du contrat et l'alerte avant la fin", () => {
    const c = { status: "active", startDate: "2027-01-01", endDate: "2027-06-30", trialEndDate: "2027-01-31" };
    expect(contractPhase(c, "2026-12-20", 30)).toBe("upcoming");
    expect(contractPhase(c, "2027-01-10", 30)).toBe("trial");
    expect(contractPhase(c, "2027-03-10", 30)).toBe("active");
    expect(contractPhase(c, "2027-06-05", 30)).toBe("ending");
    expect(contractPhase(c, "2027-07-02", 30)).toBe("expired");
  });
  it("refuse un CDD sans fin et un pourcentage au-delà de 100 %", () => {
    const base = { contractType: "cdd" as const, startDate: "2027-01-01", endDate: null, trialEndDate: null, noticeDays: 15, allowanceLimit: "none" as const, allowanceDays: null, indemnityMode: "none" as const, indemnityValue: 0 };
    expect(contractError(base)).toMatch(/date de fin/);
    expect(contractError({ ...base, endDate: "2027-06-30", indemnityMode: "percent_paid", indemnityValue: 12_000 })).toMatch(/100 %/);
    expect(contractError({ ...base, endDate: "2027-06-30" })).toBeNull();
  });
});
