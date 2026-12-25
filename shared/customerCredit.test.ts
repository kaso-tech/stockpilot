import { describe, expect, it } from "vitest";
import { agingBuckets, allocatePayment, creditRefusal, dueDateFrom, overdueDays, saleOwedCents } from "./customerCredit";

const money = (cents: number) => `${cents / 100} F`;
describe("comptes clients", () => {
  it("calcule le reste dû, moyen « Crédit » compris", () => {
    expect(saleOwedCents({ totalCents: 10000, amountPaidCents: 4000 }, 0)).toBe(6000);
    expect(saleOwedCents({ totalCents: 10000, amountPaidCents: 10000 }, 10000)).toBe(10000);
    // Retour de 3000 remboursé « à crédit » : il reste 7000 dus.
    expect(saleOwedCents({ totalCents: 10000, returnedCents: 3000, amountPaidCents: 7000 }, 7000)).toBe(7000);
    // Retour de 3000 remboursé en espèces sur une vente à crédit : le client doit encore 10000.
    expect(saleOwedCents({ totalCents: 10000, returnedCents: 3000, amountPaidCents: 7000 }, 10000)).toBe(10000);
    expect(saleOwedCents({ totalCents: 10000, amountPaidCents: 10000 }, 0)).toBe(0);
  });
  it("calcule échéances et retards", () => {
    expect(dueDateFrom("2026-12-25", 30)).toBe("2027-01-24");
    expect(overdueDays("2026-12-01", "2026-12-25")).toBe(24);
    expect(overdueDays("2026-12-30", "2026-12-25")).toBe(0);
    expect(overdueDays(null, "2026-12-25")).toBe(0);
    expect(agingBuckets([{ owedCents: 100, dueDate: "2027-01-01" }, { owedCents: 200, dueDate: "2026-12-10" }, { owedCents: 300, dueDate: "2026-10-01" }], "2026-12-25")).toEqual({ current: 100, late30: 200, late60: 0, late90: 300 });
  });
  it("répartit un règlement sur les plus anciennes", () => {
    const items = [
      { saleId: 3, invoiceNumber: "F3", owedCents: 5000, dueDate: "2027-01-10", createdAt: "2026-12-10" },
      { saleId: 1, invoiceNumber: "F1", owedCents: 3000, dueDate: "2026-12-01", createdAt: "2026-11-01" },
      { saleId: 2, invoiceNumber: "F2", owedCents: 4000, dueDate: null, createdAt: "2026-12-05" },
    ];
    expect(allocatePayment(items, 6000)).toEqual({ allocations: [{ saleId: 1, invoiceNumber: "F1", amountCents: 3000 }, { saleId: 2, invoiceNumber: "F2", amountCents: 3000 }], unallocatedCents: 0 });
    expect(allocatePayment(items, 20000).unallocatedCents).toBe(8000);
    expect(allocatePayment(items, 6000, [3]).allocations).toEqual([{ saleId: 3, invoiceNumber: "F3", amountCents: 5000 }]);
  });
  it("refuse un crédit hors plafond, suspendu ou en retard", () => {
    const base = { customerName: "Sodima", blocked: false, limitCents: 100000, outstandingCents: 80000, newCreditCents: 10000, overdueCents: 0, blockWhenOverdue: false, formatMoney: money };
    expect(creditRefusal(base)).toBeNull();
    expect(creditRefusal({ ...base, newCreditCents: 30000 })).toContain("Crédit encore possible : 200 F");
    expect(creditRefusal({ ...base, blocked: true })).toContain("suspendu");
    expect(creditRefusal({ ...base, overdueCents: 5000, blockWhenOverdue: true })).toContain("échues");
    expect(creditRefusal({ ...base, limitCents: null, newCreditCents: 10_000_000 })).toBeNull();
    expect(creditRefusal({ ...base, blocked: true, newCreditCents: 0 })).toBeNull();
  });
});
