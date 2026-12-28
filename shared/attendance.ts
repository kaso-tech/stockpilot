/**
 * Pointage des agents : arrivées, pauses et départs, comparés aux horaires prévus.
 * Calculs purs partagés entre le serveur (rapport, paie) et l'interface (écran du jour).
 */
export type AttendanceKind = "in" | "out" | "break_start" | "break_end";
export type AttendanceMethod = "kiosk" | "self" | "supervisor" | "correction";
export type MemberType = "user" | "agent";

export const ATTENDANCE_KIND_LABELS: Record<AttendanceKind, string> = { in: "Arrivée", out: "Départ", break_start: "Début de pause", break_end: "Fin de pause" };
export const ATTENDANCE_METHOD_LABELS: Record<AttendanceMethod, string> = { kiosk: "Borne (code PIN)", self: "Son propre compte", supervisor: "Pointé par un responsable", correction: "Correction" };
export const WEEKDAY_LABELS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"] as const;

/** Créneau de travail prévu : jours (1 = lundi … 7 = dimanche), heure de début et de fin (« 22:00 » → « 02:00 » passe minuit). */
export type ShiftSlot = { days: number[]; start: string; end: string };
export type Schedule = ShiftSlot[];

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const minutesOf = (time: string) => { const match = TIME.exec(time); return match ? Number(match[1]) * 60 + Number(match[2]) : null; };
export const timeLabel = (minutes: number) => `${String(Math.floor(((minutes % 1440) + 1440) % 1440 / 60)).padStart(2, "0")}:${String((((minutes % 1440) + 1440) % 1440) % 60).padStart(2, "0")}`;

export function parseSchedule(json: string | null | undefined): Schedule {
  if (!json) return [];
  try {
    const value = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    return value.flatMap(slot => {
      const days = Array.isArray(slot?.days) ? Array.from(new Set(slot.days.map(Number).filter((day: number) => Number.isInteger(day) && day >= 1 && day <= 7))).sort() as number[] : [];
      return days.length && minutesOf(String(slot?.start)) !== null && minutesOf(String(slot?.end)) !== null && slot.start !== slot.end ? [{ days, start: String(slot.start), end: String(slot.end) }] : [];
    }).slice(0, 14);
  } catch { return []; }
}

export function scheduleLabel(schedule: Schedule) {
  if (!schedule.length) return "Sans horaire";
  return schedule.map(slot => `${daysLabel(slot.days)} ${slot.start}–${slot.end}`).join(" · ");
}
function daysLabel(days: number[]) {
  if (days.length === 7) return "Tous les jours";
  const consecutive = days.every((day, index) => index === 0 || day === days[index - 1]! + 1);
  if (consecutive && days.length > 2) return `${WEEKDAY_LABELS[days[0]! - 1]}–${WEEKDAY_LABELS[days[days.length - 1]! - 1]}`;
  return days.map(day => WEEKDAY_LABELS[day - 1]).join(", ");
}

/** Date et heure locales (fuseau de l'entreprise). */
const formatters = new Map<string, Intl.DateTimeFormat>();
export function localParts(date: Date, timezone: string) {
  let format = formatters.get(timezone);
  if (!format) {
    try { format = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" }); }
    catch { format = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" }); }
    formatters.set(timezone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(date).map(part => [part.type, part.value]));
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday!) + 1;
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute), weekday };
}
export function weekdayOfDay(day: string) { const value = new Date(`${day}T12:00:00Z`).getUTCDay(); return value === 0 ? 7 : value; }
export function daysBetween(from: string, to: string) {
  const days: string[] = [];
  for (let time = Date.parse(`${from}T12:00:00Z`); time <= Date.parse(`${to}T12:00:00Z`) && days.length < 400; time += 86_400_000) days.push(new Date(time).toISOString().slice(0, 10));
  return days;
}

/** Créneaux prévus un jour donné (minutes depuis minuit ; fin > 1440 si le créneau passe minuit). */
export function plannedSlots(schedule: Schedule, day: string) {
  const weekday = weekdayOfDay(day);
  return schedule.filter(slot => slot.days.includes(weekday)).map(slot => { const start = minutesOf(slot.start)!; let end = minutesOf(slot.end)!; if (end <= start) end += 1440; return { start, end }; }).sort((a, b) => a.start - b.start);
}

