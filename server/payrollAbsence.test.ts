import { describe, expect, it } from "vitest";
import { absenceDeductionCents, payrollLineNet } from "./payrollRules";

describe("retenue d'absence (pointage)", () => {
  it("retient la part du salaire fixe des jours prévus non travaillés", () => {
    expect(absenceDeductionCents(7_800_000, 2, 26)).toBe(600_000);
    expect(absenceDeductionCents(7_800_000, 0, 26)).toBe(0);
    expect(absenceDeductionCents(0, 3, 26)).toBe(0);
    expect(absenceDeductionCents(100_000, 40, 26)).toBe(100_000);
  });
  it("déduit la retenue du net", () => {
    expect(payrollLineNet({ fixedCents: 7_800_000, commissionCents: 0, allowanceCents: 0, bonusCents: 0, deductionCents: 0, absenceDeductionCents: 600_000 })).toBe(7_200_000);
  });
});
