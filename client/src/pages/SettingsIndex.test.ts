import { describe, expect, it } from "vitest";
import { filterSettingsSections, visibleSettingsSections } from "./SettingsIndex";

describe("filterSettingsSections", () => {
  it("retourne le sous-réglage paiement dans sa section", () => {
    const result = filterSettingsSections("mobile money");
    expect(result).toHaveLength(1);
    expect(result[0]?.label).toBe("Vente et caisse");
    expect(result[0]?.links.map(link => link.label)).toEqual(["Moyens de paiement"]);
  });

  it("retourne tous les liens quand la recherche correspond au nom de section", () => {
    const result = filterSettingsSections("sécurité et traçabilité");
    expect(result).toHaveLength(1);
    expect(result[0]?.links.map(link => link.label)).toEqual(["Utilisateurs et rôles", "Historique des paramètres"]);
  });

  it("retourne le lien Impression et imprimante", () => {
    const result = filterSettingsSections("imprimante");
    expect(result).toHaveLength(1);
    expect(result[0]?.label).toBe("Impression");
    expect(result[0]?.links.map(link => link.href)).toEqual(["/parametres/impression"]);
  });

  it("cache les réglages des modules désactivés", () => {
    const sections = visibleSettingsSections({ credit: true, reminders: false, orders: false, runs: false, promotions: false, loyalty: false, regulated: false, containers: false, production: false });
    const customers = sections.find(section => section.id === "customers");
    expect(customers?.links.map(link => link.href)).toEqual(["/parametres/credit"]);
    expect(sections.find(section => section.id === "loyalty")).toBeUndefined();
    expect(sections.find(section => section.id === "modules")?.links).toHaveLength(1);
  });

  it("trouve un module par son nom dans Modules", () => {
    expect(filterSettingsSections("fidélité").map(section => section.id)).toContain("modules");
  });

  it("ne retourne aucun résultat pour une recherche inconnue", () => {
    expect(filterSettingsSections("paramètre introuvable")).toEqual([]);
  });
});
