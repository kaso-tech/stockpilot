import { describe, expect, it } from "vitest";
import { assortmentChanges } from "./warehouseStock";

describe("assortmentChanges", () => {
  it("ajoute les produits cochés et retire les décochés sans stock", () => {
    const current = [{ productId: 1, quantity: 0 }, { productId: 2, quantity: 5 }, { productId: 3, quantity: 0 }];
    expect(assortmentChanges(current, [1, 4])).toEqual({ toAdd: [4], toRemove: [3], keptWithStock: [2] });
  });
  it("ne retire jamais un produit qui a encore du stock (même négatif)", () => {
    expect(assortmentChanges([{ productId: 9, quantity: -2 }], [])).toEqual({ toAdd: [], toRemove: [], keptWithStock: [9] });
  });
  it("ignore les doublons", () => {
    expect(assortmentChanges([], [5, 5, 6])).toEqual({ toAdd: [5, 6], toRemove: [], keptWithStock: [] });
  });
});
