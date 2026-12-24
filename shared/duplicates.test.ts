import { describe, expect, it } from "vitest";
import { duplicateGroups, findDuplicates, nameKey, namesSimilar, phoneKey, reusableDuplicate, taxKey } from "./duplicates";

const records = [
  { id: 1, name: "Zougrana Jonas", phone: "+226 70 11 22 33", email: "jonas@exemple.bf", taxNumber: "00012345 A" },
  { id: 2, name: "Ets Moblo Shop SARL", phone: null, email: null, taxNumber: null },
  { id: 3, name: "Awa Ouédraogo", phone: "76 00 00 01", email: null, taxNumber: null },
];

describe("normalisation", () => {
  it("compare les téléphones sur les 8 derniers chiffres", () => {
    expect(phoneKey("70 11 22 33")).toBe("70112233");
    expect(phoneKey("+226 70112233")).toBe(phoneKey("0022670112233"));
    expect(phoneKey("1234")).toBeNull();
  });
  it("ignore accents, ordre des mots et formes juridiques", () => {
    expect(nameKey("Jonas ZOUGRANA")).toBe(nameKey("Zougrana Jonas"));
    expect(nameKey("Moblo Shop")).toBe(nameKey("Ets Moblo Shop SARL"));
    expect(taxKey("00012345-a")).toBe(taxKey("00012345 A"));
    expect(namesSimilar("Awa Ouedrago", "Awa Ouédraogo")).toBe(true);
    expect(namesSimilar("Awa Sawadogo", "Awa Ouédraogo")).toBe(false);
  });
});

describe("findDuplicates", () => {
  it("bloque un même IFU ou un même e-mail", () => {
    expect(findDuplicates("customer", { name: "J. Zougrana", taxNumber: "00012345A" }, records)[0]).toMatchObject({ id: 1, level: "blocking" });
    expect(findDuplicates("customer", { name: "Autre", email: " JONAS@exemple.bf " }, records)[0]).toMatchObject({ id: 1, level: "blocking" });
  });
  it("demande confirmation pour un même téléphone", () => {
    expect(findDuplicates("customer", { name: "Marie Zougrana", phone: "0022670112233" }, records)[0]).toMatchObject({ id: 1, level: "confirm", reasons: ["phone"] });
  });
  it("avertit seulement pour un nom identique ou proche chez un client", () => {
    expect(findDuplicates("customer", { name: "Jonas Zougrana" }, records)[0]).toMatchObject({ id: 1, level: "similar", reasons: ["sameName"] });
  });
  it("bloque un même nom de fournisseur", () => {
    expect(findDuplicates("supplier", { name: "Moblo Shop" }, records)[0]).toMatchObject({ id: 2, level: "blocking" });
  });
  it("ignore la fiche modifiée elle-même", () => {
    expect(findDuplicates("customer", records[0], records, { excludeId: 1 })).toEqual([]);
  });
});

describe("import et synchronisation", () => {
  it("réutilise la fiche en cas de doublon certain ou de même téléphone", () => {
    expect(reusableDuplicate(findDuplicates("customer", { name: "X", phone: "70112233" }, records))?.id).toBe(1);
    expect(reusableDuplicate(findDuplicates("customer", { name: "X", phone: "70112233" }, records), { allowSharedPhone: true })).toBeNull();
  });
  it("à l'import, un même nom sans téléphone contradictoire désigne la même fiche", () => {
    expect(reusableDuplicate(findDuplicates("customer", { name: "Jonas Zougrana" }, records), { matchSameName: true })?.id).toBe(1);
    expect(reusableDuplicate(findDuplicates("customer", { name: "Jonas Zougrana", phone: "65 00 00 00" }, records), { matchSameName: true })).toBeNull();
  });
});

describe("duplicateGroups", () => {
  it("regroupe les fiches qui partagent une clé", () => {
    const groups = duplicateGroups("customer", [...records, { id: 4, name: "Jonas Z.", phone: "70112233", email: null, taxNumber: null }, { id: 5, name: "Awa Ouedraogo", phone: null, email: null, taxNumber: null }]);
    expect(groups.map(group => group.map(record => record.id))).toEqual([[3, 5], [1, 4]]);
  });
});
