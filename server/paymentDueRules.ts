export type PaymentDueStatus = "upcoming" | "due" | "overdue" | "partially_paid" | "paid" | "cancelled";

export function normalizeReminderDays(values: unknown): number[] {
  if (!Array.isArray(values)) return [7, 3, 1];
  const normalized = values.filter((value): value is number => Number.isInteger(value) && value >= 0 && value <= 90);
  return Array.from(new Set(normalized)).sort((left, right) => right - left).slice(0, 8);
}

export function resolvePaymentDueStatus(input: { dueAt: Date; amountCents: number; paidCents: number; cancelled?: boolean }, now = new Date()): PaymentDueStatus {
  if (input.cancelled) return "cancelled";
  if (input.paidCents >= input.amountCents) return "paid";
  if (input.paidCents > 0) return "partially_paid";
  const due = new Date(input.dueAt); due.setHours(0, 0, 0, 0);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  return due < today ? "overdue" : due.getTime() === today.getTime() ? "due" : "upcoming";
}

export function monthlyDueDate(year: number, monthIndex: number, requestedDay: number): Date {
  const safeDay = Math.min(31, Math.max(1, Math.trunc(requestedDay)));
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, monthIndex, Math.min(safeDay, lastDay), 12));
}

export function initialMonthlyDueAt(dueDay: number, now = new Date()): Date {
  const current = monthlyDueDate(now.getUTCFullYear(), now.getUTCMonth(), dueDay);
  return current.getTime() >= Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) ? current : monthlyDueDate(now.getUTCFullYear(), now.getUTCMonth() + 1, dueDay);
}

export function nextMonthlyDueAt(previousDueAt: Date, dueDay = previousDueAt.getUTCDate()): Date {
  return monthlyDueDate(previousDueAt.getUTCFullYear(), previousDueAt.getUTCMonth() + 1, dueDay);
}

export function reminderKindFor(input: { dueAt: Date; status: PaymentDueStatus; reminderDays: number[] }, now = new Date()): "upcoming" | "due" | "overdue" | null {
  if (["paid", "cancelled"].includes(input.status)) return null;
  if (input.status === "overdue") return "overdue";
  if (input.status === "due") return "due";
  const midnightNow = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const midnightDue = Date.UTC(input.dueAt.getUTCFullYear(), input.dueAt.getUTCMonth(), input.dueAt.getUTCDate());
  const daysUntilDue = Math.round((midnightDue - midnightNow) / 86_400_000);
  return input.reminderDays.includes(daysUntilDue) ? "upcoming" : null;
}

export type PaymentDueRecurrence = "once" | "monthly" | "daily" | "weekly";

/** Jour de la semaine au format 1 = lundi … 7 = dimanche. */
export function isoWeekday(date: Date): number { const day = date.getUTCDay(); return day === 0 ? 7 : day; }

/**
 * Sens de `dueDay` selon la fréquence :
 * - mensuelle : jour du mois (1 à 31) ;
 * - hebdomadaire : jour de la semaine (1 = lundi … 7 = dimanche) ;
 * - journalière : jours de la semaine retenus (voir `dailyWeekdays`).
 */
export { DAILY_MASK_OFFSET, dailyDueDayFromWeekdays, dailyWeekdays } from "@shared/dailyWeekdays";
import { dailyWeekdays } from "@shared/dailyWeekdays";
function skipToAllowedDay(date: Date, dueDay?: number | null) {
  const allowed = dailyWeekdays(dueDay);
  for (let guard = 0; guard < 7 && !allowed.includes(isoWeekday(date)); guard += 1) date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

export function nextDueAt(recurrence: PaymentDueRecurrence, previousDueAt: Date, dueDay?: number | null): Date {
  if (recurrence === "monthly") return nextMonthlyDueAt(previousDueAt, dueDay ?? previousDueAt.getUTCDate());
  const next = new Date(previousDueAt);
  if (recurrence === "weekly") { next.setUTCDate(next.getUTCDate() + 7); return next; }
  next.setUTCDate(next.getUTCDate() + 1);
  return recurrence === "daily" ? skipToAllowedDay(next, dueDay) : next;
}

/** Première échéance à partir d'aujourd'hui (ou de la date de début) pour les fréquences journalière et hebdomadaire. */
export function initialRecurringDueAt(recurrence: "daily" | "weekly", dueDay: number, from: Date): Date {
  const start = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), 12));
  if (recurrence === "weekly") { const delta = (Math.min(7, Math.max(1, dueDay)) - isoWeekday(start) + 7) % 7; start.setUTCDate(start.getUTCDate() + delta); return start; }
  return skipToAllowedDay(start, dueDay);
}

/** Combien d'échéances préparer à l'avance : assez pour planifier sans encombrer la liste. */
export function materializationHorizonDays(recurrence: PaymentDueRecurrence): number {
  return recurrence === "daily" ? 14 : recurrence === "weekly" ? 56 : 120;
}

/** Rappels par défaut : le jour même pour un paiement quotidien, la veille pour un hebdomadaire. */
export function defaultReminderDays(recurrence: PaymentDueRecurrence): number[] {
  return recurrence === "daily" ? [0] : recurrence === "weekly" ? [1, 0] : [7, 3, 1];
}

/**
 * Dates d’échéance d’un échéancier actif entre `from` (inclus) et `until` (exclu), calculées sans les enregistrer :
 * utilisées pour compléter le calendrier et la prévision au-delà des échéances déjà préparées.
 */
export function projectScheduleDueDates(schedule: { startsAt: Date; endsAt: Date | null; recurrence: PaymentDueRecurrence; dueDay: number | null }, from: Date, until: Date, maxCount = 400): Date[] {
  const dates: Date[] = [];
  let dueAt = new Date(schedule.startsAt);
  for (let guard = 0; guard < 5000 && dueAt < until && (!schedule.endsAt || dueAt <= schedule.endsAt); guard += 1) {
    if (dueAt >= from) { dates.push(new Date(dueAt)); if (dates.length >= maxCount) break; }
    if (schedule.recurrence === "once") break;
    dueAt = nextDueAt(schedule.recurrence, dueAt, schedule.dueDay);
  }
  return dates;
}
