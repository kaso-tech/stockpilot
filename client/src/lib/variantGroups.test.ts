import { describe, expect, it } from "vitest";
import { groupSearchResults } from "./variantGroups";

const axes = [{ id: "t", name: "Taille", values: ["S", "M"] }];
const item = (id: number, modelId: number | null) => ({ id, modelId, modelName: modelId ? "T-shirt" : null, modelAxes: modelId ? axes : null, quantity: 1, retailPriceCents: 100 });

describe("résultats de recherche en caisse", () => {
  it("regroupe plusieurs variantes du même modèle et garde une variante seule telle quelle", () => {
    const entries = groupSearchResults([item(1, null), item(2, 7), item(3, 7), item(4, 8)]);
    expect(entries.map(entry => entry.kind === "model" ? `m${entry.modelId}:${entry.variants.length}` : `p${entry.product.id}`)).toEqual(["p1", "m7:2", "p4"]);
  });
});
