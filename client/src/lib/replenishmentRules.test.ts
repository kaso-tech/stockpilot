import { describe, expect, it } from "vitest";
import { groupRestockBySupplier, recommendedRestockQuantity } from "./replenishmentRules";

describe("réapprovisionnement des produits sous le seuil", () => {
  it("propose de remonter au-dessus du seuil", () => {
    expect(recommendedRestockQuantity(2, 10)).toBe(9);
    expect(recommendedRestockQuantity(15, 10)).toBe(1);
    expect(recommendedRestockQuantity(21.917, 30)).toBe(9.083);
  });
  it("regroupe par fournisseur, sans fournisseur en dernier", () => {
    const names: Record<number, string> = { 1: "Sodibo", 2: "Brakina" };
    const groups = groupRestockBySupplier([
      { productId: 1, supplierId: 1, quantity: 5, purchasePriceCents: 1000 },
      { productId: 2, supplierId: null, quantity: 3, purchasePriceCents: 500 },
      { productId: 3, supplierId: 2, quantity: 2, purchasePriceCents: 2000 },
      { productId: 4, supplierId: 1, quantity: 1, purchasePriceCents: 1000 },
      { productId: 5, supplierId: 2, quantity: 0, purchasePriceCents: 2000 },
    ], id => names[id]!);
    expect(groups.map(group => group.supplierId)).toEqual([2, 1, null]);
    expect(groups[1]).toMatchObject({ totalCents: 6000, lines: [{ productId: 1 }, { productId: 4 }] });
    expect(groups[0]!.lines).toHaveLength(1);
  });
});
