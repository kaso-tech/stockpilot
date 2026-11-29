import { describe, expect, it } from "vitest";
import { accountForMethod, buildTreasuryForecast } from "./treasuryRules";

describe("trésorerie", () => {
  it("rattache chaque moyen de paiement à un compte ; le crédit client n’est pas encaissé", () => {
    expect(accountForMethod("cash")).toBe("cash");
    expect(accountForMethod("mobile_money")).toBe("mobile");
    expect(accountForMethod("bank_transfer")).toBe("bank");
    expect(accountForMethod("card")).toBe("bank");
    expect(accountForMethod("credit")).toBeNull();
  });
  it("cumule par semaine, compte les retards dès la première semaine et repère le passage sous zéro", () => {
    const today = new Date(Date.UTC(2026, 10, 30, 10));
    const forecast = buildTreasuryForecast(100_000, today, 1, [
      { date: new Date(Date.UTC(2026, 10, 20)), amountCents: -30_000, label: "Loyer en retard", kind: "charge" },
      { date: new Date(Date.UTC(2026, 11, 2)), amountCents: 20_000, label: "Facture client", kind: "receivable" },
      { date: new Date(Date.UTC(2026, 11, 10)), amountCents: -150_000, label: "Fournisseur", kind: "supplier" },
      { date: new Date(Date.UTC(2027, 1, 1)), amountCents: -999_999, label: "Hors période", kind: "charge" },
    ]);
    expect(forecast.buckets[0]).toMatchObject({ start: "2026-11-30", inflowCents: 20_000, outflowCents: 30_000, balanceCents: 90_000 });
    expect(forecast.buckets[1]).toMatchObject({ outflowCents: 150_000, balanceCents: -60_000 });
    expect(forecast.endBalanceCents).toBe(-60_000);
    expect(forecast.alertDate).toBe("2026-12-10");
    expect(forecast.minBalanceCents).toBe(-60_000);
  });
  it("au-delà de 3 mois, regroupe par mois", () => {
    const forecast = buildTreasuryForecast(0, new Date(Date.UTC(2026, 10, 15)), 6, []);
    expect(forecast.buckets.length).toBe(7);
    expect(forecast.buckets[1].start).toBe("2026-12-01");
  });
});
