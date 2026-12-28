import { describe, expect, it } from "vitest";
import { suggestedRestock, thresholdRestock } from "./restock";

describe("quantités conseillées", () => {
  it("règle du seuil", () => {
    expect(thresholdRestock(2, 10)).toBe(9);
    expect(thresholdRestock(21.917, 30)).toBe(9.083);
    expect(suggestedRestock({ stock: 2, threshold: 10, sold: 300, mode: "threshold", coverDays: 30 }).quantity).toBe(9);
  });
  it("selon les ventes : couvre les jours demandés", () => {
    // 90 vendus en 30 jours = 3 / jour ; 30 jours = 90 ; stock 8 → 82
    expect(suggestedRestock({ stock: 8, threshold: 10, sold: 90, mode: "sales", coverDays: 30 })).toMatchObject({ quantity: 82, basis: "sales", dailyRate: 3 });
    // 15 jours = 45 − 8 = 37
    expect(suggestedRestock({ stock: 8, threshold: 10, sold: 90, mode: "sales", coverDays: 15 }).quantity).toBe(37);
    // arrondi au-dessus pour les pièces
    expect(suggestedRestock({ stock: 0, threshold: 1, sold: 10, mode: "sales", coverDays: 7 }).quantity).toBe(3);
    // au poids : au millième
    expect(suggestedRestock({ stock: 1.5, threshold: 2, sold: 12.3, mode: "sales", coverDays: 30, decimal: true }).quantity).toBe(10.8);
  });
  it("jamais moins que le seuil, et sans vente on garde le seuil", () => {
    expect(suggestedRestock({ stock: 5, threshold: 40, sold: 3, mode: "sales", coverDays: 30 })).toMatchObject({ quantity: 36, basis: "threshold" });
    expect(suggestedRestock({ stock: 5, threshold: 10, sold: 0, mode: "sales", coverDays: 30 })).toMatchObject({ quantity: 6, basis: "threshold" });
  });
});
