import { describe, expect, it } from "vitest";
import { supplierBillAmountForOrder, supplierBillDueDate, supplierBillStatus } from "./supplierBillRules";

describe("factures fournisseurs", () => {
  const order = { subtotalCents: 100_000, vatCents: 18_000, deliveryFeeCents: 5_000, totalCents: 123_000 };
  it("dette = reçu + TVA au prorata + livraison ; total exact à la réception complète", () => {
    expect(supplierBillAmountForOrder(order, [{ quantity: 10, receivedQuantity: 4, purchasePriceCents: 10_000 }])).toBe(40_000 + 7_200 + 5_000);
    expect(supplierBillAmountForOrder(order, [{ quantity: 10, receivedQuantity: 10, purchasePriceCents: 10_000 }])).toBe(123_000);
    expect(supplierBillAmountForOrder(order, [{ quantity: 10, receivedQuantity: 0, purchasePriceCents: 10_000 }])).toBe(0);
  });
  it("statut payé dès que le règlement couvre le montant ; rouvert si le montant augmente", () => {
    expect(supplierBillStatus({ amountCents: 1000, paidCents: 1000, status: "open" })).toBe("paid");
    expect(supplierBillStatus({ amountCents: 1500, paidCents: 1000, status: "paid" })).toBe("open");
    expect(supplierBillStatus({ amountCents: 1500, paidCents: 0, status: "cancelled" })).toBe("cancelled");
  });
  it("échéance = réception + délai fournisseur", () => {
    expect(supplierBillDueDate(new Date(Date.UTC(2026, 10, 28, 9)), 30).toISOString().slice(0, 10)).toBe("2026-12-28");
    expect(supplierBillDueDate(new Date(Date.UTC(2026, 10, 28, 9)), 0).toISOString().slice(0, 10)).toBe("2026-11-28");
  });
});
