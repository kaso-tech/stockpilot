import { describe, expect, it } from "vitest";
import { canSeeWholesale, hasWholesalePrice, tiersLabel, wholesalePriceListText, wholesaleTiers } from "./wholesalePricing";

const format = (cents: number) => `${(cents / 100).toLocaleString("fr-FR").replace(/ | /g, " ")} FCFA`;

describe("canSeeWholesale", () => {
  it("toujours visible pour l’administration, les gérants et les agents", () => {
    for (const role of ["admin", "manager", "agent", "accountant"]) expect(canSeeWholesale({ role, showToSellers: false })).toBe(true);
    expect(canSeeWholesale({ role: "seller", isDepotManager: true, showToSellers: false })).toBe(true);
  });
  it("vendeurs et caissiers selon le réglage (visible par défaut)", () => {
    expect(canSeeWholesale({ role: "seller" })).toBe(true);
    expect(canSeeWholesale({ role: "cashier", showToSellers: false })).toBe(false);
    expect(canSeeWholesale({ role: null })).toBe(false);
  });
});
describe("paliers de gros", () => {
  it("trie et ignore les paliers inutiles", () => {
    const tiers = wholesaleTiers({ wholesalePriceTiers: [{ minQuantity: 50, unitPriceCents: 190000 }, { minQuantity: 1, unitPriceCents: 1 }, { minQuantity: 10, unitPriceCents: 200000 }] });
    expect(tiers.map(tier => tier.minQuantity)).toEqual([10, 50]);
    expect(tiersLabel(tiers, format)).toBe("dès 10 : 2 000 FCFA · dès 50 : 1 900 FCFA");
  });
  it("sait si un produit a un prix de gros", () => {
    expect(hasWholesalePrice({ wholesalePriceCents: 0, wholesalePriceTiers: [] })).toBe(false);
    expect(hasWholesalePrice({ wholesalePriceCents: 210000 })).toBe(true);
  });
});
describe("wholesalePriceListText", () => {
  it("groupe par catégorie, n’affiche jamais le stock chiffré, signale les ruptures", () => {
    const text = wholesalePriceListText({ companyName: "Station OTAM", dateLabel: "8 décembre 2026", legalLine: "RCCM X · IFU Y", format, products: [
      { name: "Riz 25 kg", reference: "RIZ", unit: "sac", category: "Épicerie", retailPriceCents: 2500000, wholesalePriceCents: 2300000, quantity: 120, wholesalePriceTiers: [{ minQuantity: 10, unitPriceCents: 2250000 }] },
      { name: "Huile 5 L", reference: "HUI", unit: "bidon", category: "Épicerie", retailPriceCents: 700000, wholesalePriceCents: 650000, quantity: 0 },
      { name: "Sans gros", reference: "SG", unit: "pièce", category: "Divers", retailPriceCents: 100, wholesalePriceCents: 0, quantity: 5 },
    ] });
    expect(text).toContain("*Tarifs grossistes — Station OTAM*");
    expect(text).toContain("• Riz 25 kg (RIZ) — 23 000 FCFA / sac · dès 10 : 22 500 FCFA");
    expect(text).toContain("• Huile 5 L (HUI) — 6 500 FCFA / bidon · _en rupture_");
    expect(text).not.toContain("Sans gros");
    expect(text).not.toContain("120");
    expect(text.trim().endsWith("RCCM X · IFU Y")).toBe(true);
  });
});
