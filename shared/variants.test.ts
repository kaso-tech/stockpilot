import { describe, expect, it } from "vitest";
import { isCompleteVariant, mergeAxes, normalizeVariantAxes, valueCode, variantCombinations, variantKey, variantLabel, variantProductName, variantReference } from "./variants";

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
