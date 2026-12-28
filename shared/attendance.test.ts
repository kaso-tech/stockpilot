import { describe, expect, it } from "vitest";
import { attendanceDays, distanceMeters, kindError, missingArrival, recapCounts, recapText, parseSchedule, plannedSlots, presenceState, scheduleLabel, summarizeDays } from "./attendance";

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

  it("signale une arrivée manquante après le délai, pendant le créneau", () => {
    const schedule = parseSchedule(JSON.stringify([{ days: [1], start: "08:00", end: "12:00" }, { days: [1], start: "15:00", end: "19:00" }]));
    const base = { schedule, timezone: tz, delayMinutes: 30 };
    expect(missingArrival({ ...base, now: at("2026-12-28T08:20:00Z"), punches: [] })).toBeNull(); // délai pas atteint
    expect(missingArrival({ ...base, now: at("2026-12-28T08:45:00Z"), punches: [] })).toMatchObject({ startLabel: "08:00", lateMinutes: 45 });
    expect(missingArrival({ ...base, now: at("2026-12-28T08:45:00Z"), punches: [{ kind: "in", at: at("2026-12-28T07:55:00Z") }] })).toBeNull();
    // Parti à midi, pas revenu pour le créneau de l'après-midi.
    const morning = [{ kind: "in" as const, at: at("2026-12-28T08:00:00Z") }, { kind: "out" as const, at: at("2026-12-28T12:00:00Z") }];
    expect(missingArrival({ ...base, now: at("2026-12-28T15:40:00Z"), punches: morning })).toMatchObject({ startLabel: "15:00" });
    expect(missingArrival({ ...base, now: at("2026-12-28T12:30:00Z"), punches: [] })).toBeNull(); // entre deux créneaux
    expect(missingArrival({ ...base, now: at("2026-12-28T08:45:00Z"), punches: [], trackedSince: at("2026-12-28T08:30:00Z") })).toBeNull(); // inscrit après le début
    expect(missingArrival({ ...base, now: at("2026-12-29T08:45:00Z"), punches: [] })).toBeNull(); // mardi : pas d'horaire
  });

  it("prépare le récapitulatif de présence du soir", () => {
    const rows = [
      { name: "Awa", status: "present" as const, arrival: "07:58", departure: "17:05", workedMinutes: 487, lateMinutes: 0, planned: true, plannedStart: "08:00" },
      { name: "Ibrahim", status: "late" as const, arrival: "08:40", departure: "17:00", workedMinutes: 440, lateMinutes: 40, planned: true, plannedStart: "08:00" },
      { name: "Moussa", status: "absent" as const, arrival: null, departure: null, workedMinutes: 0, lateMinutes: 0, planned: true, plannedStart: "08:00" },
      { name: "Fatou", status: "incomplete" as const, arrival: "09:00", departure: null, workedMinutes: 480, lateMinutes: 0, planned: true, plannedStart: "09:00" },
      { name: "Repos", status: "off" as const, arrival: null, departure: null, workedMinutes: 0, lateMinutes: 0, planned: false, plannedStart: null },
    ];
    expect(recapCounts(rows)).toEqual({ expected: 4, present: 3, late: 1, absent: 1, incomplete: 1, stillIn: 0 });
    const text = recapText({ title: "Présence", dayLabel: "lundi 28 décembre", rows });
    expect(text).toContain("3 présent(s) sur 4 attendu(s) · 1 retard(s) · 1 absent(s) · 1 départ(s) oublié(s)");
    expect(text).toContain("• Moussa (début prévu à 08:00)");
    expect(text).toContain("• Ibrahim : arrivée à 08:40 (40 min de retard)");
    expect(text).toContain("• Awa : 07:58 – 17:05 (8 h 07)");
    expect(text).not.toContain("Repos");
  });

  it("mesure la distance au site", () => {
    expect(distanceMeters({ latitude: 12.3714, longitude: -1.5197 }, { latitude: 12.3714, longitude: -1.5197 })).toBe(0);
    expect(distanceMeters({ latitude: 12.3714, longitude: -1.5197 }, { latitude: 12.3724, longitude: -1.5197 })).toBeGreaterThan(100);
  });
});
