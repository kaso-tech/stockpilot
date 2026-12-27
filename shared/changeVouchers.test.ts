import { describe, expect, it } from "vitest";
import { changeSplit, generateVoucherCode, normalizeVoucherCode, voucherCustomer, voucherExpiry, voucherRedeemError } from "./changeVouchers";

describe("avoirs de monnaie", () => {
  it("génère et relit un code lisible", () => {
    const code = generateVoucherCode();
    expect(code).toMatch(/^AV-[2-9A-HJKMNP-Z]{8}$/);
    expect(normalizeVoucherCode(code.toLowerCase())).toBe(code);
    expect(normalizeVoucherCode(` ${code.slice(3, 7)} ${code.slice(7)} `)).toBe(code);
    expect(normalizeVoucherCode("AV-0000OOOO")).toBeNull();
    expect(normalizeVoucherCode("AV-ABC")).toBeNull();
  });

  it("applique le mode nominatif", () => {
    expect(voucherCustomer("anonymous", 7)).toBeNull();
    expect(voucherCustomer("optional", 7)).toBe(7);
    expect(voucherCustomer("optional", null)).toBeNull();
    expect(() => voucherCustomer("required", null)).toThrow(/client/);
  });

  it("contrôle l'utilisation", () => {
    const now = new Date("2026-06-01T10:00:00Z");
    const active = { status: "active" as const, balanceCents: 15000, expiresAt: null, customerId: null };
    expect(voucherRedeemError(active, 10000, null, now)).toBeNull();
    expect(voucherRedeemError(active, 20000, null, now)).toMatch(/solde/);
    expect(voucherRedeemError({ ...active, status: "cancelled" }, 100, null, now)).toMatch(/annulé/);
    expect(voucherRedeemError({ ...active, expiresAt: "2026-05-01T00:00:00Z" }, 100, null, now)).toMatch(/expiré/);
    expect(voucherRedeemError({ ...active, customerId: 3 }, 100, 4, now)).toMatch(/autre client/);
    expect(voucherRedeemError({ ...active, customerId: 3 }, 100, 3, now)).toBeNull();
    expect(voucherExpiry(30, now)?.toISOString()).toBe("2026-07-01T10:00:00.000Z");
    expect(voucherExpiry(null, now)).toBeNull();
  });

  it("partage la monnaie entre espèces et avoir", () => {
    expect(changeSplit(500000, 485000, 5000)).toEqual({ changeCents: 15000, voucherCents: 5000, cashBackCents: 10000 });
    expect(changeSplit(500000, 485000, 99999)).toEqual({ changeCents: 15000, voucherCents: 15000, cashBackCents: 0 });
  });
});
