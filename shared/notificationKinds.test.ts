import { describe, expect, it } from "vitest";
import { isValidCompanyRule, notificationAllowed } from "./notificationKinds";

describe("préférences de notifications", () => {
  it("coupe un type pour toute l’entreprise, pour un rôle ou pour un utilisateur", () => {
    expect(notificationAllowed("stock", "seller", [], [])).toBe(true);
    expect(notificationAllowed("stock", "seller", ["stock"], [])).toBe(false);
    expect(notificationAllowed("stock", "seller", ["stock@seller"], [])).toBe(false);
    expect(notificationAllowed("stock", "manager", ["stock@seller"], [])).toBe(true);
    expect(notificationAllowed("stock", "manager", [], ["stock"])).toBe(false);
  });
  it("refuse les règles inconnues ou un rôle qui ne reçoit pas ce type", () => {
    expect(isValidCompanyRule("stock")).toBe(true);
    expect(isValidCompanyRule("stock@storekeeper")).toBe(true);
    expect(isValidCompanyRule("backup@seller")).toBe(false);
    expect(isValidCompanyRule("inconnu")).toBe(false);
    expect(isValidCompanyRule("stock@seller@x")).toBe(false);
  });
});
