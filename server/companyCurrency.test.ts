import { describe, expect, it } from "vitest";
import { runWithCurrency } from "./companyCurrency";
import { moneyLabel } from "./moneyLabel";

describe("montants des messages dans la monnaie de l'entreprise", () => {
  it("affiche le FCFA par défaut, sans décimales", () => {
    expect(moneyLabel(2_500_000)).toBe("25 000 FCFA");
  });
  it("suit la monnaie de la requête en cours", async () => {
    expect(runWithCurrency("EUR", () => moneyLabel(125_050))).toBe("1 250,50 €");
    expect(runWithCurrency("XAF", () => moneyLabel(500_000))).toBe("5 000 FCFA");
    expect(await runWithCurrency("MAD", async () => { await Promise.resolve(); return moneyLabel(10_000); })).toBe("100,00 DH");
    expect(runWithCurrency("???", () => moneyLabel(100))).toBe("1 FCFA");
  });
});
