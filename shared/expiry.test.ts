import { describe, expect, it } from "vitest";
import { addDaysIso, daysUntil, effectiveAlertDays, expiryLabel, expiryStatus, isExpired, restockLots } from "./expiry";
import { soldLotsLabel, withSellableStock } from "./productTypes";

describe("péremption", () => {
  it("un lot est périmé le lendemain de sa date", () => {
    expect(isExpired("2026-12-24", "2026-12-24")).toBe(false);
    expect(isExpired("2026-12-23", "2026-12-24")).toBe(true);
    expect(isExpired(null, "2026-12-24")).toBe(false);
  });
  it("classe les lots selon le délai d'alerte", () => {
    expect(expiryStatus("2026-12-01", 30, "2026-12-24")).toBe("expired");
    expect(expiryStatus("2027-01-20", 30, "2026-12-24")).toBe("soon");
    expect(expiryStatus("2027-03-01", 30, "2026-12-24")).toBe("ok");
    expect(expiryStatus(null, 30, "2026-12-24")).toBe("none");
  });
  it("le délai de la catégorie remplace celui de l'entreprise", () => {
    expect(effectiveAlertDays(30, 90)).toBe(90);
    expect(effectiveAlertDays(30, null)).toBe(30);
    expect(effectiveAlertDays(null, undefined)).toBe(30);
    expect(effectiveAlertDays(9999)).toBe(365);
  });
  it("calcule les jours et les libellés", () => {
    expect(addDaysIso("2026-12-24", 10)).toBe("2027-01-03");
    expect(daysUntil("2027-01-03", "2026-12-24")).toBe(10);
    expect(expiryLabel("2026-12-20", "2026-12-24")).toBe("Périmé depuis 4 j");
    expect(expiryLabel("2026-12-24", "2026-12-24")).toBe("Périme aujourd’hui");
  });
  it("un retour remet les unités dans les lots vendus, du dernier au premier", () => {
    const sold = [{ lotNumber: "A", expiryDate: "2027-01-01", quantity: 2 }, { lotNumber: "B", expiryDate: "2027-06-01", quantity: 3 }];
    expect(restockLots(sold, 0, 4)).toEqual([{ lotNumber: "B", expiryDate: "2027-06-01", quantity: 3 }, { lotNumber: "A", expiryDate: "2027-01-01", quantity: 1 }]);
    expect(restockLots(sold, 3, 2)).toEqual([{ lotNumber: "A", expiryDate: "2027-01-01", quantity: 2 }]);
    expect(restockLots([], 0, 2)).toEqual([]);
  });
  it("les unités périmées ne sont pas vendables", () => {
    expect(withSellableStock({ quantity: 10, expiredQuantity: 4 }).quantity).toBe(6);
    expect(withSellableStock({ quantity: 2, expiredQuantity: 5 }).quantity).toBe(0);
  });
  it("imprime les lots vendus", () => {
    expect(soldLotsLabel('[{"lotNumber":"LP-1","expiryDate":"2027-06-30","quantity":3}]')).toBe("Lot LP-1 (exp. 30/06/2027)");
    expect(soldLotsLabel('[{"lotNumber":"A","expiryDate":null,"quantity":1},{"lotNumber":"B","expiryDate":"2027-01-02","quantity":2}]')).toBe("Lot A ×1 · Lot B (exp. 02/01/2027) ×2");
    expect(soldLotsLabel(null)).toBeNull();
  });
});
