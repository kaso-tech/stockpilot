import { TRPCError } from "@trpc/server";
import { assertModuleAllowed } from "../subscriptionPlan";
import { parse as parseCookie } from "cookie";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, customerPaymentPromises, customerReminderSettings, customerReminders, customers, saleSettings } from "../../drizzle/schema";
import { COOKIE_NAME } from "@shared/const";
import { dueDateFrom } from "@shared/customerCredit";
import { DEFAULT_STEPS, DEFAULT_TEMPLATES, normalizeSteps, normalizeTemplates, reminderState, renderReminder, stepLabel, type ReminderState, type ReminderStep, type ReminderTemplates } from "@shared/customerReminders";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { mailerConfigured, sendMail } from "../mailer";
import { moneyLabel } from "../moneyLabel";
import { createHeartbeatJob, updateHeartbeatJob } from "../_core/heartbeat";
import { adminProcedure, permissionProcedure, router } from "../_core/trpc";
import { creditSettings, openSales } from "./customerCredit";

type Tx = any;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const todayKey = () => new Date().toISOString().slice(0, 10);
const MAX_CENTS = 2_000_000_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

export async function reminderSettings(db: Tx, companyId: number | null) {
  const row = (await db.select().from(customerReminderSettings).where(companyScope(customerReminderSettings.companyId, companyId)).limit(1))[0];
  const parse = (text: string | null | undefined) => { try { return text ? JSON.parse(text) : null; } catch { return null; } };
  return {
    id: row?.id ?? null,
    enabled: Boolean(row?.enabled),
    steps: row ? normalizeSteps(parse(row.stepsJson)) : DEFAULT_STEPS,
    templates: normalizeTemplates(parse(row?.templatesJson)),
    minAmountCents: Number(row?.minAmountCents ?? 0),
    emailAutomatic: Boolean(row?.emailAutomatic),
    sendHour: Number(row?.sendHour ?? 8),
    scheduleNextAt: row?.scheduleNextAt ?? null,
    lastRunAt: row?.lastRunAt ?? null,
    lastRunSummary: row?.lastRunSummary ?? null,
    scheduleCronTaskUid: row?.scheduleCronTaskUid ?? null,
  };
}
type Settings = Awaited<ReturnType<typeof reminderSettings>>;

export type QueueEntry = {
  customerId: number; name: string; phone: string | null; email: string | null; type: string;
  state: ReminderState; owedCents: number; invoiceCount: number;
  items: Array<{ saleId: number; invoiceNumber: string; owedCents: number; dueDate: string; daysLate: number }>;
  message: string; subject: string;
  promise: { id: number; promisedDate: string; amountCents: number; note: string | null } | null;
  pausedUntil: string | null; disabled: boolean;
  lastReminder: { channel: string; createdAt: Date; stepOffset: number; automatic: boolean } | null;
};