/** Dernier état d'un agent d'après ses pointages : absent, présent ou en pause. */
export type PresenceState = "out" | "in" | "break";
export function presenceState(entries: ReadonlyArray<{ kind: AttendanceKind }>): PresenceState {
  let state: PresenceState = "out";
  for (const entry of entries) state = entry.kind === "in" ? "in" : entry.kind === "out" ? "out" : entry.kind === "break_start" ? (state === "out" ? "out" : "break") : state === "break" ? "in" : state;
  return state;
}
/** Pointages possibles depuis cet état. */
export function allowedKinds(state: PresenceState): AttendanceKind[] {
  return state === "out" ? ["in"] : state === "in" ? ["break_start", "out"] : ["break_end", "out"];
}
export function kindError(state: PresenceState, kind: AttendanceKind) {
  if (allowedKinds(state).includes(kind)) return null;
  if (kind === "in") return "Arrivée déjà pointée : pointez d’abord le départ.";
  if (kind === "out" || kind === "break_start") return "Aucune arrivée pointée.";
  return state === "in" ? "Aucune pause en cours." : "Aucune arrivée pointée.";
}

export type Punch = { kind: AttendanceKind; at: Date };
export type DayStatus = "present" | "late" | "absent" | "off" | "open" | "incomplete";
export type AttendanceDay = {
  day: string; planned: boolean; plannedMinutes: number; firstIn: Date | null; lastOut: Date | null;
  workedMinutes: number; breakMinutes: number; lateMinutes: number; overtimeMinutes: number; missingOut: boolean; status: DayStatus;
};

/**
 * Journées d'un agent sur une période : chaque période de travail (arrivée → départ) compte pour le jour de l'arrivée,
 * même si elle passe minuit. Un départ oublié depuis plus de `autoCloseHours` heures est signalé et compté jusqu'à
 * la fin prévue du créneau (ou pas du tout sans horaire). `trackedFrom` : jour d'inscription (aucune absence avant).
 */
