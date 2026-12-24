import { describe, expect, it } from "vitest";
import { displayLine, ean13CheckDigit, internalEan13, isValidEan13, normalizeBarcode, packagingLabel, plural, stockBreakdownLabel, validatePackagings } from "./packaging";

describe("codes-barres", () => {
  it("calcule le chiffre de contrôle EAN-13", () => {
    expect(ean13CheckDigit("400638133393")).toBe("1");
    expect(isValidEan13("4006381333931")).toBe(true);
    expect(isValidEan13("4006381333932")).toBe(false);
  });
  it("génère des codes internes valides préfixés par 2", () => {
    const code = internalEan13(42);
    expect(code).toMatch(/^200000000042\d$/);
    expect(isValidEan13(code)).toBe(true);
  });
  it("refuse un EAN-13 faux et accepte un code libre", () => {
    expect(() => normalizeBarcode("4006381333932")).toThrow(/invalide/);
    expect(normalizeBarcode(" ABC-12 ")).toBe("ABC-12");
    expect(normalizeBarcode("  ")).toBeNull();
  });
});

describe("conditionnements", () => {
  const carton = { name: "Carton", unitsPerPackage: 24 };
  it("décompose le stock en cartons et pièces", () => {
    expect(stockBreakdownLabel(293, [carton], "pièce")).toBe("12 cartons + 5 pièces");
    expect(stockBreakdownLabel(48, [carton, { name: "Pack", unitsPerPackage: 6 }], "pièce")).toBe("2 cartons");
    expect(stockBreakdownLabel(10, [carton], "pièce")).toBeNull();
    expect(stockBreakdownLabel(30, [], "pièce")).toBeNull();
  });
  it("met au pluriel", () => {
    expect(plural("carton", 2)).toBe("cartons");
    expect(plural("seau", 3)).toBe("seaux");
    expect(plural("colis", 3)).toBe("colis");
    expect(plural("pièce", 1)).toBe("pièce");
    expect(packagingLabel(carton, "bouteille")).toBe("Carton de 24 bouteilles");
  });
  it("affiche une ligne vendue en cartons", () => {
    expect(displayLine({ quantity: 48, unitPriceCents: 83333, packagingName: "Carton", unitsPerPackage: 24, packagePriceCents: 2_000_000 }, "pièce")).toEqual({ quantity: 2, quantityLabel: "2 cartons", unitPriceCents: 2_000_000, packagingNote: "Carton de 24 pièces · 48 pièces" });
    expect(displayLine({ quantity: 3, unitPriceCents: 500 }).quantityLabel).toBe("3");
  });
  it("valide la liste", () => {
    expect(() => validatePackagings([carton, { name: "carton", unitsPerPackage: 12 }])).toThrow(/deux fois/);
    expect(() => validatePackagings([{ name: "Pack", unitsPerPackage: 1 }])).toThrow(/entre 2/);
    expect(() => validatePackagings([carton, { name: "Caisse", unitsPerPackage: 24 }])).toThrow(/24 unités/);
    expect(() => validatePackagings([carton])).not.toThrow();
  });
});
