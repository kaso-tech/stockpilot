import { describe, expect, it } from "vitest";
import { isCompleteVariant, mergeAxes, normalizeVariantAxes, valueCode, variantCombinations, variantKey, variantLabel, variantProductName, variantReference, totalsByValue, guessAxisValue, commonNamePrefix, variantPerformance } from "./variants";

const axes = [{ id: "t", name: "Taille", values: ["S", "M"] }, { id: "c", name: "Couleur", values: ["Noir", "Bleu marine"] }];

describe("variantes", () => {
  it("nettoie les axes et refuse les saisies invalides", () => {
    expect(normalizeVariantAxes([{ id: "t", name: " Taille ", values: ["S", " s", "M", ""] }])).toEqual([{ id: "t", name: "Taille", values: ["S", "M"] }]);
    expect(() => normalizeVariantAxes([])).toThrow("au moins un axe");
    expect(() => normalizeVariantAxes([{ name: "Taille", values: [] }])).toThrow("au moins une valeur");
    expect(() => normalizeVariantAxes([{ name: "Taille", values: ["S"] }, { name: "taille", values: ["M"] }])).toThrow("en double");
    expect(() => normalizeVariantAxes([1, 2, 3, 4].map(index => ({ name: `A${index}`, values: ["x"] })))).toThrow("3 axes");
  });
  it("génère toutes les combinaisons dans l'ordre", () => {
    expect(variantCombinations(axes).map(values => variantLabel(axes, values))).toEqual(["S / Noir", "S / Bleu marine", "M / Noir", "M / Bleu marine"]);
    expect(variantCombinations([])).toEqual([]);
  });
  it("nomme et référence les variantes", () => {
    expect(variantProductName("T-shirt col V", axes, { t: "M", c: "Noir" })).toBe("T-shirt col V — M / Noir");
    expect(valueCode("Bleu marine")).toBe("BLEUMA");
    expect(valueCode("128 Go")).toBe("128GO");
    expect(valueCode("Été")).toBe("ETE");
    expect(variantReference("tsh v", axes, { t: "M", c: "Bleu marine" })).toBe("TSH-V-M-BLEUMA");
  });
  it("compare les combinaisons sans tenir compte de la casse", () => {
    expect(variantKey(axes, { t: "m", c: "NOIR" })).toBe(variantKey(axes, { t: "M", c: "Noir" }));
    expect(isCompleteVariant(axes, { t: "M", c: "Noir" })).toBe(true);
    expect(isCompleteVariant(axes, { t: "M" })).toBe(false);
    expect(isCompleteVariant(axes, { t: "XL", c: "Noir" })).toBe(false);
  });
  it("ajoute des valeurs mais protège celles déjà utilisées", () => {
    const used = [{ t: "S", c: "Noir" }];
    expect(mergeAxes(axes, [{ ...axes[0]!, values: ["S", "M", "L"] }, axes[1]!], used)[0]!.values).toEqual(["S", "M", "L"]);
    expect(mergeAxes(axes, [{ ...axes[0]!, values: ["S"] }, axes[1]!], used)[0]!.values).toEqual(["S"]);
    expect(() => mergeAxes(axes, [{ ...axes[0]!, values: ["M"] }, axes[1]!], used)).toThrow("« S » est utilisée");
    expect(() => mergeAxes(axes, [axes[0]!], used)).toThrow("ne peuvent pas être ajoutés");
  });
});

describe("totalsByValue", () => {
  it("additionne les valeurs identiques entre modèles, sans tenir compte de la casse", () => {
    const tee = [{ id: "t", name: "Taille", values: ["S", "M", "XL"] }, { id: "c", name: "Couleur", values: ["Rouge"] }];
    const polo = [{ id: "a", name: "taille", values: ["M", "xl"] }];
    const row = (modelId: number, axes: typeof tee, values: Record<string, string>, quantity: number, sold = 0) => ({ modelId, axes, values, quantity, minimumQuantity: 2, costCents: 100, retailCents: 300, sold, revenueCents: sold * 300 });
    const result = totalsByValue([row(1, tee, { t: "XL", c: "Rouge" }, 5, 2), row(1, tee, { t: "S", c: "Rouge" }, 0), row(2, polo, { a: "xl" }, 3, 1), row(2, polo, { a: "M" }, 1)]);
    const size = result.find(axis => axis.name === "Taille")!;
    expect(size.models).toBe(2);
    expect(size.values.map(value => [value.value, value.quantity])).toEqual([["S", 0], ["M", 1], ["XL", 8]]);
    const xl = size.values.find(value => value.value === "XL")!;
    expect(xl).toMatchObject({ variants: 2, sold: 3, stockCostCents: 800, outOfStock: 0 });
    expect(size.values[0]).toMatchObject({ outOfStock: 1 });
    expect(size.values[1]).toMatchObject({ low: 1 });
    expect(result.find(axis => axis.name === "Couleur")!.values).toEqual([expect.objectContaining({ value: "Rouge", quantity: 5, variants: 2 })]);
  });
});

describe("regroupement de produits existants", () => {
  const size = { id: "t", name: "Taille", values: ["S", "M", "L", "XL"] };
  const color = { id: "c", name: "Couleur", values: ["Noir", "Bleu marine"] };
  it("devine la valeur mot à mot, la plus longue d'abord", () => {
    expect(guessAxisValue(size, "T-shirt noir XL")).toBe("XL");
    expect(guessAxisValue(size, "T-shirt Marine")).toBeNull();
    expect(guessAxisValue(color, "Polo bleu marine M")).toBe("Bleu marine");
    expect(guessAxisValue(size, "Polo", "POLO-NOIR-M")).toBe("M");
  });
  it("propose le début commun des noms comme nom du modèle", () => {
    expect(commonNamePrefix(["T-shirt col V noir M", "T-shirt col V blanc L"])).toBe("T-shirt col V");
    expect(commonNamePrefix(["Riz", "Sucre"])).toBe("");
  });
});

describe("ventes par variante", () => {
  it("repère meilleure vente, rupture proche, rupture, stock dormant et quantité à commander", () => {
    const [best, low, out, dormant] = variantPerformance([
      { id: 1, sold: 60, stock: 40 }, { id: 2, sold: 30, stock: 5 }, { id: 3, sold: 10, stock: 0 }, { id: 4, sold: 0, stock: 12 },
    ], 30, 30);
    expect(best).toMatchObject({ status: "best", daysOfStock: 20, suggested: 20 });
    expect(low).toMatchObject({ status: "low", daysOfStock: 5, suggested: 25 });
    expect(out).toMatchObject({ status: "out", suggested: 10 });
    expect(dormant).toMatchObject({ status: "dormant", daysOfStock: null, suggested: 0 });
  });
});
