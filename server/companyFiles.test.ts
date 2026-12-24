import { describe, expect, it } from "vitest";
import { canReadCompanyFile, companyFileContentType } from "./_core/storageProxy";

describe("relais des fichiers d’entreprise", () => {
  const seller = { companyId: 2, role: "seller" };
  it("n’ouvre que les fichiers de l’entreprise de l’utilisateur", () => {
    expect(canReadCompanyFile("company/2/logo_ab.png", seller)).toBe(true);
    expect(canReadCompanyFile("company/3/logo_ab.png", seller)).toBe(false);
    expect(canReadCompanyFile("company/2/../3/logo.png", seller)).toBe(false);
    expect(canReadCompanyFile("company/2/logo.png", { ...seller, isCron: true })).toBe(false);
  });
  it("réserve les sauvegardes à l’administrateur", () => {
    expect(canReadCompanyFile("company/2/backups/b.json", seller)).toBe(false);
    expect(canReadCompanyFile("company/2/backups/b.json", { companyId: 2, role: "admin" })).toBe(true);
  });
  it("sert les images et PDF avec leur type, le reste en téléchargement", () => {
    expect(companyFileContentType("company/2/logo_ab.PNG")).toBe("image/png");
    expect(companyFileContentType("company/2/expenses/x.pdf")).toBe("application/pdf");
    expect(companyFileContentType("company/2/backups/b.json")).toBeNull();
  });
});