/** État des relances de chaque client qui doit de l'argent (et mise à jour des promesses tenues). */
export async function computeQueue(db: Tx, companyId: number | null, settings: Settings, today = todayKey(), customerIds?: number[]): Promise<QueueEntry[]> {
  const credit = await creditSettings(db, companyId);
  const open = await openSales(db, companyId, customerIds);
  const ids = Array.from(new Set(open.map(item => item.customerId)));
  if (!ids.length) return [];
  const [customerRows, logs, promises, identity] = await Promise.all([
    db.select({ id: customers.id, name: customers.name, phone: customers.phone, email: customers.email, type: customers.type, paymentTermDays: customers.paymentTermDays, remindersPausedUntil: customers.remindersPausedUntil, remindersDisabled: customers.remindersDisabled }).from(customers).where(and(companyScope(customers.companyId, companyId), inArray(customers.id, ids))),
    db.select({ customerId: customerReminders.customerId, anchorDue: customerReminders.anchorDue, stepOffset: customerReminders.stepOffset, channel: customerReminders.channel, status: customerReminders.status, createdAt: customerReminders.createdAt, createdByUserId: customerReminders.createdByUserId }).from(customerReminders).where(and(companyScope(customerReminders.companyId, companyId), inArray(customerReminders.customerId, ids))).orderBy(desc(customerReminders.createdAt)),
    db.select().from(customerPaymentPromises).where(and(companyScope(customerPaymentPromises.companyId, companyId), inArray(customerPaymentPromises.customerId, ids), eq(customerPaymentPromises.status, "open"))),
    db.select({ companyName: saleSettings.companyName, companyPhone: saleSettings.companyPhone }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1),
  ]);
  const companyName = identity[0]?.companyName ?? "";
  const companyPhone = identity[0]?.companyPhone ?? null;
  const result: QueueEntry[] = [];
  for (const customer of customerRows) {
    const items = open.filter(item => item.customerId === customer.id).map(item => {
      const dueDate = item.dueDate ?? dueDateFrom(new Date(item.createdAt).toISOString().slice(0, 10), customer.paymentTermDays ?? credit.defaultPaymentTermDays);
      return { saleId: item.saleId, invoiceNumber: item.invoiceNumber, owedCents: item.owedCents, dueDate, daysLate: Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000)) };
    }).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const owedCents = items.reduce((sum, item) => sum + item.owedCents, 0);
    // Promesse tenue dès que le reste dû a baissé du montant promis.
    let promise = promises.filter((row: any) => row.customerId === customer.id).sort((a: any, b: any) => b.id - a.id)[0] ?? null;
    if (promise && owedCents <= promise.owedAtPromiseCents - promise.amountCents) {
      await db.update(customerPaymentPromises).set({ status: "kept", resolvedAt: new Date() }).where(eq(customerPaymentPromises.id, promise.id));
      promise = null;
    }
    const anchorDue = items[0]?.dueDate ?? null;
    const own = logs.filter((row: any) => row.customerId === customer.id);
    const state = reminderState({
      today, steps: settings.steps, minAmountCents: settings.minAmountCents, items,
      pausedUntil: customer.remindersPausedUntil, disabled: customer.remindersDisabled, openPromiseDate: promise?.promisedDate ?? null,
      doneOffsets: own.filter((row: any) => row.anchorDue === anchorDue && row.status === "sent").map((row: any) => row.stepOffset),
    });
    const tone = state.due ? state.step.tone : state.step?.tone ?? "friendly";
    const message = renderReminder(settings.templates[tone], { customerName: customer.name, companyName, companyPhone, today, items, money: moneyLabel });
    const last = own.find((row: any) => row.status === "sent");
    result.push({
      customerId: customer.id, name: customer.name, phone: customer.phone, email: customer.email, type: customer.type,
      state, owedCents, invoiceCount: items.length, items, message,
      subject: `${tone === "final" ? "Dernier rappel" : "Rappel de paiement"}${companyName ? ` — ${companyName}` : ""}`,
      promise: promise ? { id: promise.id, promisedDate: promise.promisedDate, amountCents: promise.amountCents, note: promise.note } : null,
      pausedUntil: customer.remindersPausedUntil, disabled: customer.remindersDisabled,
      lastReminder: last ? { channel: last.channel, createdAt: last.createdAt, stepOffset: last.stepOffset, automatic: last.createdByUserId == null } : null,
    });
  }
  return result;
}

