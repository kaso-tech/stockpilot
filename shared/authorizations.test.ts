import { describe, expect, it } from "vitest";
import { MISSING_AUTHORIZATION_PREFIX, REGULATION_TEMPLATES, bestAuthorization, describeAuthorization, missingCustomerMessage, missingCustomerProfiles, requiresCompanyAuthorizationFor, suggestedValidUntil } from "./authorizations";

describe("produits réglementés", () => {
  it("un seul des documents acceptés suffit, s'il est encore valable", () => {
    const military = REGULATION_TEMPLATES.find(template => template.key === "security")!;
    const types = military.acceptedDocuments.map(item => item.type);
    const records = [
      { id: 1, type: "Carte professionnelle (forces de l’ordre ou de défense)", number: "C-12", validUntil: "2026-11-30" },
      { id: 2, type: "agrément ou autorisation de l’acheteur  (équipements de sécurité)", number: "AG-7", validUntil: "2027-05-01" },
    ];
    expect(bestAuthorization(types, records, "2026-12-25")?.number).toBe("AG-7");
    expect(bestAuthorization(types, [records[0]!], "2026-12-25")).toBeNull();
    expect(bestAuthorization(types, [{ type: "Carte professionnelle (forces de l’ordre ou de défense)", number: "C-13", validUntil: null }], "2026-12-25")?.number).toBe("C-13");
  });

  it("l'autorisation de l'entreprise peut viser la vente, l'achat ou les deux", () => {
    expect(requiresCompanyAuthorizationFor("both", "sale")).toBe(true);
    expect(requiresCompanyAuthorizationFor("purchase", "sale")).toBe(false);
    expect(requiresCompanyAuthorizationFor("sale", "sale")).toBe(true);
    expect(requiresCompanyAuthorizationFor("none", "purchase")).toBe(false);
  });

  it("propose la date de fin d'une autorisation annuelle", () => {
    expect(suggestedValidUntil("2026-03-15", 12)).toBe("2027-03-14");
    expect(suggestedValidUntil("2026-03-15", null)).toBeNull();
  });

  it("le dialogue de caisse retrouve les profils dans le message du serveur", () => {
    expect(missingCustomerProfiles(`${missingCustomerMessage(["Matériel militaire et de sécurité", "Médicaments sur ordonnance"])} (client : SAWADOGO)`)).toEqual(["Matériel militaire et de sécurité", "Médicaments sur ordonnance"]);
    expect(missingCustomerProfiles(`${MISSING_AUTHORIZATION_PREFIX} Matériel militaire. Sélectionnez d’abord le client : ces produits ne se vendent qu’à un acheteur identifié.`)).toBeNull();
  });

  it("décrit le document présenté pour le registre", () => {
    expect(describeAuthorization({ type: "Carte professionnelle FDS", number: "C-12", holderName: "SAWADOGO Ali", details: { registrationNumber: "55 120", corps: "Gendarmerie nationale" }, validUntil: "2028-01-31" }))
      .toBe("Carte professionnelle FDS n° C-12 · SAWADOGO Ali · Matricule 55 120 · Service / administration Gendarmerie nationale · valable jusqu’au 31/01/2028");
  });
});
