import { describe, expect, it } from "vitest";
import { checkMoves } from "./variantConversion";

const buckets = [
  { warehouseId: 1, warehouseName: "Principal", lotId: 10, lotNumber: "L1", expiryDate: "2027-01-01", quantity: 6 },
  { warehouseId: 1, warehouseName: "Principal", lotId: null, lotNumber: null, expiryDate: null, quantity: 4 },
  { warehouseId: 2, warehouseName: "Dépôt", lotId: null, lotNumber: null, expiryDate: null, quantity: 2.5 },
];

describe("répartition du stock entre variantes", () => {
  it("accepte une répartition dans les limites de chaque entrepôt et de chaque lot", () => {
    expect(() => checkMoves(buckets, [{ warehouseId: 1, lotId: 10, quantity: 4 }, { warehouseId: 1, lotId: 10, quantity: 2 }, { warehouseId: 1, quantity: 4 }], false)).not.toThrow();
  });
  it("refuse de répartir plus que le stock d'un lot, toutes variantes confondues", () => {
    expect(() => checkMoves(buckets, [{ warehouseId: 1, lotId: 10, quantity: 4 }, { warehouseId: 1, lotId: 10, quantity: 3 }], false)).toThrow(/lot L1 : 7 à répartir pour 6/);
  });
  it("refuse un stock qui n'existe pas et les décimales d'un produit à l'unité", () => {
    expect(() => checkMoves(buckets, [{ warehouseId: 3, quantity: 1 }], false)).toThrow(/n’existe plus/);
    expect(() => checkMoves(buckets, [{ warehouseId: 2, quantity: 1.5 }], false)).toThrow(/entières/);
    expect(() => checkMoves(buckets, [{ warehouseId: 2, quantity: 2.5 }], true)).not.toThrow();
  });
});
