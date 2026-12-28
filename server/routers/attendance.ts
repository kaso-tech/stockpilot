import { TRPCError } from "@trpc/server";
import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { agents, attendanceEntries, attendanceMembers, attendanceSupervisors, auditLogs, saleSettings, users, warehouses } from "../../drizzle/schema";
import { ATTENDANCE_KIND_LABELS, PIN_PATTERN, attendanceDays, distanceMeters, kindError, localParts, minutesOf, missingArrival, plannedSlots, recapCounts, recapSummary, timeLabel, type RecapRow, parseSchedule, presenceState, scheduleLabel, summarizeDays, type AttendanceKind, type AttendanceMethod, type Punch } from "@shared/attendance";
import { can } from "@shared/permissions";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { hashPassword, verifyPassword } from "../passwords";
import { decodeProductImage } from "../productImages";
import { storagePut } from "../storage";
import { assertModuleAllowed } from "../subscriptionPlan";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";

type Db = any;
type User = { id: number; companyId: number | null; role?: string | null; permissions?: string[] | null; name?: string | null; email?: string | null };
const bad = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });
const forbidden = (message: string) => new TRPCError({ code: "FORBIDDEN", message });
async function requireDb() { const db = await getDb(); if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." }); return db; }

export type AttendanceSettings = {
  enabled: boolean; supervisorEnabled: boolean; managersCanClock: boolean; kioskEnabled: boolean; selfEnabled: boolean;
  photoMode: "off" | "optional" | "required"; gpsMode: "off" | "record" | "required"; gpsRadiusMeters: number | null;
  lateToleranceMinutes: number; autoCloseHours: number; payrollDeduction: boolean; timezone: string; missingAlertMinutes: number | null; recapTime: string | null;
};
export async function attendanceSettings(db: Db, companyId: number | null): Promise<AttendanceSettings> {
  const row = (await db.select({
    enabled: saleSettings.attendanceEnabled, supervisorEnabled: saleSettings.attendanceSupervisorEnabled, managersCanClock: saleSettings.attendanceManagersCanClock,
    kioskEnabled: saleSettings.attendanceKioskEnabled, selfEnabled: saleSettings.attendanceSelfEnabled, photoMode: saleSettings.attendancePhotoMode, gpsMode: saleSettings.attendanceGpsMode,
    gpsRadiusMeters: saleSettings.attendanceGpsRadiusMeters, lateToleranceMinutes: saleSettings.attendanceLateToleranceMinutes, autoCloseHours: saleSettings.attendanceAutoCloseHours,
    payrollDeduction: saleSettings.attendancePayrollDeduction, timezone: saleSettings.timezone, missingAlertMinutes: saleSettings.attendanceMissingAlertMinutes, recapTime: saleSettings.attendanceRecapTime,
  }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  return {
    enabled: Boolean(row?.enabled), supervisorEnabled: row?.supervisorEnabled ?? true, managersCanClock: row?.managersCanClock ?? true, kioskEnabled: Boolean(row?.kioskEnabled), selfEnabled: Boolean(row?.selfEnabled),
    photoMode: row?.photoMode ?? "off", gpsMode: row?.gpsMode ?? "off", gpsRadiusMeters: row?.gpsRadiusMeters ?? null, lateToleranceMinutes: row?.lateToleranceMinutes ?? 10,
    autoCloseHours: row?.autoCloseHours ?? 14, payrollDeduction: Boolean(row?.payrollDeduction), timezone: row?.timezone || "Africa/Abidjan",
    missingAlertMinutes: row ? row.missingAlertMinutes ?? null : 30,
    recapTime: row ? (row.recapTime && minutesOf(row.recapTime) !== null ? row.recapTime : null) : "19:00",
  };
}

/** Sites que l'utilisateur peut pointer pour les autres : "all", une liste, ou rien. */
async function supervisorScope(db: Db, user: User, settings: AttendanceSettings): Promise<"all" | number[] | null> {
  if (!settings.supervisorEnabled && !settings.kioskEnabled) return user.role === "admin" ? "all" : null;
  if (user.role === "admin") return "all";
  if (user.role === "manager" && settings.managersCanClock) return "all";
  const rows = await db.select({ warehouseId: attendanceSupervisors.warehouseId }).from(attendanceSupervisors).where(and(companyScope(attendanceSupervisors.companyId, user.companyId), eq(attendanceSupervisors.userId, user.id)));
  if (!rows.length) return null;
  return rows.some((row: { warehouseId: number | null }) => row.warehouseId == null) ? "all" : rows.map((row: { warehouseId: number }) => row.warehouseId);
}
const inScope = (scope: "all" | number[] | null, warehouseId: number | null) => scope === "all" || (Array.isArray(scope) && (warehouseId == null || scope.includes(warehouseId)));
const canReport = (user: User, scope: "all" | number[] | null) => user.role === "admin" || can(user.role, "team.view", user.permissions) || scope !== null;

async function enabledContext(user: User) {
  const db = await requireDb();
  const settings = await attendanceSettings(db, user.companyId);
  if (!settings.enabled) throw bad("Le pointage n’est pas activé (Paramètres › Modules).");
  return { db, settings, scope: await supervisorScope(db, user, settings) };
}

async function loadMember(db: Db, companyId: number | null, id: number) {
  const member = (await db.select().from(attendanceMembers).where(and(eq(attendanceMembers.id, id), companyScope(attendanceMembers.companyId, companyId))).limit(1))[0];
  if (!member) throw new TRPCError({ code: "NOT_FOUND", message: "Membre introuvable au pointage." });
  return member as typeof attendanceMembers.$inferSelect;
}

/** Fiche de pointage du compte connecté (vendeur/caissier, ou fiche d'équipe liée au compte). */
async function selfMember(db: Db, user: User) {
  const linkedAgents = await db.select({ id: agents.id }).from(agents).where(and(companyScope(agents.companyId, user.companyId), eq(agents.userId, user.id)));
  const rows = await db.select().from(attendanceMembers).where(and(companyScope(attendanceMembers.companyId, user.companyId), eq(attendanceMembers.active, true)));
  return (rows as Array<typeof attendanceMembers.$inferSelect>).find(row => (row.memberType === "user" && row.memberId === user.id) || (row.memberType === "agent" && linkedAgents.some((agent: { id: number }) => agent.id === row.memberId))) ?? null;
}

async function activeEntries(db: Db, companyId: number | null, memberIds: number[], since: Date) {
  if (!memberIds.length) return [] as Array<typeof attendanceEntries.$inferSelect>;
  return await db.select().from(attendanceEntries).where(and(companyScope(attendanceEntries.companyId, companyId), inArray(attendanceEntries.attendanceMemberId, memberIds), gte(attendanceEntries.at, since), isNull(attendanceEntries.cancelledAt))).orderBy(asc(attendanceEntries.at), asc(attendanceEntries.id)) as Array<typeof attendanceEntries.$inferSelect>;
}
async function currentState(db: Db, companyId: number | null, memberId: number, settings: AttendanceSettings) {
  const entries = await activeEntries(db, companyId, [memberId], new Date(Date.now() - settings.autoCloseHours * 3_600_000));
  return presenceState(entries);
}

/** Membres attendus qui n'ont pas pointé leur arrivée (délai d'alerte dépassé, créneau en cours). */
export async function missingArrivals(db: Db, companyId: number | null, settings: AttendanceSettings, members: Array<typeof attendanceMembers.$inferSelect>, now = new Date()) {
  if (!settings.enabled || settings.missingAlertMinutes == null || !members.length) return [];
  const entries = await activeEntries(db, companyId, members.map(member => member.id), new Date(now.getTime() - 36 * 3_600_000));
  return members.flatMap(member => {
    const missing = missingArrival({ schedule: parseSchedule(member.scheduleJson), now, timezone: settings.timezone, delayMinutes: settings.missingAlertMinutes!, punches: entries.filter(entry => entry.attendanceMemberId === member.id), trackedSince: member.createdAt });
    return missing ? [{ member, ...missing }] : [];
  });
}

/** Notifications de la cloche : agents non pointés (responsables de leur site) et rappel à l'agent lui-même. */
export async function attendanceNotifications(db: Db, user: User) {
  const settings = await attendanceSettings(db, user.companyId);
  if (!settings.enabled || (settings.missingAlertMinutes == null && settings.recapTime == null)) return [];
  const scope = await supervisorScope(db, user, settings);
  const wide = user.role === "admin" || can(user.role, "team.view", user.permissions);
  const all = await db.select().from(attendanceMembers).where(and(companyScope(attendanceMembers.companyId, user.companyId), eq(attendanceMembers.active, true))) as Array<typeof attendanceMembers.$inferSelect>;
  const self = settings.selfEnabled ? await selfMember(db, user) : null;
  const watched = all.filter(member => member.id !== self?.id && (wide || (scope !== null && inScope(scope, member.warehouseId))));
  const missing = await missingArrivals(db, user.companyId, settings, self ? [...watched, self] : watched);
  const now = localParts(new Date(), settings.timezone);
  const day = now.day;
  const items: Array<{ key: string; title: string; detail: string; at: string; tone: "rose" | "violet"; path: string }> = [];
  // Récapitulatif du soir : celui du jour après l'heure réglée, sinon celui de la veille (jusqu'au récapitulatif suivant).
  if (settings.recapTime && canReport(user, scope) && watched.length) {
    const today = now.minutes >= minutesOf(settings.recapTime)!;
    const recapDay = today ? day : new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const recap = await buildRecap(db, user.companyId, settings, watched, recapDay);
    if (recap.counts.expected || recap.counts.present) items.push({ key: `attendance:recap:${recapDay}`, title: today ? "Présence du jour" : "Présence d’hier", detail: recapSummary(recap.counts), at: new Date().toISOString(), tone: "violet", path: `/pointage?recap=${recapDay}` });
  }
  if (settings.missingAlertMinutes == null) return items;
  const others = missing.filter(row => row.member.id !== self?.id);
  if (others.length) {
    const names = others.slice(0, 4).map(row => `${row.member.name} (${row.startLabel})`).join(", ");
    items.push({ key: `attendance:missing:${day}:${others.map(row => `${row.member.id}@${row.start}`).sort().join("-")}`, title: others.length > 1 ? `${others.length} agents n’ont pas pointé` : "Agent non pointé", detail: `${names}${others.length > 4 ? ` et ${others.length - 4} autre(s)` : ""} : arrivée non pointée.`, at: new Date().toISOString(), tone: "rose", path: "/pointage" });
  }
  const mine = missing.find(row => row.member.id === self?.id);
  if (mine) items.push({ key: `attendance:self:${day}:${mine.start}`, title: "Pointez votre arrivée", detail: `Votre horaire a commencé à ${mine.startLabel}.`, at: new Date().toISOString(), tone: "rose", path: "/pointage" });
  return items;
}

/** Récapitulatif d'une journée : statut, arrivée, départ, heures et retard de chaque membre. */
export async function buildRecap(db: Db, companyId: number | null, settings: AttendanceSettings, members: Array<typeof attendanceMembers.$inferSelect>, day: string) {
  const report = await computeReport(db, companyId, settings, members, day, day);
  const time = (value: Date | null) => value ? timeLabel(localParts(value, settings.timezone).minutes) : null;
  const rows: Array<RecapRow & { id: number; warehouseId: number | null }> = report.map(row => {
    const current = row.days[0]!;
    const first = current.planned ? plannedSlots(row.schedule, day)[0] : undefined;
    return { id: row.member.id, warehouseId: row.member.warehouseId, name: row.member.name, status: current.status, arrival: time(current.firstIn), departure: time(current.lastOut), workedMinutes: current.workedMinutes, lateMinutes: current.lateMinutes, planned: current.planned, plannedStart: first ? timeLabel(first.start) : null };
  }).filter(row => row.planned || row.arrival);
  return { day, rows, counts: recapCounts(rows) };
}

/** Tentatives de code PIN : 5 erreurs bloquent la fiche 5 minutes. */
const pinFailures = new Map<string, { count: number; until: number }>();
function assertPinAllowed(key: string) { const entry = pinFailures.get(key); if (entry && entry.until > Date.now()) throw forbidden("Trop d’essais. Réessayez dans quelques minutes."); }
function pinFailed(key: string) { const entry = pinFailures.get(key); const count = (entry && entry.until > Date.now() - 300_000 ? entry.count : 0) + 1; pinFailures.set(key, { count, until: count >= 5 ? Date.now() + 300_000 : 0 }); }

const geoInput = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100_000).optional() }).nullable().optional();
const kindInput = z.enum(["in", "out", "break_start", "break_end"]);
const photoInput = z.string().min(32).max(260_000).nullable().optional();

