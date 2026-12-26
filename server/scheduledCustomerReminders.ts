import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { eq } from "drizzle-orm";
import { customerReminderSettings } from "../drizzle/schema";
import { getDb } from "./db";
import { dailyPeriodKey, runObservedAutomation } from "./automationMonitoring";
import { processAutomaticReminders } from "./routers/customerReminders";
import { sdk } from "./_core/sdk";
import { withCompanyCurrency } from "./companyCurrency";

/** Appel quotidien de la tâche planifiée : relances par e-mail de l'entreprise liée à la tâche. */
export async function runScheduledCustomerReminders(req: Request, res: Response) {
  let caller;
  try { caller = await sdk.authenticateRequest(req); } catch { return res.status(401).json({ error: "unauthorized" }); }
  if (!caller.isCron || !caller.taskUid) return res.status(403).json({ error: "cron-only" });
  const correlationId = randomUUID();
  try {
    const db = await getDb();
    if (!db) return res.status(503).json({ error: "service-unavailable", correlationId });
    const settings = (await db.select().from(customerReminderSettings).where(eq(customerReminderSettings.scheduleCronTaskUid, caller.taskUid)).limit(1))[0];
    if (!settings || !settings.enabled || !settings.emailAutomatic) return res.json({ ok: true, skipped: "inactive-or-orphan" });
    const now = new Date();
    const observed = await runObservedAutomation({ db, companyId: settings.companyId, jobType: "customer_reminders", periodKey: dailyPeriodKey(now), correlationId, execute: () => withCompanyCurrency(db, settings.companyId, () => processAutomaticReminders(db, settings.companyId)) });
    if (observed.status === "skipped") return res.json({ ok: true, skipped: "duplicate-period", correlationId });
    return res.json({ ok: true, ...observed.value, correlationId });
  } catch (error) {
    console.error("[ScheduledCustomerReminders] execution failed", { correlationId, error });
    return res.status(500).json({ error: "customer-reminders-failed", correlationId });
  }
}
