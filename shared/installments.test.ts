import { describe, expect, it } from "vitest";
import { buildSchedule, installmentFee, scheduleError, scheduleProgress } from "./installments";

describe("tempérament", () => {
  it("échéances égales, reste d'arrondi sur la dernière", () => {
    const items = buildSchedule({ amountCents: 10_000_000, count: 3, frequency: "monthly", firstDueDate: "2027-01-31" });
    expect(items.map(item => item.dueDate)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
    expect(items.map(item => item.amountCents)).toEqual([3_333_300, 3_333_300, 3_333_400]);
    expect(buildSchedule({ amountCents: 4_000_000, count: 2, frequency: "weekly", firstDueDate: "2027-01-05" }).map(item => item.dueDate)).toEqual(["2027-01-05", "2027-01-12"]);
  });
  it("frais en pourcentage ou fixes", () => {
    expect(installmentFee("percent", 500, 10_000_000)).toBe(500_000);
    expect(installmentFee("fixed", 200_000, 10_000_000)).toBe(200_000);
    expect(installmentFee("none", 500, 10_000_000)).toBe(0);
  });
  it("avancement : versements dans l'ordre, retard seulement sur les échéances passées", () => {
    const items = [{ dueDate: "2027-01-10", amountCents: 2_500_000 }, { dueDate: "2027-02-10", amountCents: 2_500_000 }, { dueDate: "2027-03-10", amountCents: 2_500_000 }];
    const progress = scheduleProgress(items, 3_000_000, "2027-02-15");
    expect(progress.rows.map(row => row.status)).toEqual(["paid", "late", "upcoming"]);
    expect(progress.lateCents).toBe(2_000_000);
    expect(progress.next).toEqual({ seq: 2, dueDate: "2027-02-10", amountCents: 2_000_000 });
    expect(scheduleProgress(items, 7_500_000, "2027-04-01").completed).toBe(true);
  });
  it("contrôle d'un échéancier saisi", () => {
    const items = [{ dueDate: "2027-01-10", amountCents: 100 }];
    expect(scheduleError(items, 100, "2027-01-01")).toBeNull();
    expect(scheduleError(items, 200, "2027-01-01")).toMatch(/totalisent/);
    expect(scheduleError(items, 100, "2027-02-01")).toMatch(/passé/);
  });
});

import { daysWithoutPayment, layawayRetention, parseLayawayModes } from "./installments";
describe("mise de côté", () => {
  it("options d'abandon permises, dans l'ordre, rembourser par défaut", () => {
    expect(parseLayawayModes("voucher,refund")).toEqual(["refund", "voucher"]);
    expect(parseLayawayModes("")).toEqual(["refund"]);
  });
  it("retenue sur ce qui a été versé", () => {
    expect(layawayRetention(300_000, 1000)).toBe(30_000);
    expect(layawayRetention(300_000, 20_000)).toBe(300_000);
    expect(layawayRetention(0, 1000)).toBe(0);
  });
  it("jours sans versement", () => {
    expect(daysWithoutPayment("2027-01-01T10:00:00Z", new Date("2027-01-31T09:00:00Z"))).toBe(29);
  });
});