export function attendanceDays(input: { punches: Punch[]; schedule: Schedule; from: string; to: string; timezone: string; lateToleranceMinutes: number; autoCloseHours: number; now?: Date; trackedFrom?: string | null }): AttendanceDay[] {
  const now = input.now ?? new Date();
  const punches = [...input.punches].sort((a, b) => a.at.getTime() - b.at.getTime());
  type Session = { day: string; inAt: Date; outAt: Date | null; breakMinutes: number; missingOut: boolean };
  const sessions: Session[] = [];
  let current: Session | null = null; let breakStart: Date | null = null;
  for (const punch of punches) {
    if (punch.kind === "in") {
      if (current) sessions.push({ ...current, missingOut: true });
      current = { day: localParts(punch.at, input.timezone).day, inAt: punch.at, outAt: null, breakMinutes: 0, missingOut: false }; breakStart = null;
    } else if (!current) continue;
    else if (punch.kind === "break_start") breakStart = breakStart ?? punch.at;
    else if (punch.kind === "break_end") { if (breakStart) { current.breakMinutes += Math.max(0, Math.round((punch.at.getTime() - breakStart.getTime()) / 60000)); breakStart = null; } }
    else { if (breakStart) { current.breakMinutes += Math.max(0, Math.round((punch.at.getTime() - breakStart.getTime()) / 60000)); breakStart = null; } current.outAt = punch.at; sessions.push(current); current = null; }
  }
  if (current) sessions.push({ ...current, missingOut: now.getTime() - current.inAt.getTime() > input.autoCloseHours * 3_600_000 });

  return daysBetween(input.from, input.to).map(day => {
    // Avant l'inscription au pointage : aucun jour prévu (pas d'absence comptée).
    const slots = input.trackedFrom && day < input.trackedFrom ? [] : plannedSlots(input.schedule, day);
    const plannedMinutes = slots.reduce((sum, slot) => sum + slot.end - slot.start, 0);
    const own = sessions.filter(session => session.day === day);
    let workedMinutes = 0; let breakMinutes = 0; let missingOut = false; let open = false;
    for (const session of own) {
      breakMinutes += session.breakMinutes;
      if (session.outAt) workedMinutes += Math.max(0, Math.round((session.outAt.getTime() - session.inAt.getTime()) / 60000) - session.breakMinutes);
      else if (session.missingOut) {
        missingOut = true;
        const start = localParts(session.inAt, input.timezone).minutes;
        const slot = slots.find(item => start < item.end);
        if (slot) workedMinutes += Math.max(0, slot.end - Math.max(start, slot.start) - session.breakMinutes);
      } else { open = true; workedMinutes += Math.max(0, Math.round((now.getTime() - session.inAt.getTime()) / 60000) - session.breakMinutes); }
    }
    const firstIn = own[0]?.inAt ?? null;
    const lastOut = own.length ? own[own.length - 1]!.outAt : null;
    const firstLocal = firstIn ? localParts(firstIn, input.timezone).minutes : null;
    const lateMinutes = firstLocal !== null && slots.length ? Math.max(0, firstLocal - slots[0]!.start) : 0;
    const late = lateMinutes > Math.max(0, input.lateToleranceMinutes);
    const today = localParts(now, input.timezone).day;
    const status: DayStatus = own.length ? (open ? "open" : missingOut ? "incomplete" : late ? "late" : "present")
      : slots.length ? (day < today || (day === today && localParts(now, input.timezone).minutes > slots[0]!.start + Math.max(0, input.lateToleranceMinutes)) ? "absent" : "off") : "off";
    return { day, planned: slots.length > 0, plannedMinutes, firstIn, lastOut, workedMinutes, breakMinutes, lateMinutes: late ? lateMinutes : 0, overtimeMinutes: slots.length ? Math.max(0, workedMinutes - plannedMinutes) : 0, missingOut, status };
  });
}

export type AttendanceSummary = { presentDays: number; lateDays: number; absentDays: number; plannedDays: number; incompleteDays: number; workedMinutes: number; lateMinutes: number; overtimeMinutes: number };
export function summarizeDays(days: AttendanceDay[]): AttendanceSummary {
  return days.reduce<AttendanceSummary>((sum, day) => ({
    presentDays: sum.presentDays + (["present", "late", "open", "incomplete"].includes(day.status) ? 1 : 0),
    lateDays: sum.lateDays + (day.status === "late" || (day.lateMinutes > 0 && day.status !== "absent") ? 1 : 0),
    absentDays: sum.absentDays + (day.status === "absent" ? 1 : 0),
    plannedDays: sum.plannedDays + (day.planned ? 1 : 0),
    incompleteDays: sum.incompleteDays + (day.missingOut ? 1 : 0),
    workedMinutes: sum.workedMinutes + day.workedMinutes,
    lateMinutes: sum.lateMinutes + day.lateMinutes,
    overtimeMinutes: sum.overtimeMinutes + day.overtimeMinutes,
  }), { presentDays: 0, lateDays: 0, absentDays: 0, plannedDays: 0, incompleteDays: 0, workedMinutes: 0, lateMinutes: 0, overtimeMinutes: 0 });
}
export const hoursLabel = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;

/** Distance en mètres entre deux positions GPS. */
export function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = (value: number) => value * Math.PI / 180;
  const dLat = rad(b.latitude - a.latitude); const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h))));
}

export const PIN_PATTERN = /^\d{4,6}$/;

/**
 * Arrivée manquante : un créneau prévu aujourd'hui a commencé depuis plus de `delayMinutes`, n'est pas terminé,
 * et le membre n'a pointé aucune arrivée depuis (2 h avant le début du créneau). Retourne le créneau concerné.
 * `trackedSince` : date d'inscription au pointage (pas d'alerte pour un créneau commencé avant).
 */
