import { describe, expect, it } from "vitest";
import { isCountedSale, sameDayLastWeek } from "./sellerSpace";

describe("sameDayLastWeek", () => {
  it("recule de sept jours, y compris en changeant de mois ou d’année", () => {
    expect(sameDayLastWeek("2026-11-30")).toBe("2026-11-23");
    expect(sameDayLastWeek("2026-03-03")).toBe("2026-02-24");
    expect(sameDayLastWeek("2027-01-02")).toBe("2026-12-26");
  });
});
describe("isCountedSale", () => {
  it("compte les tickets et factures encaissés, pas les devis, brouillons ni annulations", () => {
    expect(isCountedSale({ channel: "pos", status: "paid" })).toBe(true);
    expect(isCountedSale({ channel: "invoice", status: "partial" })).toBe(true);
    expect(isCountedSale({ channel: "quote", status: "paid" })).toBe(false);
    expect(isCountedSale({ channel: "pos", status: "draft" })).toBe(false);
    expect(isCountedSale({ channel: "pos", status: "void" })).toBe(false);
  });
});
