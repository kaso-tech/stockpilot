import { describe, expect, it } from "vitest";
import { disbursementJournal, paymentNeedsApproval, resolveAccountCodes } from "./financeRules";

describe("finances avancées", () => {
  it("applique les numéros personnalisés valides et garde les autres par défaut", () => {
    const codes = resolveAccountCodes(JSON.stringify({ rent: "6222", bank: "abc", cash: "5711" }));
    expect(codes.rent.number).toBe("6222");
    expect(codes.bank.number).toBe("521100");
    expect(codes.cash.number).toBe("5711");
    expect(resolveAccountCodes("{invalide").payroll.number).toBe("661100");
  });
  it("approbation seulement si le mode avancé et le circuit sont actifs, au-dessus du seuil, hors administrateur", () => {
    const settings = { advancedMode: true, approvalEnabled: true, approvalThresholdCents: 10_000_000 };
    expect(paymentNeedsApproval(settings, "manager", 10_000_000)).toBe(true);
    expect(paymentNeedsApproval(settings, "manager", 9_999_999)).toBe(false);
    expect(paymentNeedsApproval(settings, "admin", 50_000_000)).toBe(false);
    expect(paymentNeedsApproval({ ...settings, advancedMode: false }, "manager", 50_000_000)).toBe(false);
    expect(paymentNeedsApproval(null, "accountant", 50_000_000)).toBe(false);
  });
  it("produit un journal équilibré pièce par pièce", () => {
    const lines = disbursementJournal({ codes: resolveAccountCodes(null),
      expenses: [{ id: 1, date: "2026-11-05", category: "rent", description: "Loyer novembre", amountCents: 5_000_000 }],
      payroll: [{ id: 2, date: "2026-11-30", kind: "mixed", beneficiary: "Awa", periodLabel: "2026-11", amountCents: 4_500_000 }],
      bills: [{ id: 3, date: "2026-11-10", supplier: "Grossiste", label: "BC-1", reference: "F-12", amountCents: 17_500_000 }],
      billPayments: [{ id: 4, date: "2026-11-20", supplier: "Grossiste", label: "BC-1", method: "mobile_money", amountCents: 2_000_000 }] });
    expect(lines).toHaveLength(8);
    const pieces = new Map<string, number>();
    for (const line of lines) pieces.set(line.piece, (pieces.get(line.piece) ?? 0) + line.debitCents - line.creditCents);
    expect([...pieces.values()].every(total => total === 0)).toBe(true);
    expect(lines.find(line => line.piece === "DEP-1" && line.debitCents)?.account).toBe("622200");
    expect(lines.find(line => line.piece === "RF-4" && line.creditCents)?.account).toBe("521300");
  });
});