export function missingArrival(input: { schedule: Schedule; now: Date; timezone: string; delayMinutes: number; punches: ReadonlyArray<Punch>; trackedSince?: Date | null }) {
  const local = localParts(input.now, input.timezone);
  const state = presenceState([...input.punches].sort((a, b) => a.at.getTime() - b.at.getTime()));
  if (state !== "out") return null;
  for (const slot of plannedSlots(input.schedule, local.day)) {
    if (local.minutes < slot.start + Math.max(0, input.delayMinutes) || local.minutes >= slot.end) continue;
    const slotStart = new Date(input.now.getTime() - (local.minutes - slot.start) * 60_000);
    if (input.trackedSince && input.trackedSince.getTime() > slotStart.getTime()) continue;
    const since = slotStart.getTime() - 120 * 60_000;
    if (input.punches.some(punch => punch.kind === "in" && punch.at.getTime() >= since)) continue;
    return { start: slot.start, startLabel: timeLabel(slot.start), lateMinutes: local.minutes - slot.start };
  }
  return null;
}

/** Ligne du récapitulatif de présence (heures déjà formatées dans le fuseau de l'entreprise). */
export type RecapRow = { name: string; status: DayStatus; arrival: string | null; departure: string | null; workedMinutes: number; lateMinutes: number; planned: boolean; plannedStart: string | null };
export type RecapCounts = { expected: number; present: number; late: number; absent: number; incomplete: number; stillIn: number };

/** Membres utiles au récapitulatif : attendus ou venus (les jours de repos sans pointage sont ignorés). */
export function recapCounts(rows: ReadonlyArray<RecapRow>): RecapCounts {
  const shown = rows.filter(row => row.planned || row.arrival);
  return {
    expected: shown.filter(row => row.planned).length,
    present: shown.filter(row => row.arrival).length,
    late: shown.filter(row => row.lateMinutes > 0).length,
    absent: shown.filter(row => row.status === "absent").length,
    incomplete: shown.filter(row => row.status === "incomplete").length,
    stillIn: shown.filter(row => row.status === "open").length,
  };
}
export function recapSummary(counts: RecapCounts) {
  const parts = [`${counts.present} présent(s)${counts.expected ? ` sur ${counts.expected} attendu(s)` : ""}`];
  if (counts.late) parts.push(`${counts.late} retard(s)`);
  if (counts.absent) parts.push(`${counts.absent} absent(s)`);
  if (counts.incomplete) parts.push(`${counts.incomplete} départ(s) oublié(s)`);
  if (counts.stillIn) parts.push(`${counts.stillIn} encore sur place`);
  return parts.join(" · ");
}
const minutesLabel = (minutes: number) => minutes < 60 ? `${minutes} min` : hoursLabel(minutes);

/** Texte prêt à partager (WhatsApp, SMS, e-mail). */
export function recapText(input: { title: string; dayLabel: string; rows: ReadonlyArray<RecapRow> }) {
  const rows = input.rows.filter(row => row.planned || row.arrival);
  const counts = recapCounts(rows);
  const lines = [`*${input.title}* — ${input.dayLabel}`, recapSummary(counts)];
  const section = (label: string, items: string[]) => { if (items.length) lines.push("", `*${label}*`, ...items.map(item => `• ${item}`)); };
  section("Absents", rows.filter(row => row.status === "absent").map(row => `${row.name}${row.plannedStart ? ` (début prévu à ${row.plannedStart})` : ""}`));
  section("Retards", rows.filter(row => row.lateMinutes > 0).map(row => `${row.name} : arrivée à ${row.arrival} (${minutesLabel(row.lateMinutes)} de retard)`));
  section("Départ non pointé", rows.filter(row => row.status === "incomplete").map(row => `${row.name} : arrivée à ${row.arrival}`));
  section("Encore sur place", rows.filter(row => row.status === "open").map(row => `${row.name} : arrivée à ${row.arrival}`));
  section("Présents", rows.filter(row => row.arrival && row.status !== "open" && row.status !== "incomplete").map(row => `${row.name} : ${row.arrival} – ${row.departure ?? "?"} (${hoursLabel(row.workedMinutes)})`));
  if (!rows.length) lines.push("", "Aucun membre attendu ce jour.");
  return lines.join("\n");
}
