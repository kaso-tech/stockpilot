import { describe, expect, it } from "vitest";
import { migrateLegacyStorage } from "./legacyBrandStorage";

function memory(initial: Record<string, string>): Storage {
  const map = new Map(Object.entries(initial));
  return { get length() { return map.size; }, key: (i: number) => Array.from(map.keys())[i] ?? null, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); }, clear: () => map.clear() } as Storage;
}

describe("reprise des données locales après le changement de nom", () => {
  it("renomme les clés de l'ancien préfixe sans écraser les nouvelles", () => {
    const storage = memory({ "stockpilot-company-code": "ACME", "stockpilot_currency": "XOF", "kasocaisse-phone-country": "BF", "stockpilot-phone-country": "CI", theme: "light" });
    expect(migrateLegacyStorage(storage)).toBe(3);
    expect(storage.getItem("kasocaisse-company-code")).toBe("ACME");
    expect(storage.getItem("kasocaisse_currency")).toBe("XOF");
    expect(storage.getItem("kasocaisse-phone-country")).toBe("BF");
    expect(storage.getItem("stockpilot-company-code")).toBeNull();
    expect(storage.getItem("theme")).toBe("light");
  });
});
