import { describe, expect, it } from "vitest";
import { matchAuthorizations, missingAuthorizationMessage, missingCustomerAuthorizationTypes, MISSING_AUTHORIZATION_PREFIX, requiredAuthorizationTypes } from "./authorizations";

describe("autorisations des produits réglementés", () => {
  it("regroupe les types exigés sans tenir compte de la casse ni des accents", () => {
    expect(requiredAuthorizationTypes([{ authorizationType: "Ordonnance médicale" }, { authorizationType: "ordonnance  medicale" }, { authorizationType: null }, { authorizationType: "Licence" }])).toEqual(["Ordonnance médicale", "Licence"]);
  });

  it("n'accepte qu'une autorisation encore valide à la date du jour", () => {
    const records = [{ id: 1, type: "Licence", number: "A", validUntil: "2026-12-01" }, { id: 2, type: "licence", number: "B", validUntil: null }];
    expect(matchAuthorizations(["Licence"], records, "2026-12-25").covered.get("Licence")?.number).toBe("B");
    const expiredOnly = matchAuthorizations(["Licence"], [records[0]!], "2026-12-25");
    expect(expiredOnly.missing).toEqual(["Licence"]);
    expect(matchAuthorizations(["Licence"], [{ type: "Licence", number: "C", validUntil: "2026-12-25" }], "2026-12-25").missing).toEqual([]);
  });

  it("le dialogue de caisse retrouve les types manquants dans le message du serveur", () => {
    expect(missingCustomerAuthorizationTypes(missingAuthorizationMessage(["Ordonnance médicale", "Licence"], "customer"))).toEqual(["Ordonnance médicale", "Licence"]);
    expect(missingCustomerAuthorizationTypes(missingAuthorizationMessage(["Licence"], "company"))).toBeNull();
    expect(missingCustomerAuthorizationTypes(`${MISSING_AUTHORIZATION_PREFIX} Licence. Sélectionnez d’abord le client : ces produits ne se vendent qu’à un client identifié.`)).toBeNull();
  });
});
