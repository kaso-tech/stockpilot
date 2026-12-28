import { describe, expect, it } from "vitest";
import { heroPalette, normalizeHeroStyle } from "./heroStyles";

describe("heroStyles", () => {
  it("revient au style par défaut pour une valeur inconnue", () => {
    expect(normalizeHeroStyle("rose")).toBe("brand");
    expect(normalizeHeroStyle(null)).toBe("brand");
    expect(normalizeHeroStyle("graphite")).toBe("graphite");
  });
  it("texte foncé sur fond clair, blanc sur fond sombre", () => {
    expect(heroPalette("light").dark).toBe(false);
    expect(heroPalette("terracotta").fg).toBe("#ffffff");
    expect(heroPalette("brand", true).fg).toBe("#102030");
    expect(heroPalette("brand", false).fg).toBe("#ffffff");
  });
});
