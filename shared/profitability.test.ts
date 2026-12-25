import { describe, expect, it } from "vitest";
import { allocate, lineProfits, marginRate } from "./profitability";

describe("rentabilité", () => {
  it("répartit sans perdre de centime", () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(0, [5, 5])).toEqual([0, 0]);
    expect(allocate(7, [0, 0])).toEqual([0, 0]);
    expect(allocate(1000, [3000, 1000]).reduce((a, b) => a + b, 0)).toBe(1000);
  });

  it("déduit la remise globale, les commissions et la TVA n'entre pas", () => {
    const [riz, huile] = lineProfits(
      [{ id: 1, customerId: 9, subtotalCents: 40000, invoiceDiscountCents: 4000, deliveryFeeCents: 2000, commissionCents: 1000 }],
      [
        { id: 1, saleId: 1, productId: 10, quantity: 2, returnedQuantity: 0, lostQuantity: 0, lineSubtotalCents: 32000, lineTotalCents: 30000, lineCostCents: 24000 },
        { id: 2, saleId: 1, productId: 11, quantity: 2, returnedQuantity: 0, lostQuantity: 0, lineSubtotalCents: 10000, lineTotalCents: 10000, lineCostCents: 8000 },
      ],
    );
    expect(riz).toMatchObject({ revenueCents: 27000, costCents: 24000, marginCents: 3000, commissionCents: 750, netMarginCents: 2250, discountCents: 5000, customerId: 9 });
    expect(huile).toMatchObject({ revenueCents: 9000, costCents: 8000, marginCents: 1000, commissionCents: 250, netMarginCents: 750 });
    expect(marginRate(riz!)).toBe(8.3);
  });

  it("retire les retours et compte la perte des articles non remis en stock", () => {
    const [line] = lineProfits(
      [{ id: 1, customerId: null, subtotalCents: 50000, invoiceDiscountCents: 0, deliveryFeeCents: 0, commissionCents: 0 }],
      [{ id: 1, saleId: 1, productId: 10, quantity: 5, returnedQuantity: 2, lostQuantity: 1, lineSubtotalCents: 50000, lineTotalCents: 50000, lineCostCents: 40000 }],
    );
    expect(line).toMatchObject({ revenueCents: 30000, costCents: 24000, lossCents: 8000, marginCents: -2000, quantity: 3 });
    expect(marginRate({ revenueCents: 0, netMarginCents: 0 })).toBeNull();
  });
});
