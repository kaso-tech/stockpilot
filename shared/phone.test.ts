import { describe, expect, it } from "vitest";
import { internationalPhone } from "./phone";

describe("numéro international pour WhatsApp", () => {
  it("garde les numéros déjà internationaux", () => {
    expect(internationalPhone("+226 70 11 22 33", "BF")).toBe("22670112233");
    expect(internationalPhone("00225 07 07 07 07 07", "BF")).toBe("2250707070707");
    expect(internationalPhone("22670112233", "BF")).toBe("22670112233");
  });
  it("ajoute l'indicatif du pays aux numéros locaux", () => {
    expect(internationalPhone("70 11 22 33", "BF")).toBe("22670112233");
    expect(internationalPhone("06 12 34 56 78", "FR")).toBe("33612345678");
    expect(internationalPhone("0707070707", "CI")).toBe("2250707070707");
    expect(internationalPhone("06 612 34 56", "CG")).toBe("242066123456");
  });
  it("refuse les numéros inexploitables", () => {
    expect(internationalPhone("", "BF")).toBeNull();
    expect(internationalPhone("123", "BF")).toBeNull();
    expect(internationalPhone(null, "BF")).toBeNull();
  });
});
