import { describe, expect, it } from "vitest";
import { hidesMobileNav, isActiveTab, mobileNavItems } from "./mobileNav";

const all = () => true;
const labels = (input: Parameters<typeof mobileNavItems>[0]) => { const nav = mobileNavItems(input); return { tabs: nav.tabs.map(tab => tab.label), center: nav.center?.label ?? null }; };

describe("mobileNavItems", () => {
  it("administrateur : Accueil, Factures, Produits, Paramètres + Vente rapide", () => {
    expect(labels({ role: "admin", canOpen: all })).toEqual({ tabs: ["Accueil", "Factures", "Produits", "Paramètres"], center: "Vente rapide" });
  });
  it("vendeur et gérant de dépôt", () => {
    const sellerCanOpen = (path: string) => !path.startsWith("/parametres") || path === "/parametres/apparence";
    expect(labels({ role: "seller", canOpen: sellerCanOpen })).toEqual({ tabs: ["Ma journée", "Tickets", "Clients", "Paramètres"], center: "Vente rapide" });
    expect(labels({ role: "seller", isDepotManager: true, canOpen: sellerCanOpen }).tabs).toEqual(["Mon dépôt", "Tickets", "Produits", "Paramètres"]);
    expect(mobileNavItems({ role: "seller", canOpen: sellerCanOpen }).tabs.at(-1)?.path).toBe("/parametres/apparence");
  });
  it("caissier : Mes gains seulement s’il a une fiche de rémunération", () => {
    expect(labels({ role: "cashier", canOpen: all, hasEarnings: true }).tabs).toEqual(["Caisse", "Clients", "Mes gains", "Paramètres"]);
    expect(labels({ role: "cashier", canOpen: all }).tabs).toEqual(["Caisse", "Clients", "Paramètres"]);
  });
  it("agent commercial : bouton central Devis (nouveau devis)", () => {
    expect(labels({ role: "agent", canOpen: all })).toEqual({ tabs: ["Mon espace", "Clients", "Catalogue", "Paramètres"], center: "Devis" });
  });
  it("ne propose que les pages autorisées au rôle", () => {
    const limited = (path: string) => path === "/clients" || path === "/parametres/apparence";
    expect(labels({ role: "custom", canOpen: limited })).toEqual({ tabs: ["Accueil", "Paramètres"], center: null });
  });
});
describe("isActiveTab et hidesMobileNav", () => {
  it("garde l’onglet actif sur les sous-pages", () => {
    const tab = { key: "customers", label: "Clients", path: "/clients", icon: "customers" as const };
    expect(isActiveTab(tab, "/clients/12")).toBe(true);
    expect(isActiveTab({ key: "home", label: "Accueil", path: "/", icon: "home" }, "/clients")).toBe(false);
    expect(isActiveTab({ key: "settings", label: "Paramètres", path: "/parametres", icon: "settings" }, "/parametres/identite")).toBe(true);
  });
  it("s’efface sur la vente rapide et le devis de l’agent", () => {
    expect(hidesMobileNav("/pos")).toBe(true);
    expect(hidesMobileNav("/mon-espace/devis/nouveau")).toBe(true);
    expect(hidesMobileNav("/factures")).toBe(false);
  });
});
