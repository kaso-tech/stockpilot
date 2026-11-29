import { describe, expect, it } from "vitest";
import { dataUrlBytes, fitWithin } from "./productImage";

describe("compression des photos de produits", () => {
  it("ramène le plus grand côté à la cible sans agrandir", () => {
    expect(fitWithin(4000, 3000, 600)).toEqual({ width: 600, height: 450 });
    expect(fitWithin(1080, 1920, 160)).toEqual({ width: 90, height: 160 });
    expect(fitWithin(120, 80, 600)).toEqual({ width: 120, height: 80 });
  });
  it("mesure la taille binaire exacte d’une data URL base64", () => {
    const bytes = Buffer.alloc(1000, 7);
    expect(dataUrlBytes(`data:image/webp;base64,${bytes.toString("base64")}`)).toBe(1000);
    expect(dataUrlBytes("not-a-data-url")).toBe(0);
  });
  it("refuse les dimensions non positives", () => {
    expect(() => fitWithin(0, 100, 600)).toThrow(/invalides/);
  });
});

import { centerSquare } from "./productImage";
describe("centerSquare", () => {
  it("garde le carré central d’une photo en portrait ou en paysage", () => {
    expect(centerSquare(1200, 1600)).toEqual({ sx: 0, sy: 200, side: 1200 });
    expect(centerSquare(1600, 900)).toEqual({ sx: 350, sy: 0, side: 900 });
    expect(centerSquare(500, 500)).toEqual({ sx: 0, sy: 0, side: 500 });
  });
});