/** Enregistre une relance ; une promesse dont la date est passée devient « non tenue ». */
export async function recordReminder(db: Tx, companyId: number, entry: QueueEntry, input: { channel: "whatsapp" | "sms" | "email" | "call" | "visit"; status?: "sent" | "failed"; message?: string | null; note?: string | null; errorMessage?: string | null; userId: number | null }, today = todayKey()) {
  const anchorDue = entry.items[0]?.dueDate ?? today;
  const stepOffset = entry.state.due ? entry.state.step.offsetDays : entry.state.step?.offsetDays ?? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${anchorDue}T00:00:00Z`)) / 86_400_000);
  await db.insert(customerReminders).values({ companyId, customerId: entry.customerId, anchorDue, stepOffset, channel: input.channel, status: input.status ?? "sent", amountCents: entry.owedCents, invoiceCount: entry.invoiceCount, message: input.message?.slice(0, 4000) ?? null, note: input.note?.slice(0, 500) || null, errorMessage: input.errorMessage?.slice(0, 300) ?? null, createdByUserId: input.userId });
  if ((input.status ?? "sent") === "sent" && entry.promise && entry.promise.promisedDate < today) await db.update(customerPaymentPromises).set({ status: "broken", resolvedAt: new Date() }).where(eq(customerPaymentPromises.id, entry.promise.id));
}

/** Envoie la relance par e-mail (texte du modèle, réponse vers l'adresse de l'entreprise). */
export async function emailReminder(db: Tx, companyId: number, entry: QueueEntry, userId: number | null, message?: string) {
  if (!entry.email || !EMAIL.test(entry.email)) throw new TRPCError({ code: "BAD_REQUEST", message: `${entry.name} n’a pas d’adresse e-mail valide.` });
  if (!mailerConfigured()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "L’envoi d’e-mails n’est pas configuré sur ce serveur." });
  const identity = (await db.select({ companyEmail: saleSettings.companyEmail }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  const text = (message ?? entry.message).trim();
  try {
    await sendMail({ to: entry.email, subject: entry.subject, text, replyTo: identity?.companyEmail || undefined });
    await recordReminder(db, companyId, entry, { channel: "email", message: text, userId });
    return { sent: true };
  } catch (error) {
    await recordReminder(db, companyId, entry, { channel: "email", status: "failed", message: text, errorMessage: error instanceof Error ? error.message : String(error), userId });
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "L’e-mail n’a pas pu être envoyé. Réessayez plus tard." });
  }
}

/** Relances automatiques d'une entreprise : e-mail aux clients qui ont une adresse et une étape à faire. */
export async function processAutomaticReminders(db: Tx, companyId: number, today = todayKey()) {
  const settings = await reminderSettings(db, companyId);
  if (!settings.enabled || !settings.emailAutomatic) return { sent: 0, failed: 0, skipped: "disabled" as const };
  if (!mailerConfigured()) return { sent: 0, failed: 0, skipped: "mailer" as const };
  const queue = (await computeQueue(db, companyId, settings, today)).filter(entry => entry.state.due && entry.email && EMAIL.test(entry.email));
  let sent = 0; let failed = 0;
  for (const entry of queue) {
    try { await emailReminder(db, companyId, entry, null); sent += 1; } catch { failed += 1; }
  }
  await db.update(customerReminderSettings).set({ lastRunAt: new Date(), lastRunSummary: `${sent} e-mail(s) envoyé(s)${failed ? `, ${failed} échec(s)` : ""}` }).where(companyScope(customerReminderSettings.companyId, companyId));
  return { sent, failed, skipped: null };
}

async function entryFor(db: Tx, companyId: number | null, customerId: number) {
  const settings = await reminderSettings(db, companyId);
  const entry = (await computeQueue(db, companyId, settings, todayKey(), [customerId]))[0];
  if (!entry) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Ce client ne doit rien pour le moment." });
  return entry;
}

const stepSchema = z.object({ offsetDays: z.number().int().min(-30).max(365), tone: z.enum(["friendly", "firm", "final"]) });
const cronFor = (hour: number) => `0 0 ${hour} * * *`;

export const customerRemindersRouter = router({
  settings: permissionProcedure("customers.view").query(async ({ ctx }) => {
    const settings = await reminderSettings(await requireDb(), ctx.user.companyId);
    const { scheduleCronTaskUid, ...rest } = settings;
    return { ...rest, scheduled: Boolean(scheduleCronTaskUid && settings.emailAutomatic), mailer: mailerConfigured(), defaults: { steps: DEFAULT_STEPS, templates: DEFAULT_TEMPLATES } };
  }),

  saveSettings: adminProcedure.input(z.object({ enabled: z.boolean(), steps: z.array(stepSchema).min(1).max(10).optional(), templates: z.object({ friendly: z.string().max(1500), firm: z.string().max(1500), final: z.string().max(1500) }).optional(), minAmountCents: z.number().int().min(0).max(MAX_CENTS).optional(), emailAutomatic: z.boolean().optional(), sendHour: z.number().int().min(0).max(23).optional() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.enabled) await assertModuleAllowed(db, ctx.user.companyId, "reminders");
    const current = await reminderSettings(db, ctx.user.companyId);
    const steps: ReminderStep[] = input.steps ? normalizeSteps(input.steps) : current.steps;
    const templates: ReminderTemplates = input.templates ? normalizeTemplates(input.templates) : current.templates;
    const emailAutomatic = input.emailAutomatic ?? current.emailAutomatic;
    const sendHour = input.sendHour ?? current.sendHour;
    const values = { enabled: input.enabled, stepsJson: JSON.stringify(steps), templatesJson: JSON.stringify(templates), minAmountCents: input.minAmountCents ?? current.minAmountCents, emailAutomatic, sendHour, updatedByUserId: ctx.user.id };
    if (current.id) await db.update(customerReminderSettings).set(values).where(eq(customerReminderSettings.id, current.id));
    else await db.insert(customerReminderSettings).values({ companyId: ctx.user.companyId!, ...values });
    // Envoi automatique : une tâche quotidienne appelle le serveur à l'heure choisie (comme les sauvegardes).
    let scheduleError: string | null = null;
    const wantSchedule = input.enabled && emailAutomatic;
    if (wantSchedule || current.scheduleCronTaskUid) {
      try {
        const sessionToken = parseCookie(ctx.req.headers.cookie ?? "")[COOKIE_NAME] ?? "";
        let taskUid = current.scheduleCronTaskUid; let nextAt: string | null = null;
        if (wantSchedule && taskUid) nextAt = (await updateHeartbeatJob(taskUid, { cron: cronFor(sendHour), path: "/api/scheduled/customer-reminders", method: "POST", payload: { companyId: ctx.user.companyId }, description: "Relances clients StockPilot", enable: true }, sessionToken)).nextExecutionAt ?? null;
        else if (wantSchedule) { const job = await createHeartbeatJob({ name: `stockpilot-customer-reminders-${ctx.user.companyId}`, cron: cronFor(sendHour), path: "/api/scheduled/customer-reminders", method: "POST", payload: { companyId: ctx.user.companyId }, description: "Relances clients StockPilot" }, sessionToken); taskUid = job.taskUid; nextAt = job.nextExecutionAt ?? null; }
        else if (taskUid) await updateHeartbeatJob(taskUid, { enable: false }, sessionToken);
        await db.update(customerReminderSettings).set({ scheduleCronTaskUid: taskUid, scheduleNextAt: nextAt ? new Date(nextAt) : null }).where(companyScope(customerReminderSettings.companyId, ctx.user.companyId));
      } catch (error) {
        console.error("[CustomerReminders] planification impossible", error);
        scheduleError = "La planification automatique n’a pas pu être enregistrée sur ce serveur : les e-mails ne partiront pas seuls. Les relances du jour restent disponibles.";
      }
    }
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Modification", entityType: "Paramètres", entityId: null, detail: `Relances clients ${input.enabled ? "activées" : "désactivées"}${wantSchedule ? `, e-mails automatiques à ${sendHour} h` : ""}` });
    return { success: true, scheduleError };
  }),

  /** Relances du jour, clients en attente (promesse, pause, prochaine étape) et promesses. */
  queue: permissionProcedure("customers.view").query(async ({ ctx }) => {
    const db = await requireDb();
    const settings = await reminderSettings(db, ctx.user.companyId);
    const today = todayKey();
    const queue = await computeQueue(db, ctx.user.companyId, settings, today);
    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    const recent = await db.select({ id: customerReminders.id, channel: customerReminders.channel, status: customerReminders.status, createdAt: customerReminders.createdAt }).from(customerReminders).where(companyScope(customerReminders.companyId, ctx.user.companyId)).orderBy(desc(customerReminders.createdAt)).limit(500);
    const promises = await db.select({ id: customerPaymentPromises.id, customerId: customerPaymentPromises.customerId, promisedDate: customerPaymentPromises.promisedDate, amountCents: customerPaymentPromises.amountCents, status: customerPaymentPromises.status, note: customerPaymentPromises.note, createdAt: customerPaymentPromises.createdAt, resolvedAt: customerPaymentPromises.resolvedAt, customerName: customers.name })
      .from(customerPaymentPromises).innerJoin(customers, eq(customers.id, customerPaymentPromises.customerId)).where(companyScope(customerPaymentPromises.companyId, ctx.user.companyId)).orderBy(desc(customerPaymentPromises.id)).limit(100);
    return {
      today, enabled: settings.enabled,
      due: queue.filter(entry => entry.state.due).sort((a, b) => Number(b.state.due && b.state.brokenPromise) - Number(a.state.due && a.state.brokenPromise) || (b.items[0]?.daysLate ?? 0) - (a.items[0]?.daysLate ?? 0) || b.owedCents - a.owedCents)
        .map(entry => ({ ...entry, stepLabel: entry.state.due ? (entry.state.brokenPromise ? "Promesse non tenue" : stepLabel(entry.state.step.offsetDays)) : "" })),
      waiting: queue.filter(entry => !entry.state.due && entry.state.reason !== "nothing_owed").map(entry => ({ customerId: entry.customerId, name: entry.name, owedCents: entry.owedCents, reason: entry.state.due ? "" : entry.state.reason, nextOn: entry.state.due ? null : entry.state.nextOn, lastReminder: entry.lastReminder, promise: entry.promise, pausedUntil: entry.pausedUntil }))
        .sort((a, b) => (a.nextOn ?? "9999").localeCompare(b.nextOn ?? "9999")),
      promises,
      stats: { sentWeek: recent.filter((row: any) => row.status === "sent" && row.createdAt >= weekAgo).length, failedWeek: recent.filter((row: any) => row.status === "failed" && row.createdAt >= weekAgo).length, openPromises: promises.filter((row: any) => row.status === "open").length, promisedCents: promises.filter((row: any) => row.status === "open").reduce((sum: number, row: any) => sum + row.amountCents, 0) },
    };
  }),

  /** Relance faite à la main (WhatsApp, SMS, appel, visite) : la note dans l'historique et l'étape est faite. */
  record: permissionProcedure("customers.manage").input(z.object({ customerId: z.number().int().positive(), channel: z.enum(["whatsapp", "sms", "call", "visit"]), message: z.string().max(4000).nullable().optional(), note: z.string().trim().max(500).nullable().optional() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const entry = await entryFor(db, ctx.user.companyId, input.customerId);
    await recordReminder(db, ctx.user.companyId!, entry, { channel: input.channel, message: input.message ?? null, note: input.note ?? null, userId: ctx.user.id });
    return { success: true };
  }),

  sendEmail: permissionProcedure("customers.manage").input(z.object({ customerId: z.number().int().positive(), message: z.string().trim().min(5).max(4000).optional() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    return emailReminder(db, ctx.user.companyId!, await entryFor(db, ctx.user.companyId, input.customerId), ctx.user.id, input.message);
  }),

  /** Envoie tout de suite les e-mails des relances du jour. */
  sendAllEmails: permissionProcedure("customers.manage").mutation(async ({ ctx }) => {
    const db = await requireDb();
    if (!mailerConfigured()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "L’envoi d’e-mails n’est pas configuré sur ce serveur." });
    const queue = (await computeQueue(db, ctx.user.companyId, await reminderSettings(db, ctx.user.companyId))).filter(entry => entry.state.due && entry.email && EMAIL.test(entry.email));
    let sent = 0; let failed = 0;
    for (const entry of queue) { try { await emailReminder(db, ctx.user.companyId!, entry, ctx.user.id); sent += 1; } catch { failed += 1; } }
    return { sent, failed };
  }),

  promise: permissionProcedure("customers.manage").input(z.object({ customerId: z.number().int().positive(), promisedDate: day, amountCents: z.number().int().positive().max(MAX_CENTS), note: z.string().trim().max(500).nullable().optional() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.promisedDate < todayKey()) throw new TRPCError({ code: "BAD_REQUEST", message: "La date promise doit être aujourd’hui ou plus tard." });
    const entry = await entryFor(db, ctx.user.companyId, input.customerId);
    if (input.amountCents > entry.owedCents) throw new TRPCError({ code: "BAD_REQUEST", message: `Le client ne doit que ${moneyLabel(entry.owedCents)}.` });
    return db.transaction(async (tx: Tx) => {
      await tx.update(customerPaymentPromises).set({ status: "cancelled", resolvedAt: new Date() }).where(and(companyScope(customerPaymentPromises.companyId, ctx.user.companyId), eq(customerPaymentPromises.customerId, input.customerId), eq(customerPaymentPromises.status, "open")));
      await tx.insert(customerPaymentPromises).values({ companyId: ctx.user.companyId!, customerId: input.customerId, promisedDate: input.promisedDate, amountCents: input.amountCents, owedAtPromiseCents: entry.owedCents, note: input.note || null, createdByUserId: ctx.user.id });
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Promesse de paiement", entityType: "Client", entityId: String(input.customerId), detail: `${entry.name} promet ${moneyLabel(input.amountCents)} pour le ${input.promisedDate.split("-").reverse().join("/")}` });
      return { success: true };
    });
  }),

  cancelPromise: permissionProcedure("customers.manage").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    await db.update(customerPaymentPromises).set({ status: "cancelled", resolvedAt: new Date() }).where(and(eq(customerPaymentPromises.id, input.id), companyScope(customerPaymentPromises.companyId, ctx.user.companyId), eq(customerPaymentPromises.status, "open")));
    return { success: true };
  }),

  /** Suspendre les relances d'un client jusqu'à une date, ou ne jamais le relancer. */
  pause: permissionProcedure("customers.manage").input(z.object({ customerId: z.number().int().positive(), until: day.nullable(), disabled: z.boolean() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const result = await db.update(customers).set({ remindersPausedUntil: input.until, remindersDisabled: input.disabled }).where(and(eq(customers.id, input.customerId), companyScope(customers.companyId, ctx.user.companyId)));
    if (!(result as any)[0]?.affectedRows && !(result as any).affectedRows) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
    return { success: true };
  }),

  history: permissionProcedure("customers.view").input(z.object({ customerId: z.number().int().positive().optional() }).optional()).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const filters = [companyScope(customerReminders.companyId, ctx.user.companyId)];
    if (input?.customerId) filters.push(eq(customerReminders.customerId, input.customerId));
    return db.select({ id: customerReminders.id, customerId: customerReminders.customerId, customerName: customers.name, channel: customerReminders.channel, status: customerReminders.status, stepOffset: customerReminders.stepOffset, amountCents: customerReminders.amountCents, invoiceCount: customerReminders.invoiceCount, message: customerReminders.message, note: customerReminders.note, errorMessage: customerReminders.errorMessage, automatic: customerReminders.createdByUserId, createdAt: customerReminders.createdAt })
      .from(customerReminders).innerJoin(customers, eq(customers.id, customerReminders.customerId)).where(and(...filters)).orderBy(desc(customerReminders.createdAt)).limit(150);
  }),

  /** Résumé pour la fiche client : prochaine relance, promesse en cours, pause. */
  customerStatus: permissionProcedure("customers.view").input(z.object({ customerId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const settings = await reminderSettings(db, ctx.user.companyId);
    if (!settings.enabled) return null;
    const entry = (await computeQueue(db, ctx.user.companyId, settings, todayKey(), [input.customerId]))[0] ?? null;
    const customer = (await db.select({ pausedUntil: customers.remindersPausedUntil, disabled: customers.remindersDisabled }).from(customers).where(and(eq(customers.id, input.customerId), companyScope(customers.companyId, ctx.user.companyId))).limit(1))[0];
    return { entry: entry ? { due: entry.state.due, reason: entry.state.due ? null : entry.state.reason, nextOn: entry.state.due ? null : entry.state.nextOn, stepLabel: entry.state.due ? stepLabel(entry.state.step.offsetDays) : null, promise: entry.promise, lastReminder: entry.lastReminder, message: entry.message } : null, pausedUntil: customer?.pausedUntil ?? null, disabled: Boolean(customer?.disabled) };
  }),
});
