import { describe, expect, it } from "vitest";
import { filterOptions } from "./SearchableSelect";

const options = Array.from({ length: 1500 }, (_, index) => ({ value: String(index), label: `Produit ${index}`, hint: `REF-${index}` }));
describe("filterOptions", () => {
  it("limite l’affichage sur une très longue liste et compte le reste", () => {
    const result = filterOptions(options, "");
    expect(result.visible).toHaveLength(80);
    expect(result.hidden).toBe(1420);
  });
  it("cherche dans le nom, l’indication et les mots-clés, sans tenir compte des accents", () => {
    expect(filterOptions(options, "ref-1499").visible.map(option => option.value)).toEqual(["1499"]);
    expect(filterOptions([{ value: "1", label: "Café moulu", keywords: ["épicerie"] }], "epicerie").total).toBe(1);
    expect(filterOptions([{ value: "1", label: "Café moulu" }], "cafe").total).toBe(1);
  });
});