/** Enregistre un pointage après les contrôles d'état, de photo et de position. */
async function recordPunch(db: Db, actor: User, settings: AttendanceSettings, member: typeof attendanceMembers.$inferSelect, input: { kind: AttendanceKind; method: AttendanceMethod; geo?: { latitude: number; longitude: number; accuracy?: number } | null; photo?: string | null; note?: string | null }) {
  if (!member.active) throw bad("Ce membre n’est plus suivi au pointage.");
  const error = kindError(await currentState(db, actor.companyId, member.id, settings), input.kind);
  if (error) throw bad(`${member.name} : ${error}`);
  const strict = input.method === "self" || input.method === "kiosk";
  if (strict && settings.photoMode === "required" && !input.photo) throw bad("Une photo est demandée pour pointer.");
  let distance: number | null = null;
  if (settings.gpsMode !== "off" && input.geo) {
    const site = member.warehouseId ? (await db.select({ latitude: warehouses.latitude, longitude: warehouses.longitude }).from(warehouses).where(and(eq(warehouses.id, member.warehouseId), companyScope(warehouses.companyId, actor.companyId))).limit(1))[0] : null;
    if (site?.latitude != null && site?.longitude != null) distance = distanceMeters({ latitude: input.geo.latitude, longitude: input.geo.longitude }, { latitude: Number(site.latitude), longitude: Number(site.longitude) });
  }
  if (input.method === "self" && settings.gpsMode === "required") {
    if (!input.geo) throw bad("Activez la localisation du téléphone pour pointer.");
    if (settings.gpsRadiusMeters && distance != null && distance > settings.gpsRadiusMeters + Math.min(input.geo.accuracy ?? 0, 100)) throw bad(`Vous êtes à ${distance} m du site : pointage refusé (maximum ${settings.gpsRadiusMeters} m).`);
  }
  let photoUrl: string | null = null;
  if (input.photo && settings.photoMode !== "off") {
    const image = decodeProductImage(input.photo, 200 * 1024, "Photo de pointage");
    try { photoUrl = (await storagePut(`company/${actor.companyId}/attendance/${member.id}-${Date.now()}.${image.extension}`, image.buffer, image.mimeType)).url; }
    catch { if (settings.photoMode === "required") throw bad("Photo non enregistrée (stockage indisponible). Réessayez."); }
  }
  const at = new Date();
  const result = await db.insert(attendanceEntries).values({
    companyId: actor.companyId!, attendanceMemberId: member.id, kind: input.kind, at, method: input.method, recordedByUserId: actor.id, warehouseId: member.warehouseId,
    latitude: settings.gpsMode !== "off" && input.geo ? Number(input.geo.latitude.toFixed(7)) : null, longitude: settings.gpsMode !== "off" && input.geo ? Number(input.geo.longitude.toFixed(7)) : null,
    accuracyMeters: settings.gpsMode !== "off" && input.geo?.accuracy != null ? Math.round(input.geo.accuracy) : null, distanceMeters: distance, photoUrl, note: input.note?.trim() || null,
  });
  return { id: Number(result[0].insertId), at, kind: input.kind, name: member.name, distanceMeters: distance };
}

