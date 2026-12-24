import { describe, expect, it } from "vitest";
import { attributeSummary, availableProductTypes, normalizeCategoryAttributes, normalizeProductAttributes, parseEnabledProductTypes, parseSoldLots, serializeEnabledProductTypes, serializeSoldLots, SERVICE_SELLABLE_QUANTITY, stockLabel, withSellableStock, type CategoryAttribute } from "./productTypes";

const phone: CategoryAttribute[] = [
  { id: "brand", label: "Marque", type: "text", required: true, showOnInvoice: true },
  { id: "memory", label: "Mémoire", type: "list", options: ["64 Go", "128 Go"], showOnInvoice: true },
  { id: "warranty", label: "Garantie (mois)", type: "number" },
];

describe("profils de produit", () => {
  it("lit et écrit le réglage entreprise sans valeur inconnue", () => {
    expect(parseEnabledProductTypes("service, lot,inconnu")).toEqual(["lot", "service"]);
    expect(serializeEnabledProductTypes(["service", "standard", "lot"])).toBe("lot,service");
    expect(parseEnabledProductTypes(null)).toEqual([]);
  });
  it("propose le profil actuel même s'il a été désactivé", () => {
    expect(availableProductTypes([])).toEqual(["standard"]);
    expect(availableProductTypes([], "service")).toEqual(["standard", "service"]);
    expect(availableProductTypes(["lot"])).toEqual(["standard", "lot"]);
  });
  it("un service est toujours vendable et s'affiche « Service »", () => {
    const service = withSellableStock({ productType: "service", quantity: 0, minimumQuantity: 3, unit: "pièce" });
    expect(service.quantity).toBe(SERVICE_SELLABLE_QUANTITY);
    expect(service.minimumQuantity).toBe(0);
    expect(stockLabel({ productType: "service", quantity: 0, unit: "pièce" })).toBe("Service");
    expect(stockLabel({ productType: "standard", quantity: 4, unit: "pièce" })).toBe("4 pièce");
    const standard = { productType: "standard", quantity: 2 };
    expect(withSellableStock(standard)).toBe(standard);
  });
});

describe("caractéristiques", () => {
  it("nettoie la définition d'une catégorie", () => {
    expect(normalizeCategoryAttributes([{ id: "m", label: "  Mémoire ", type: "list", options: ["64 Go", " 64 Go", "", "128 Go"] }])).toEqual([{ id: "m", label: "Mémoire", type: "list", options: ["64 Go", "128 Go"], required: false, showOnInvoice: false }]);
    expect(() => normalizeCategoryAttributes([{ id: "a", label: "Marque", type: "text" }, { id: "b", label: "marque", type: "text" }])).toThrow(/en double/);
    expect(() => normalizeCategoryAttributes([{ id: "a", label: "Taille", type: "list", options: [] }])).toThrow(/au moins un choix/);
  });
  it("valide les valeurs d'un produit", () => {
    expect(normalizeProductAttributes(phone, { brand: " Tecno ", memory: "128 Go", warranty: "12", ignored: "x" })).toEqual({ brand: "Tecno", memory: "128 Go", warranty: "12" });
    expect(() => normalizeProductAttributes(phone, { memory: "64 Go" })).toThrow(/Marque.*obligatoire/);
    expect(() => normalizeProductAttributes(phone, { brand: "Tecno", memory: "1 To" })).toThrow(/valeur de la liste/);
    expect(() => normalizeProductAttributes(phone, { brand: "Tecno", warranty: "douze" })).toThrow(/nombre/);
  });
  it("résume les caractéristiques imprimées sur la facture", () => {
    const values = { brand: "Tecno", memory: "128 Go", warranty: "12" };
    expect(attributeSummary(phone, values, { invoiceOnly: true })).toBe("Marque : Tecno · Mémoire : 128 Go");
    expect(attributeSummary(phone, values)).toBe("Marque : Tecno · Mémoire : 128 Go · Garantie (mois) : 12");
    expect(attributeSummary(null, values)).toBe("");
  });
});

describe("lots vendus", () => {
  it("fige puis relit les lots d'une ligne de vente", () => {
    const stored = serializeSoldLots([{ lotNumber: "L1", expiryDate: "2027-03-31", quantity: 2 }, { lotNumber: "L2", expiryDate: null, quantity: 1 }]);
    expect(parseSoldLots(stored)).toEqual([{ lotNumber: "L1", expiryDate: "2027-03-31", quantity: 2 }, { lotNumber: "L2", expiryDate: null, quantity: 1 }]);
    expect(serializeSoldLots([])).toBeNull();
    expect(parseSoldLots("pas du json")).toEqual([]);
  });
});
