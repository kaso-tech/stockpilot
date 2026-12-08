import { describe, expect, it } from "vitest";
import { pdfSafeText, withPdfSafeText } from "./pdfText";

describe("pdfSafeText", () => {
  it("remplace les espaces insécables des montants français", () => {
    const amount = `${new Intl.NumberFormat("fr-FR").format(22000)} FCFA`;
    expect(pdfSafeText(amount)).toBe("22 000 FCFA");
  });
  it("s’applique à tout texte écrit dans le document", () => {
    const written: unknown[] = [];
    const doc = withPdfSafeText({ text: (text: unknown) => { written.push(text); } });
    doc.text("1 500 FCFA", 10, 10); doc.text(["2 000", "ok"], 10, 20);
    expect(written).toEqual(["1 500 FCFA", ["2 000", "ok"]]);
  });
});