/** Bornes UTC larges d'une période locale (le filtrage exact se fait par jour local). */
const periodRange = (from: string, to: string) => ({ start: new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000), end: new Date(Date.parse(`${to}T00:00:00Z`) + 2 * 86_400_000) });
const dayInput = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function computeReport(db: Db, companyId: number | null, settings: AttendanceSettings, members: Array<typeof attendanceMembers.$inferSelect>, from: string, to: string) {
  const { start, end } = periodRange(from, to);
  const entries = members.length ? await db.select().from(attendanceEntries).where(and(companyScope(attendanceEntries.companyId, companyId), inArray(attendanceEntries.attendanceMemberId, members.map(member => member.id)), gte(attendanceEntries.at, start), lte(attendanceEntries.at, end), isNull(attendanceEntries.cancelledAt))) as Array<typeof attendanceEntries.$inferSelect> : [];
  return members.map(member => {
    const schedule = parseSchedule(member.scheduleJson);
    const punches: Punch[] = entries.filter(entry => entry.attendanceMemberId === member.id).map(entry => ({ kind: entry.kind, at: entry.at }));
    const days = attendanceDays({ punches, schedule, from, to, timezone: settings.timezone, lateToleranceMinutes: settings.lateToleranceMinutes, autoCloseHours: settings.autoCloseHours, trackedFrom: localParts(member.createdAt, settings.timezone).day });
    return { member, schedule, days, summary: summarizeDays(days) };
  });
}

