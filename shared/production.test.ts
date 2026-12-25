import { describe, expect, it } from "vitest";
import { producibleQuantity, productionCost, productionNumber, scaleRecipe, scaledExtraCost, scaledQuantity } from "./production";

describe("production", () => {
  // Pain : 50 pains = 25 kg de farine, 0,5 kg de levure, 10 sachets de sel (à la pièce).
  const lines = [
    { productId: 1, quantity: 25, decimalQuantities: true },
    { productId: 2, quantity: 0.5, decimalQuantities: true },
    { productId: 3, quantity: 10, decimalQuantities: false },
  ];
  it("met la recette à l'échelle", () => {
    expect(scaleRecipe(lines, 50, 120).map(line => line.required)).toEqual([60, 1.2, 24]);
    expect(scaledQuantity(lines[2], 50, 7)).toBe(2); // 1,4 sachet → 2
    expect(scaledQuantity(lines[0], 50, 0)).toBe(0);
  });
  it("calcule la capacité avec le composant limitant", () => {
    expect(producibleQuantity(lines, 50, new Map([[1, 100], [2, 3], [3, 1000]]))).toBe(200);
    expect(producibleQuantity(lines, 50, new Map([[1, 100], [2, 0.3], [3, 1000]]))).toBe(30);
    expect(producibleQuantity(lines, 50, new Map([[1, 100], [2, 3]]))).toBe(0);
    // 3 sachets : 15 pains demandent 3 sachets, 16 en demandent 4.
    expect(producibleQuantity(lines, 50, new Map([[1, 100], [2, 3], [3, 3]]))).toBe(15);
  });
  it("calcule le coût de revient", () => {
    expect(productionCost([{ quantity: 25, unitCostCents: 50000 }, { quantity: 0.5, unitCostCents: 300000 }], 150000, 48)).toEqual({ componentsCostCents: 1400000, totalCostCents: 1550000, unitCostCents: 32292 });
    expect(productionCost([], 0, 0).unitCostCents).toBe(0);
    expect(scaledExtraCost(150000, 50, 100)).toBe(300000);
  });
  it("numérote les productions", () => {
    expect(productionNumber(new Date(2026, 11, 5), 42)).toBe("PRD-20261205-0042");
  });
});
