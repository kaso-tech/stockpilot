import { describe, expect, it } from "vitest";
import { attendanceDays, distanceMeters, kindError, parseSchedule, plannedSlots, presenceState, scheduleLabel, summarizeDays } from "./attendance";

const tz = "Africa/Ouagadougou"; // UTC+0
const at = (iso: string) => new Date(iso);

describe("pointage", () => {
  it("lit et décrit les horaires, y compris après minuit", () => {
    const schedule = parseSchedule(JSON.stringify([{ days: [1, 2, 3, 4, 5], start: "10:00", end: "15:00" }, { days: [5, 6], start: "18:00", end: "01:00" }, { days: [9], start: "x", end: "y" }]));
    expect(schedule).toHaveLength(2);
    expect(scheduleLabel(schedule)).toBe("Lun–Ven 10:00–15:00 · Ven, Sam 18:00–01:00");
    expect(plannedSlots(schedule, "2026-12-25")).toEqual([{ start: 600, end: 900 }, { start: 1080, end: 1500 }]); // vendredi
    expect(plannedSlots(schedule, "2026-12-27")).toEqual([]); // dimanche
  });

  it("suit l'état et refuse les pointages incohérents", () => {
    expect(presenceState([])).toBe("out");
    expect(presenceState([{ kind: "in" }, { kind: "break_start" }])).toBe("break");
    expect(presenceState([{ kind: "in" }, { kind: "break_start" }, { kind: "break_end" }])).toBe("in");
    expect(kindError("in", "in")).toMatch(/déjà/);
    expect(kindError("out", "out")).toMatch(/Aucune arrivée/);
    expect(kindError("break", "out")).toBeNull();
  });

  it("calcule heures, pauses, retards, absences et service de nuit", () => {
    const schedule = parseSchedule(JSON.stringify([{ days: [1, 2, 3, 4, 5, 6], start: "10:00", end: "15:00" }]));
    const days = attendanceDays({
      schedule, timezone: tz, lateToleranceMinutes: 10, autoCloseHours: 16, from: "2026-12-21", to: "2026-12-26", now: at("2026-12-27T12:00:00Z"),
      punches: [
        { kind: "in", at: at("2026-12-21T09:58:00Z") }, { kind: "break_start", at: at("2026-12-21T12:00:00Z") }, { kind: "break_end", at: at("2026-12-21T12:30:00Z") }, { kind: "out", at: at("2026-12-21T15:05:00Z") },
        { kind: "in", at: at("2026-12-22T10:25:00Z") }, { kind: "out", at: at("2026-12-22T15:00:00Z") },
        { kind: "in", at: at("2026-12-24T10:00:00Z") }, // départ oublié
        { kind: "in", at: at("2026-12-26T22:00:00Z") }, { kind: "out", at: at("2026-12-27T01:30:00Z") }, // nuit, comptée le 26
      ],
    });
    const [mon, tue, wed, thu, fri, sat] = days;
    expect(mon).toMatchObject({ status: "present", workedMinutes: 277, breakMinutes: 30, lateMinutes: 0 });
    expect(tue).toMatchObject({ status: "late", lateMinutes: 25, workedMinutes: 275 });
    expect(wed!.status).toBe("absent");
    expect(thu).toMatchObject({ status: "incomplete", missingOut: true, workedMinutes: 300 });
    expect(fri!.status).toBe("absent");
    expect(sat).toMatchObject({ status: "late", workedMinutes: 210 });
    const late = attendanceDays({ schedule, timezone: tz, lateToleranceMinutes: 10, autoCloseHours: 16, from: "2026-12-21", to: "2026-12-26", now: at("2026-12-27T12:00:00Z"), punches: [], trackedFrom: "2026-12-25" });
    expect(late.map(day => day.status)).toEqual(["off", "off", "off", "off", "absent", "absent"]);
    const summary = summarizeDays(days);
    expect(summary).toMatchObject({ presentDays: 4, absentDays: 2, plannedDays: 6, incompleteDays: 1, lateDays: 2 });
  });

  it("mesure la distance au site", () => {
    expect(distanceMeters({ latitude: 12.3714, longitude: -1.5197 }, { latitude: 12.3714, longitude: -1.5197 })).toBe(0);
    expect(distanceMeters({ latitude: 12.3714, longitude: -1.5197 }, { latitude: 12.3724, longitude: -1.5197 })).toBeGreaterThan(100);
  });
});
