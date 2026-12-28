import { describe, expect, it } from "vitest";

const store = new Map<string, string>();
(globalThis as any).sessionStorage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) };
import { savePurchasePrefill, takePurchasePrefill, usualSupplier } from "./purchasePrefill";

describe("bon de commande prérempli", () => {
  it("transmet les lignes une seule fois et ignore les quantités nulles", () => {
    savePurchasePrefill({ warehouseId: 2, lines: [{ productId: 5, quantity: 12 }, { productId: 6, quantity: 0 }], notes: "Réassort" });
    expect(takePurchasePrefill()).toMatchObject({ warehouseId: 2, lines: [{ productId: 5, quantity: 12 }], notes: "Réassort" });
    expect(takePurchasePrefill()).toBeNull();
  });
  it("choisit le fournisseur habituel", () => {
    expect(usualSupplier([{ supplierId: 3 }, { supplierId: 4 }, { supplierId: 3 }, { supplierId: null }])).toBe(3);
    expect(usualSupplier([{ supplierId: null }])).toBeNull();
  });
});
