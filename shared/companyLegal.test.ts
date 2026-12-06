import { describe, expect, it } from "vitest";
import { companyLegalLine, missingLegalMentions } from "./companyLegal";

describe("companyLegalLine", () => {
  it("assemble les mentions renseignées dans l’ordre RCCM, IFU, régime, division", () => {
    expect(companyLegalLine({ companyRccm: " BF-OUA-2024-B-12345 ", companyIfu: "00123456X", companyTaxRegime: "RNI", companyTaxOffice: "DME Ouaga II" })).toBe("RCCM BF-OUA-2024-B-12345 · IFU 00123456X · Régime : RNI · Division fiscale : DME Ouaga II");
  });
  it("omet les champs vides", () => {
    expect(companyLegalLine({ companyRccm: "BF-BBD-2023-A-1", companyIfu: "", companyTaxRegime: null })).toBe("RCCM BF-BBD-2023-A-1");
    expect(companyLegalLine(null)).toBe("");
  });
});
describe("missingLegalMentions", () => {
  it("signale le RCCM et l’IFU manquants", () => {
    expect(missingLegalMentions({ companyRccm: "", companyIfu: null })).toEqual(["RCCM", "IFU"]);
    expect(missingLegalMentions({ companyRccm: "X", companyIfu: "Y" })).toEqual([]);
  });
});
