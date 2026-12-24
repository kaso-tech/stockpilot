import { describe, expect, it } from "vitest";
import { normalizeSerialNumbers, parseSerialList, parseSerialsJson, soldSerialsLabel, warrantyEndDate, warrantyStatus } from "./serials";

describe("numéros de série", () => {
  it("découpe une saisie ligne par ligne ou séparée par des virgules", () => {
    expect(parseSerialList("356938035643809\n356938035643810, 356938035643811;\n\n")).toEqual(["356938035643809", "356938035643810", "356938035643811"]);
  });
  it("refuse les doublons, sans tenir compte de la casse", () => {
    expect(() => normalizeSerialNumbers(["abc-1", " ABC-1 "])).toThrow("saisi deux fois");
    expect(() => normalizeSerialNumbers(["A", "B"], 3)).toThrow("Saisissez 3 numéro(s)");
    expect(normalizeSerialNumbers([" A ", "B"], 2)).toEqual(["A", "B"]);
  });
  it("calcule la fin de garantie, au dernier jour du mois si besoin", () => {
    expect(warrantyEndDate(new Date("2026-01-31T10:00:00Z"), 1)).toBe("2026-02-28");
    expect(warrantyEndDate(new Date("2026-03-15T10:00:00Z"), 12)).toBe("2027-03-15");
    expect(warrantyEndDate(new Date(), 0)).toBeNull();
    expect(warrantyStatus("2026-12-24", "2026-12-24")).toBe("active");
    expect(warrantyStatus("2026-12-23", "2026-12-24")).toBe("expired");
  });
  it("imprime les numéros vendus et la garantie", () => {
    expect(parseSerialsJson("pas du json")).toEqual([]);
    expect(soldSerialsLabel(JSON.stringify(["IMEI1", "IMEI2"]), "2027-12-24")).toBe("N° de série : IMEI1, IMEI2 · garantie jusqu’au 24/12/2027");
    expect(soldSerialsLabel(null)).toBeNull();
  });
});