/** Jours d'absence par membre pour la paie du mois (YYYY-MM), si la retenue est activée. */
export async function attendanceAbsences(db: Db, companyId: number | null, periodLabel: string) {
  const result = new Map<string, { absentDays: number; plannedDays: number }>();
  const settings = await attendanceSettings(db, companyId);
  if (!settings.enabled || !settings.payrollDeduction) return result;
  const [year, month] = periodLabel.split("-").map(Number);
  const last = new Date(Date.UTC(year!, month!, 0)).getUTCDate();
  const members = await db.select().from(attendanceMembers).where(and(companyScope(attendanceMembers.companyId, companyId), eq(attendanceMembers.active, true))) as Array<typeof attendanceMembers.$inferSelect>;
  for (const row of await computeReport(db, companyId, settings, members.filter(member => parseSchedule(member.scheduleJson).length), `${periodLabel}-01`, `${periodLabel}-${String(last).padStart(2, "0")}`)) {
    result.set(`${row.member.memberType}:${row.member.memberId}`, { absentDays: row.summary.absentDays, plannedDays: row.summary.plannedDays });
  }
  return result;
}

const scheduleInput = z.array(z.object({ days: z.array(z.number().int().min(1).max(7)).min(1).max(7), start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) })).max(14);
const settingsInput = z.object({
  enabled: z.boolean(), supervisorEnabled: z.boolean(), managersCanClock: z.boolean(), kioskEnabled: z.boolean(), selfEnabled: z.boolean(),
  photoMode: z.enum(["off", "optional", "required"]), gpsMode: z.enum(["off", "record", "required"]), gpsRadiusMeters: z.number().int().min(20).max(50_000).nullable(),
  lateToleranceMinutes: z.number().int().min(0).max(240), autoCloseHours: z.number().int().min(4).max(48), payrollDeduction: z.boolean(),
  missingAlertMinutes: z.number().int().min(0).max(240).nullable().optional(),
  recapTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure invalide (HH:MM).").nullable().optional(),
});

async function audit(db: Db, user: User, action: string, entityId: string | null, detail: string) {
  await db.insert(auditLogs).values({ companyId: user.companyId, actorUserId: user.id, action, entityType: "Pointage", entityId, detail });
}

