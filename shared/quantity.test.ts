import { describe, expect, it } from "vitest";
import { formatQuantity, lineAmountCents, parseQuantity, quantityError, quantitySchema, roundQty, toQty } from "./quantity";
import { allocateFefo } from "../server/lotRules";
import { resultingStock } from "../server/stockRules";
import { calculatePartialReturn } from "../server/returnRules";
import { restockLots } from "./expiry";

describe("quantités décimales", () => {
  it("arrondit au millième sans erreur de virgule flottante", () => {
    expect(roundQty(0.1 + 0.2)).toBe(0.3);
    expect(roundQty(2.0005)).toBe(2.001);
    expect(roundQty(-0.0001)).toBe(0);
    expect(toQty("12.500")).toBe(12.5);
  });
  it("lit et affiche les saisies françaises", () => {
    expect(parseQuantity("2,5")).toBe(2.5);
    expect(parseQuantity("1 250,75")).toBe(1250.75);
    expect(parseQuantity("abc")).toBeNull();
    expect(formatQuantity(2.5)).toBe("2,5");
    expect(formatQuantity(1250.125)).toBe("1\u00a0250,125");
  });
  it("refuse une décimale pour un produit compté à l'unité", () => {
    expect(quantityError({ decimalQuantities: false, name: "Savon" }, 2.5)).toMatch(/Savon/);
    expect(quantityError({ decimalQuantities: true }, 2.5)).toBeNull();
    expect(quantityError({ decimalQuantities: true }, 2.0001)).toMatch(/Trois chiffres/);
    expect(quantitySchema().safeParse(0.125).success).toBe(true);
    expect(quantitySchema().safeParse(0).success).toBe(false);
  });
  it("calcule les montants au franc près", () => {
    expect(lineAmountCents(2.5, 120_000)).toBe(300_000);
    expect(lineAmountCents(0.333, 100_000)).toBe(33_300);
  });
  it("débite le stock et les lots en décimales", () => {
    expect(resultingStock(10, "exit", 2.75)).toBe(7.25);
    expect(resultingStock(0.3, "exit", 0.1)).toBe(0.2);
    const lots = [{ id: 1, quantity: 1.2, lotNumber: "A", expiryDate: "2027-01-01", receivedAt: "2026-01-01" }, { id: 2, quantity: 3, lotNumber: "B", expiryDate: "2027-06-01", receivedAt: "2026-01-01" }];
    expect(allocateFefo(lots, 1.5).map(lot => lot.quantity)).toEqual([1.2, 0.3]);
    expect(restockLots([{ lotNumber: "A", expiryDate: null, quantity: 1.2 }, { lotNumber: "B", expiryDate: null, quantity: 0.3 }], 0.1, 0.5).map(lot => lot.quantity)).toEqual([0.2, 0.3]);
  });
  it("rembourse au prorata d'un retour partiel au poids", () => {
    const sale = { totalCents: 300_000, deliveryFeeCents: 0, amountPaidCents: 300_000 };
    const items = [{ id: 1, productId: 1, productName: "Viande", quantity: 2.5, returnedQuantity: 0, lineTotalCents: 300_000, lineCostCents: 200_000 }];
    const result = calculatePartialReturn(sale, items, [{ saleItemId: 1, quantity: 0.5, restock: true }]);
    expect(result.refundCents).toBe(60_000);
    expect(result.fullyReturned).toBe(false);
    expect(calculatePartialReturn(sale, items, [{ saleItemId: 1, quantity: 2.5, restock: true }]).fullyReturned).toBe(true);
    expect(() => calculatePartialReturn(sale, items, [{ saleItemId: 1, quantity: 2.6, restock: true }])).toThrow();
  });
});
