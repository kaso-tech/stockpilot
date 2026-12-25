import { describe, expect, it } from "vitest";
import { bestPromotion, earnedPoints, promotionHint, redeemablePoints, type PromotionRule } from "./promotions";

const rule = (patch: Partial<PromotionRule>): PromotionRule => ({ id: 1, name: "Promo", kind: "percent", value: 1000, minQuantity: 0, buyQuantity: null, freeQuantity: null, scope: "all", category: null, productIds: [], channel: "all", customerType: "all", startDate: "2026-12-01", endDate: "2026-12-31", active: true, ...patch });
const line = { productId: 7, category: "Huiles", quantity: 10, lineSubtotalCents: 60000, channel: "pos" as const, customerType: "ordinary" as const, today: "2026-12-25" };

describe("promotions", () => {
  it("choisit la remise la plus avantageuse parmi celles qui s'appliquent", () => {
    const rules = [rule({ id: 1, value: 1000 }), rule({ id: 2, kind: "bundle", name: "Lot", buyQuantity: 4, freeQuantity: 1, scope: "products", productIds: [7] }), rule({ id: 3, kind: "amount", value: 500, scope: "category", category: "huiles" })];
    // 10 % = 6 000 ; 4+1 → 2 offerts = 12 000 ; 5 F × 10 = 5 000
    expect(bestPromotion(rules, line)).toEqual({ promotionId: 2, label: "Lot (4 + 1 offert)", discountCents: 12000 });
    expect(bestPromotion(rules, { ...line, quantity: 3, lineSubtotalCents: 18000 })).toMatchObject({ promotionId: 1, label: "Promo (−10 %)", discountCents: 1800 });
    expect(bestPromotion([rule({ kind: "bundle", name: "Huile 4+1", buyQuantity: 4, freeQuantity: 1 })], line)?.label).toBe("Huile 4+1");
  });

  it("respecte période, canal, type de client, minimum et produits", () => {
    expect(bestPromotion([rule({ endDate: "2026-12-24" })], line)).toBeNull();
    expect(bestPromotion([rule({ startDate: "2026-12-26" })], line)).toBeNull();
    expect(bestPromotion([rule({ active: false })], line)).toBeNull();
    expect(bestPromotion([rule({ channel: "invoice" })], line)).toBeNull();
    expect(bestPromotion([rule({ channel: "invoice" })], { ...line, channel: "quote" })).not.toBeNull();
    expect(bestPromotion([rule({ customerType: "wholesale" })], line)).toBeNull();
    expect(bestPromotion([rule({ minQuantity: 12 })], line)).toBeNull();
    expect(bestPromotion([rule({ scope: "products", productIds: [8] })], line)).toBeNull();
    expect(bestPromotion([rule({ kind: "amount", value: 999999 })], line)?.discountCents).toBe(60000);
    expect(promotionHint([rule({ kind: "bundle", name: "Lot", buyQuantity: 4, freeQuantity: 1 })], { ...line, quantity: 4, lineSubtotalCents: 24000 })).toBe("Encore 1 pour profiter de « Lot (4 + 1 offert) »");
  });

  it("calcule les points gagnés et utilisables", () => {
    const rules = { enabled: true, earnPerCents: 100000, pointValueCents: 1000, minRedeemPoints: 100 };
    expect(earnedPoints(rules, 2_550_000)).toBe(25);
    expect(redeemablePoints(rules, 99, 5_000_000)).toBe(0);
    expect(redeemablePoints(rules, 300, 5_000_000)).toBe(300);
    expect(redeemablePoints(rules, 300, 150_000)).toBe(150);
    expect(redeemablePoints({ ...rules, enabled: false }, 300, 150_000)).toBe(0);
  });
});