export const attendanceRouter = router({
  /** Réglages et droits du compte connecté (menu, écrans). */
  settings: protectedProcedure.query(async ({ ctx }) => {
    const db = await requireDb();
    const settings = await attendanceSettings(db, ctx.user.companyId);
    if (!settings.enabled) return { ...settings, scope: null, canClockOthers: false, canReport: false, canManage: false, selfMember: null };
    const scope = await supervisorScope(db, ctx.user, settings);
    const self = settings.selfEnabled ? await selfMember(db, ctx.user) : null;
    return { ...settings, scope, canClockOthers: settings.supervisorEnabled && scope !== null, canReport: canReport(ctx.user, scope), canManage: ctx.user.role === "admin", selfMember: self ? { id: self.id, name: self.name } : null };
  }),

  saveSettings: adminProcedure.input(settingsInput).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.enabled) await assertModuleAllowed(db, ctx.user.companyId, "attendance");
    if (input.enabled && !input.supervisorEnabled && !input.kioskEnabled && !input.selfEnabled) throw bad("Choisissez au moins une façon de pointer.");
    const values = {
      attendanceEnabled: input.enabled, attendanceSupervisorEnabled: input.supervisorEnabled, attendanceManagersCanClock: input.managersCanClock, attendanceKioskEnabled: input.kioskEnabled, attendanceSelfEnabled: input.selfEnabled,
      attendancePhotoMode: input.photoMode, attendanceGpsMode: input.gpsMode, attendanceGpsRadiusMeters: input.gpsRadiusMeters, attendanceLateToleranceMinutes: input.lateToleranceMinutes,
      attendanceAutoCloseHours: input.autoCloseHours, attendancePayrollDeduction: input.payrollDeduction, updatedByUserId: ctx.user.id,
      ...(input.missingAlertMinutes !== undefined ? { attendanceMissingAlertMinutes: input.missingAlertMinutes } : {}),
      ...(input.recapTime !== undefined ? { attendanceRecapTime: input.recapTime } : {}),
    };
    const row = (await db.select({ id: saleSettings.id }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
    if (row) await db.update(saleSettings).set(values).where(eq(saleSettings.id, row.id));
    else await db.insert(saleSettings).values({ companyId: ctx.user.companyId!, ...values });
    const modes = [input.supervisorEnabled && "responsable", input.kioskEnabled && "borne", input.selfEnabled && "compte personnel"].filter(Boolean).join(", ");
    await audit(db, ctx.user, "Modification", null, `Pointage ${input.enabled ? "activé" : "désactivé"}${input.enabled ? ` · ${modes}` : ""}.`);
    return { success: true };
  }),

  /** Sites (dépôts) et leur position GPS. */
  sites: protectedProcedure.query(async ({ ctx }) => {
    const db = await requireDb();
    return await db.select({ id: warehouses.id, name: warehouses.name, latitude: warehouses.latitude, longitude: warehouses.longitude }).from(warehouses).where(and(companyScope(warehouses.companyId, ctx.user.companyId), eq(warehouses.active, true))).orderBy(asc(warehouses.name));
  }),
  setSiteLocation: adminProcedure.input(z.object({ warehouseId: z.number().int().positive(), latitude: z.number().min(-90).max(90).nullable(), longitude: z.number().min(-180).max(180).nullable() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    await db.update(warehouses).set({ latitude: input.latitude == null ? null : Number(input.latitude.toFixed(7)), longitude: input.longitude == null ? null : Number(input.longitude.toFixed(7)) }).where(and(eq(warehouses.id, input.warehouseId), companyScope(warehouses.companyId, ctx.user.companyId)));
    await audit(db, ctx.user, "Modification", `site-${input.warehouseId}`, input.latitude == null ? "Position du site effacée." : "Position du site enregistrée.");
    return { success: true };
  }),

  /** Membres suivis et personnes pouvant l'être (comptes et fiches d'équipe actifs). */
  members: protectedProcedure.query(async ({ ctx }) => {
    const { db, scope } = await enabledContext(ctx.user);
    if (!canReport(ctx.user, scope)) throw forbidden("Accès réservé aux responsables du pointage.");
    const [rows, userRows, agentRows, supervisorRows] = await Promise.all([
      db.select().from(attendanceMembers).where(companyScope(attendanceMembers.companyId, ctx.user.companyId)).orderBy(asc(attendanceMembers.name)),
      db.select({ id: users.id, name: users.name, email: users.email, role: users.role }).from(users).where(and(companyScope(users.companyId, ctx.user.companyId), eq(users.active, true))),
      db.select({ id: agents.id, name: agents.name, type: agents.type, jobTitle: agents.jobTitle, userId: agents.userId }).from(agents).where(and(companyScope(agents.companyId, ctx.user.companyId), eq(agents.active, true))),
      db.select().from(attendanceSupervisors).where(companyScope(attendanceSupervisors.companyId, ctx.user.companyId)),
    ]);
    const enrolled = new Set((rows as Array<typeof attendanceMembers.$inferSelect>).map(row => `${row.memberType}:${row.memberId}`));
    const linkedUserIds = new Set((agentRows as Array<{ userId: number | null }>).map(row => row.userId).filter(Boolean));
    const candidates = [
      ...(agentRows as Array<{ id: number; name: string; type: string; jobTitle: string | null }>).map(row => ({ memberType: "agent" as const, memberId: row.id, name: row.name, detail: row.jobTitle || (row.type === "cashier" ? "Caissier" : row.type === "sales_agent" ? "Agent commercial" : "Équipe") })),
      ...(userRows as Array<{ id: number; name: string | null; email: string | null; role: string }>).filter(row => !linkedUserIds.has(row.id)).map(row => ({ memberType: "user" as const, memberId: row.id, name: row.name || row.email || `Compte ${row.id}`, detail: "Compte de connexion" })),
    ].filter(row => !enrolled.has(`${row.memberType}:${row.memberId}`)).sort((a, b) => a.name.localeCompare(b.name, "fr"));
    return {
      members: (rows as Array<typeof attendanceMembers.$inferSelect>).filter(row => inScope(scope, row.warehouseId) || ctx.user.role === "admin" || can(ctx.user.role, "team.view", ctx.user.permissions)).map(row => ({ id: row.id, memberType: row.memberType, memberId: row.memberId, name: row.name, warehouseId: row.warehouseId, schedule: parseSchedule(row.scheduleJson), scheduleLabel: scheduleLabel(parseSchedule(row.scheduleJson)), hasPin: Boolean(row.pinHash), active: row.active })),
      candidates: ctx.user.role === "admin" ? candidates : [],
      supervisors: ctx.user.role === "admin" ? (supervisorRows as Array<typeof attendanceSupervisors.$inferSelect>).map(row => ({ id: row.id, userId: row.userId, warehouseId: row.warehouseId, name: (userRows as Array<{ id: number; name: string | null; email: string | null }>).find(user => user.id === row.userId)?.name || "Compte désactivé" })) : [],
      users: ctx.user.role === "admin" ? (userRows as Array<{ id: number; name: string | null; email: string | null; role: string }>).map(row => ({ id: row.id, name: row.name || row.email || `Compte ${row.id}`, role: row.role })) : [],
    };
  }),

  saveMember: adminProcedure.input(z.object({ id: z.number().int().positive().optional(), memberType: z.enum(["user", "agent"]), memberId: z.number().int().positive(), warehouseId: z.number().int().positive().nullable(), schedule: scheduleInput, active: z.boolean().default(true) })).mutation(async ({ ctx, input }) => {
    const { db } = await enabledContext(ctx.user);
    const source = input.memberType === "agent"
      ? (await db.select({ name: agents.name }).from(agents).where(and(eq(agents.id, input.memberId), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0]
      : (await db.select({ name: users.name, email: users.email }).from(users).where(and(eq(users.id, input.memberId), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0];
    if (!source) throw new TRPCError({ code: "NOT_FOUND", message: "Personne introuvable." });
    const name = (source.name || (source as { email?: string }).email || "Membre").slice(0, 160);
    const scheduleJson = JSON.stringify(parseSchedule(JSON.stringify(input.schedule)));
    const existing = (await db.select({ id: attendanceMembers.id }).from(attendanceMembers).where(and(companyScope(attendanceMembers.companyId, ctx.user.companyId), eq(attendanceMembers.memberType, input.memberType), eq(attendanceMembers.memberId, input.memberId))).limit(1))[0];
    let id = existing?.id as number | undefined;
    if (existing) await db.update(attendanceMembers).set({ name, warehouseId: input.warehouseId, scheduleJson, active: input.active }).where(eq(attendanceMembers.id, existing.id));
    else id = Number((await db.insert(attendanceMembers).values({ companyId: ctx.user.companyId!, memberType: input.memberType, memberId: input.memberId, name, warehouseId: input.warehouseId, scheduleJson, active: input.active }))[0].insertId);
    await audit(db, ctx.user, existing ? "Modification" : "Création", `${input.memberType}-${input.memberId}`, `${name} ${existing ? "mis à jour" : "ajouté"} au pointage · ${scheduleLabel(parseSchedule(scheduleJson))}${input.active ? "" : " · suivi arrêté"}.`);
    return { id: id! };
  }),

  setPin: adminProcedure.input(z.object({ id: z.number().int().positive(), pin: z.string().regex(PIN_PATTERN, "Code PIN de 4 à 6 chiffres.").nullable() })).mutation(async ({ ctx, input }) => {
    const { db } = await enabledContext(ctx.user);
    const member = await loadMember(db, ctx.user.companyId, input.id);
    await db.update(attendanceMembers).set({ pinHash: input.pin ? await hashPassword(input.pin) : null }).where(eq(attendanceMembers.id, member.id));
    pinFailures.delete(`${ctx.user.companyId}:${member.id}`);
    await audit(db, ctx.user, "Modification", `${member.memberType}-${member.memberId}`, `Code PIN de borne ${input.pin ? "défini" : "retiré"} pour ${member.name}.`);
    return { success: true };
  }),

  addSupervisor: adminProcedure.input(z.object({ userId: z.number().int().positive(), warehouseId: z.number().int().positive().nullable() })).mutation(async ({ ctx, input }) => {
    const { db } = await enabledContext(ctx.user);
    const user = (await db.select({ name: users.name, email: users.email }).from(users).where(and(eq(users.id, input.userId), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0];
    if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "Compte introuvable." });
    const existing = await db.select({ id: attendanceSupervisors.id, warehouseId: attendanceSupervisors.warehouseId }).from(attendanceSupervisors).where(and(companyScope(attendanceSupervisors.companyId, ctx.user.companyId), eq(attendanceSupervisors.userId, input.userId)));
    if (existing.some((row: { warehouseId: number | null }) => row.warehouseId === input.warehouseId)) return { success: true };
    await db.insert(attendanceSupervisors).values({ companyId: ctx.user.companyId!, userId: input.userId, warehouseId: input.warehouseId, createdByUserId: ctx.user.id });
    await audit(db, ctx.user, "Création", `pointeur-${input.userId}`, `${user.name || user.email} peut pointer pour les autres${input.warehouseId ? " (un site)" : " (tous les sites)"}.`);
    return { success: true };
  }),
  removeSupervisor: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    await db.delete(attendanceSupervisors).where(and(eq(attendanceSupervisors.id, input.id), companyScope(attendanceSupervisors.companyId, ctx.user.companyId)));
    await audit(db, ctx.user, "Suppression", `pointeur-${input.id}`, "Pointeur désigné retiré.");
    return { success: true };
  }),

  /** Présence du jour : état de chacun, arrivée, retard (pour les responsables). */
  today: protectedProcedure.input(z.object({ warehouseId: z.number().int().positive().nullable().optional() }).optional()).query(async ({ ctx, input }) => {
    const { db, settings, scope } = await enabledContext(ctx.user);
    if (!canReport(ctx.user, scope)) throw forbidden("Accès réservé aux responsables du pointage.");
    const all = await db.select().from(attendanceMembers).where(and(companyScope(attendanceMembers.companyId, ctx.user.companyId), eq(attendanceMembers.active, true))).orderBy(asc(attendanceMembers.name)) as Array<typeof attendanceMembers.$inferSelect>;
    const wide = ctx.user.role === "admin" || can(ctx.user.role, "team.view", ctx.user.permissions);
    const members = all.filter(member => (wide || inScope(scope, member.warehouseId)) && (!input?.warehouseId || member.warehouseId === input.warehouseId));
    const today = localParts(new Date(), settings.timezone).day;
    const report = await computeReport(db, ctx.user.companyId, settings, members, today, today);
    const recent = await activeEntries(db, ctx.user.companyId, members.map(member => member.id), new Date(Date.now() - settings.autoCloseHours * 3_600_000));
    const missing = await missingArrivals(db, ctx.user.companyId, settings, members);
    const [agentPhones, userPhones] = await Promise.all([
      db.select({ id: agents.id, phone: agents.phone }).from(agents).where(companyScope(agents.companyId, ctx.user.companyId)),
      db.select({ id: users.id, phone: users.phone }).from(users).where(companyScope(users.companyId, ctx.user.companyId)),
    ]);
    const phoneOf = (member: typeof attendanceMembers.$inferSelect) => ((member.memberType === "agent" ? agentPhones : userPhones) as Array<{ id: number; phone: string | null }>).find(row => row.id === member.memberId)?.phone || null;
    const rows = report.map(row => {
      const own = recent.filter(entry => entry.attendanceMemberId === row.member.id);
      const absentNow = missing.find(item => item.member.id === row.member.id);
      const day = row.days[0]!;
      return { id: row.member.id, name: row.member.name, warehouseId: row.member.warehouseId, scheduleLabel: scheduleLabel(row.schedule), state: presenceState(own), lastEntry: own.length ? { kind: own[own.length - 1]!.kind, at: own[own.length - 1]!.at, method: own[own.length - 1]!.method } : null, day, canClock: settings.supervisorEnabled && inScope(scope, row.member.warehouseId), missing: absentNow ? { startLabel: absentNow.startLabel, lateMinutes: absentNow.lateMinutes } : null, phone: phoneOf(row.member) };
    });
    const counts = { missing: rows.filter(row => row.missing).length, present: rows.filter(row => row.state === "in").length, onBreak: rows.filter(row => row.state === "break").length, late: rows.filter(row => row.day.lateMinutes > 0).length, absent: rows.filter(row => row.day.status === "absent").length, expected: rows.filter(row => row.day.planned).length };
    return { day: today, rows, counts };
  }),

  /** Pointage par un responsable (gérant de dépôt, administrateur, pointeur désigné). */
  clockFor: protectedProcedure.input(z.object({ memberId: z.number().int().positive(), kind: kindInput, geo: geoInput, photo: photoInput, note: z.string().trim().max(200).nullable().optional() })).mutation(async ({ ctx, input }) => {
    const { db, settings, scope } = await enabledContext(ctx.user);
    if (!settings.supervisorEnabled) throw bad("Le pointage par un responsable n’est pas activé.");
    const member = await loadMember(db, ctx.user.companyId, input.memberId);
    if (!inScope(scope, member.warehouseId)) throw forbidden("Vous n’êtes pas autorisé à pointer pour ce membre.");
    const result = await recordPunch(db, ctx.user, settings, member, { kind: input.kind, method: "supervisor", geo: input.geo, photo: input.photo, note: input.note });
    return result;
  }),

  /** Borne partagée : liste des membres (sans données sensibles). */
  kiosk: protectedProcedure.input(z.object({ warehouseId: z.number().int().positive().nullable().optional() }).optional()).query(async ({ ctx, input }) => {
    const { db, settings, scope } = await enabledContext(ctx.user);
    if (!settings.kioskEnabled) throw bad("La borne de pointage n’est pas activée.");
    if (scope === null) throw forbidden("Ouvrez la borne avec le compte d’un responsable du pointage.");
    const members = (await db.select().from(attendanceMembers).where(and(companyScope(attendanceMembers.companyId, ctx.user.companyId), eq(attendanceMembers.active, true))).orderBy(asc(attendanceMembers.name)) as Array<typeof attendanceMembers.$inferSelect>)
      .filter(member => inScope(scope, member.warehouseId) && (!input?.warehouseId || member.warehouseId === input.warehouseId || member.warehouseId == null));
    const recent = await activeEntries(db, ctx.user.companyId, members.map(member => member.id), new Date(Date.now() - settings.autoCloseHours * 3_600_000));
    return { photoMode: settings.photoMode, members: members.map(member => ({ id: member.id, name: member.name, hasPin: Boolean(member.pinHash), state: presenceState(recent.filter(entry => entry.attendanceMemberId === member.id)) })) };
  }),
  kioskClock: protectedProcedure.input(z.object({ memberId: z.number().int().positive(), pin: z.string().regex(PIN_PATTERN, "Code PIN de 4 à 6 chiffres."), kind: kindInput, photo: photoInput })).mutation(async ({ ctx, input }) => {
    const { db, settings, scope } = await enabledContext(ctx.user);
    if (!settings.kioskEnabled) throw bad("La borne de pointage n’est pas activée.");
    const member = await loadMember(db, ctx.user.companyId, input.memberId);
    if (!inScope(scope, member.warehouseId)) throw forbidden("Ce membre n’est pas rattaché à cette borne.");
    const key = `${ctx.user.companyId}:${member.id}`;
    assertPinAllowed(key);
    if (!member.pinHash) throw bad("Aucun code PIN défini : demandez-le à l’administrateur.");
    if (!(await verifyPassword(input.pin, member.pinHash))) { pinFailed(key); throw bad("Code PIN incorrect."); }
    pinFailures.delete(key);
    return await recordPunch(db, ctx.user, settings, member, { kind: input.kind, method: "kiosk", photo: input.photo });
  }),

  /** Mon pointage : état, pointages du jour, résumé du mois. */
  me: protectedProcedure.query(async ({ ctx }) => {
    const { db, settings } = await enabledContext(ctx.user);
    const member = await selfMember(db, ctx.user);
    if (!member) return { member: null, state: "out" as const, entries: [], summary: null, today: null, gpsMode: settings.gpsMode, photoMode: settings.photoMode, selfEnabled: settings.selfEnabled };
    const now = localParts(new Date(), settings.timezone);
    const [report] = await computeReport(db, ctx.user.companyId, settings, [member], `${now.day.slice(0, 7)}-01`, now.day);
    const recent = await activeEntries(db, ctx.user.companyId, [member.id], new Date(Date.now() - settings.autoCloseHours * 3_600_000));
    return { member: { id: member.id, name: member.name, scheduleLabel: scheduleLabel(parseSchedule(member.scheduleJson)) }, state: presenceState(recent), entries: recent.map(entry => ({ id: entry.id, kind: entry.kind, at: entry.at, method: entry.method })), summary: report!.summary, today: report!.days[report!.days.length - 1] ?? null, gpsMode: settings.gpsMode, photoMode: settings.photoMode, selfEnabled: settings.selfEnabled };
  }),
  clockSelf: protectedProcedure.input(z.object({ kind: kindInput, geo: geoInput, photo: photoInput })).mutation(async ({ ctx, input }) => {
    const { db, settings } = await enabledContext(ctx.user);
    if (!settings.selfEnabled) throw bad("Le pointage depuis son compte n’est pas activé.");
    const member = await selfMember(db, ctx.user);
    if (!member) throw bad("Vous n’êtes pas inscrit au pointage : demandez à l’administrateur.");
    return await recordPunch(db, ctx.user, settings, member, { kind: input.kind, method: "self", geo: input.geo, photo: input.photo });
  }),

  /** Récapitulatif de présence d'une journée (à partager le soir). */
  recap: protectedProcedure.input(z.object({ day: dayInput, warehouseId: z.number().int().positive().nullable().optional() })).query(async ({ ctx, input }) => {
    const { db, settings, scope } = await enabledContext(ctx.user);
    if (!canReport(ctx.user, scope)) throw forbidden("Accès réservé aux responsables du pointage.");
    const wide = ctx.user.role === "admin" || can(ctx.user.role, "team.view", ctx.user.permissions);
    const members = (await db.select().from(attendanceMembers).where(and(companyScope(attendanceMembers.companyId, ctx.user.companyId), eq(attendanceMembers.active, true))).orderBy(asc(attendanceMembers.name)) as Array<typeof attendanceMembers.$inferSelect>)
      .filter(member => (wide || inScope(scope, member.warehouseId)) && (!input.warehouseId || member.warehouseId === input.warehouseId));
    const companyName = (await db.select({ name: saleSettings.companyName }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0]?.name ?? null;
    const site = input.warehouseId ? (await db.select({ name: warehouses.name }).from(warehouses).where(and(eq(warehouses.id, input.warehouseId), companyScope(warehouses.companyId, ctx.user.companyId))).limit(1))[0]?.name ?? null : null;
    return { ...(await buildRecap(db, ctx.user.companyId, settings, members, input.day)), companyName, site, timezone: settings.timezone };
  }),

  /** Rapport de présence sur une période (heures, retards, absences, heures supplémentaires). */
  report: protectedProcedure.input(z.object({ from: dayInput, to: dayInput, warehouseId: z.number().int().positive().nullable().optional() })).query(async ({ ctx, input }) => {
    const { db, settings, scope } = await enabledContext(ctx.user);
    if (!canReport(ctx.user, scope)) throw forbidden("Accès réservé aux responsables du pointage.");
    if (input.from > input.to) throw bad("Période invalide.");
    if (Date.parse(input.to) - Date.parse(input.from) > 92 * 86_400_000) throw bad("Période limitée à 3 mois.");
    const wide = ctx.user.role === "admin" || can(ctx.user.role, "team.view", ctx.user.permissions);
    const members = (await db.select().from(attendanceMembers).where(companyScope(attendanceMembers.companyId, ctx.user.companyId)).orderBy(asc(attendanceMembers.name)) as Array<typeof attendanceMembers.$inferSelect>)
      .filter(member => (wide || inScope(scope, member.warehouseId)) && (!input.warehouseId || member.warehouseId === input.warehouseId));
    const rows = await computeReport(db, ctx.user.companyId, settings, members, input.from, input.to);
    return { rows: rows.filter(row => row.member.active || row.summary.presentDays > 0).map(row => ({ id: row.member.id, name: row.member.name, warehouseId: row.member.warehouseId, scheduleLabel: scheduleLabel(row.schedule), summary: row.summary, days: row.days })) };
  }),

  /** Détail d'un membre : pointages (annulés compris) pour vérifier et corriger. */
  entries: protectedProcedure.input(z.object({ memberId: z.number().int().positive(), from: dayInput, to: dayInput })).query(async ({ ctx, input }) => {
    const { db, scope } = await enabledContext(ctx.user);
    if (!canReport(ctx.user, scope)) throw forbidden("Accès réservé aux responsables du pointage.");
    const member = await loadMember(db, ctx.user.companyId, input.memberId);
    const { start, end } = periodRange(input.from, input.to);
    const rows = await db.select().from(attendanceEntries).where(and(companyScope(attendanceEntries.companyId, ctx.user.companyId), eq(attendanceEntries.attendanceMemberId, member.id), gte(attendanceEntries.at, start), lte(attendanceEntries.at, end))).orderBy(asc(attendanceEntries.at)) as Array<typeof attendanceEntries.$inferSelect>;
    const actorIds = Array.from(new Set(rows.flatMap(row => [row.recordedByUserId, row.cancelledByUserId]).filter((id): id is number => id != null)));
    const actors = actorIds.length ? await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, actorIds)) : [];
    const nameOf = (id: number | null) => id == null ? null : (actors as Array<{ id: number; name: string | null; email: string | null }>).find(user => user.id === id)?.name || null;
    return { member: { id: member.id, name: member.name }, canCorrect: ctx.user.role === "admin" || ctx.user.role === "manager" || inScope(scope, member.warehouseId), entries: rows.map(row => ({ id: row.id, kind: row.kind, at: row.at, method: row.method, recordedBy: nameOf(row.recordedByUserId), note: row.note, photoUrl: row.photoUrl, latitude: row.latitude, longitude: row.longitude, distanceMeters: row.distanceMeters, cancelledAt: row.cancelledAt, cancelledBy: nameOf(row.cancelledByUserId), cancelReason: row.cancelReason })) };
  }),

  /** Correction : pointage oublié ajouté à la main (motif obligatoire, tracé). */
  addCorrection: protectedProcedure.input(z.object({ memberId: z.number().int().positive(), kind: kindInput, at: z.coerce.date(), note: z.string().trim().min(3, "Indiquez le motif de la correction.").max(200) })).mutation(async ({ ctx, input }) => {
    const { db, scope } = await enabledContext(ctx.user);
    const member = await loadMember(db, ctx.user.companyId, input.memberId);
    if (!(ctx.user.role === "admin" || ctx.user.role === "manager" || inScope(scope, member.warehouseId))) throw forbidden("Vous n’êtes pas autorisé à corriger le pointage de ce membre.");
    if (input.at.getTime() > Date.now() + 5 * 60_000) throw bad("Une correction ne peut pas être dans le futur.");
    if (input.at.getTime() < Date.now() - 120 * 86_400_000) throw bad("Correction limitée aux 4 derniers mois.");
    const result = await db.insert(attendanceEntries).values({ companyId: ctx.user.companyId!, attendanceMemberId: member.id, kind: input.kind, at: input.at, method: "correction", recordedByUserId: ctx.user.id, warehouseId: member.warehouseId, note: input.note });
    await audit(db, ctx.user, "Correction", `pointage-${Number(result[0].insertId)}`, `${ATTENDANCE_KIND_LABELS[input.kind]} ajoutée pour ${member.name} (${input.at.toISOString().slice(0, 16).replace("T", " ")} UTC) : ${input.note}`);
    return { success: true };
  }),
  cancelEntry: protectedProcedure.input(z.object({ entryId: z.number().int().positive(), reason: z.string().trim().min(3, "Indiquez le motif de l’annulation.").max(200) })).mutation(async ({ ctx, input }) => {
    const { db, scope } = await enabledContext(ctx.user);
    const entry = (await db.select().from(attendanceEntries).where(and(eq(attendanceEntries.id, input.entryId), companyScope(attendanceEntries.companyId, ctx.user.companyId))).limit(1))[0] as typeof attendanceEntries.$inferSelect | undefined;
    if (!entry) throw new TRPCError({ code: "NOT_FOUND", message: "Pointage introuvable." });
    if (entry.cancelledAt) return { success: true };
    const member = await loadMember(db, ctx.user.companyId, entry.attendanceMemberId);
    if (!(ctx.user.role === "admin" || ctx.user.role === "manager" || inScope(scope, member.warehouseId))) throw forbidden("Vous n’êtes pas autorisé à corriger le pointage de ce membre.");
    await db.update(attendanceEntries).set({ cancelledAt: new Date(), cancelledByUserId: ctx.user.id, cancelReason: input.reason }).where(eq(attendanceEntries.id, entry.id));
    await audit(db, ctx.user, "Annulation", `pointage-${entry.id}`, `${ATTENDANCE_KIND_LABELS[entry.kind]} de ${member.name} annulée : ${input.reason}`);
    return { success: true };
  }),
});
