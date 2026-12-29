import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, customers, installmentDueItems, installmentPlans, saleSettings, sales } from "../../drizzle/schema";
import { INSTALLMENT_FEE_MODES, INSTALLMENT_FREQUENCIES, installmentFee, MAX_INSTALLMENTS, scheduleError, scheduleProgress, type DueItem, type InstallmentFeeMode } from "@shared/installments";
import { can } from "@shared/permissions";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { moneyLabel } from "../moneyLabel";
import { assertModuleAllowed } from "../subscriptionPlan";
import { adminProcedure, permissionProcedure, protectedProcedure, router } from "../_core/trpc";
import { closeSettledPlans, creditSettings, openSales, type InstallmentInfo } from "./customerCredit";

type Tx = any;
const today = () => new Date().toISOString().slice(0, 10);
const MAX_CENTS = 2_000_000_000;

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

export async function installmentSettings(db: Tx, companyId: number | null) {
  const row = (await db.select({ enabled: saleSettings.installmentsEnabled, feeMode: saleSettings.installmentFeeMode, feeValue: saleSettings.installmentFeeValue }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  const credit = await creditSettings(db, companyId);
  const feeMode = (INSTALLMENT_FEE_MODES as string[]).includes(row?.feeMode) ? row.feeMode as InstallmentFeeMode : "none";
  return { enabled: Boolean(row?.enabled) && credit.enabled, configured: Boolean(row?.enabled), creditEnabled: credit.enabled, feeMode, feeValue: Number(row?.feeValue ?? 0) };
}

function canGrant(user: { role?: string | null; permissions?: readonly string[] | null }) {
  return can(user.role as never, "customers.manage", user.permissions as never);
}

const itemSchema = z.object({ dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), amountCents: z.number().int().positive().max(MAX_CENTS) });

export const installmentsRouter = router({
  settings: protectedProcedure.query(async ({ ctx }) => installmentSettings(await requireDb(), ctx.user.companyId)),
  saveSettings: adminProcedure.input(z.object({ enabled: z.boolean(), feeMode: z.enum(INSTALLMENT_FEE_MODES as [InstallmentFeeMode, ...InstallmentFeeMode[]]), feeValue: z.number().int().min(0).max(MAX_CENTS) })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.enabled) await assertModuleAllowed(db, ctx.user.companyId, "credit");
    if (input.feeMode === "percent" && input.feeValue > 10_000) throw new TRPCError({ code: "BAD_REQUEST", message: "Les frais ne peuvent pas dépasser 100 %." });
    const row = (await db.select({ id: saleSettings.id }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
    const values = { installmentsEnabled: input.enabled, installmentFeeMode: input.feeMode, installmentFeeValue: input.feeMode === "none" ? 0 : input.feeValue, updatedByUserId: ctx.user.id };
    if (row) await db.update(saleSettings).set(values).where(eq(saleSettings.id, row.id));
    else await db.insert(saleSettings).values({ companyId: ctx.user.companyId!, ...values });
    const fee = input.feeMode === "percent" ? `frais ${input.feeValue / 100} %` : input.feeMode === "fixed" ? `frais ${moneyLabel(input.feeValue)}` : "sans frais";
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Modification", entityType: "Paramètres", entityId: null, detail: `Paiement en plusieurs fois ${input.enabled ? "activé" : "désactivé"} · ${fee}` });
    return { success: true };
  }),

  /** Échéancier d'une vente (ou ce qu'il faudrait pour en créer un). */
  forSale: permissionProcedure("customers.view").input(z.object({ saleId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const settings = await installmentSettings(db, ctx.user.companyId);
    const sale = (await db.select({ id: sales.id, customerId: sales.customerId, status: sales.status, channel: sales.channel, invoiceNumber: sales.invoiceNumber }).from(sales).where(and(eq(sales.id, input.saleId), companyScope(sales.companyId, ctx.user.companyId))).limit(1))[0];
    if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Vente introuvable." });
    const plan = (await db.select().from(installmentPlans).where(and(companyScope(installmentPlans.companyId, ctx.user.companyId), eq(installmentPlans.saleId, sale.id), inArray(installmentPlans.status, ["active", "completed"]))).orderBy(desc(installmentPlans.id)).limit(1))[0] ?? null;
    const open = sale.customerId ? (await openSales(db, ctx.user.companyId, [sale.customerId])).find(item => item.saleId === sale.id) ?? null : null;
    const owedCents = open?.owedCents ?? 0;
    const customer = sale.customerId ? (await db.select({ id: customers.id, name: customers.name, phone: customers.phone, creditBlocked: customers.creditBlocked }).from(customers).where(eq(customers.id, sale.customerId)).limit(1))[0] ?? null : null;
    let schedule: null | { mode: string; frequency: string | null; financedCents: number; feeCents: number; paidCents: number; finalDueDate: string | null; status: string; note: string | null; createdAt: Date; rows: ReturnType<typeof scheduleProgress>["rows"]; lateCents: number; next: InstallmentInfo["next"] } = null;
    if (plan) {
      const items: DueItem[] = (await db.select({ dueDate: installmentDueItems.dueDate, amountCents: installmentDueItems.amountCents }).from(installmentDueItems).where(eq(installmentDueItems.planId, plan.id)));
      const paidCents = Math.max(0, plan.financedCents - owedCents);
      const progress = scheduleProgress(items, paidCents, today());
      const freeLate = plan.mode === "free" && plan.finalDueDate && plan.finalDueDate < today() ? owedCents : 0;
      schedule = { mode: plan.mode, frequency: plan.frequency, financedCents: plan.financedCents, feeCents: plan.feeCents, paidCents, finalDueDate: plan.finalDueDate, status: owedCents === 0 ? "completed" : plan.status, note: plan.note, createdAt: plan.createdAt, rows: progress.rows, lateCents: plan.mode === "free" ? freeLate : progress.lateCents, next: plan.mode === "free" ? (plan.finalDueDate ? { seq: 1, dueDate: plan.finalDueDate, amountCents: owedCents } : null) : progress.next };
    }
    const eligible = settings.enabled && !plan && Boolean(customer) && owedCents > 0 && sale.channel !== "quote" && sale.status !== "void";
    return { settings, plan: plan ? { id: plan.id } : null, schedule, owedCents, customer, eligible, canManage: canGrant(ctx.user as never), feePreviewCents: installmentFee(settings.feeMode, settings.feeValue, owedCents) };
  }),

  create: permissionProcedure("customers.manage").input(z.object({
    saleId: z.number().int().positive(),
    mode: z.enum(["scheduled", "free"]),
    frequency: z.enum(INSTALLMENT_FREQUENCIES as [string, ...string[]]).nullable().optional(),
    items: z.array(itemSchema).max(MAX_INSTALLMENTS).optional(),
    finalDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    applyFee: z.boolean().default(false),
    note: z.string().trim().max(300).nullable().optional(),
  })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const settings = await installmentSettings(db, ctx.user.companyId);
    if (!settings.enabled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Activez le paiement en plusieurs fois dans Paramètres > Modules > Crédit clients." });
    return db.transaction(async (tx: Tx) => {
      const sale = (await tx.select().from(sales).where(and(eq(sales.id, input.saleId), companyScope(sales.companyId, ctx.user.companyId))).limit(1).for("update"))[0];
      if (!sale || sale.channel === "quote" || sale.status === "void") throw new TRPCError({ code: "NOT_FOUND", message: "Vente introuvable." });
      if (!sale.customerId) throw new TRPCError({ code: "BAD_REQUEST", message: "Un paiement en plusieurs fois doit être au nom d’un client : choisissez le client sur la facture." });
      const customer = (await tx.select().from(customers).where(eq(customers.id, sale.customerId)).limit(1))[0];
      if (customer?.creditBlocked) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Le crédit de ${customer.name} est suspendu : levez la suspension sur sa fiche avant d’échelonner.` });
      const existing = (await tx.select({ id: installmentPlans.id }).from(installmentPlans).where(and(eq(installmentPlans.saleId, sale.id), eq(installmentPlans.status, "active"))).limit(1))[0];
      if (existing) throw new TRPCError({ code: "CONFLICT", message: "Cette vente a déjà un échéancier." });
      const owed = (await openSales(tx, ctx.user.companyId, [sale.customerId])).find(item => item.saleId === sale.id)?.owedCents ?? 0;
      if (owed <= 0) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette vente est déjà réglée." });
      const feeCents = input.applyFee ? installmentFee(settings.feeMode, settings.feeValue, owed) : 0;
      const financed = owed + feeCents;
      const day = today();
      let items: DueItem[] = [];
      if (input.mode === "scheduled") {
        items = (input.items ?? []).map(item => ({ dueDate: item.dueDate, amountCents: item.amountCents })).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
        const error = scheduleError(items, financed, day);
        if (error) throw new TRPCError({ code: "BAD_REQUEST", message: `${error} Reste à payer : ${moneyLabel(financed)}.` });
      } else if (input.finalDueDate && input.finalDueDate < day) throw new TRPCError({ code: "BAD_REQUEST", message: "La date limite ne peut pas être dans le passé." });
      if (feeCents > 0) {
        await tx.update(sales).set({ totalCents: sale.totalCents + feeCents, installmentFeeCents: (sale.installmentFeeCents ?? 0) + feeCents, netProfitCents: sale.netProfitCents + feeCents, status: sale.status === "paid" ? "partial" : sale.status }).where(eq(sales.id, sale.id));
      }
      const [inserted] = await tx.insert(installmentPlans).values({ companyId: ctx.user.companyId!, saleId: sale.id, customerId: sale.customerId, mode: input.mode, frequency: input.mode === "scheduled" ? input.frequency ?? null : null, financedCents: financed, feeCents, finalDueDate: input.mode === "free" ? input.finalDueDate ?? null : null, status: "active", note: input.note || null, createdByUserId: ctx.user.id });
      const planId = Number((inserted as { insertId: number }).insertId);
      if (items.length) await tx.insert(installmentDueItems).values(items.map(item => ({ companyId: ctx.user.companyId!, planId, dueDate: item.dueDate, amountCents: item.amountCents })));
      const firstDue = input.mode === "scheduled" ? items[0]!.dueDate : input.finalDueDate ?? null;
      await tx.update(sales).set({ dueDate: firstDue }).where(eq(sales.id, sale.id));
      const detail = input.mode === "scheduled" ? `${items.length} échéance${items.length > 1 ? "s" : ""} à partir du ${items[0]!.dueDate.split("-").reverse().join("/")}` : `paiement libre${input.finalDueDate ? ` jusqu’au ${input.finalDueDate.split("-").reverse().join("/")}` : ""}`;
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Paiement en plusieurs fois", entityType: "Vente", entityId: String(sale.id), detail: `${sale.invoiceNumber} · ${customer?.name ?? "client"} : ${moneyLabel(financed)}${feeCents ? ` dont ${moneyLabel(feeCents)} de frais` : ""}, ${detail}` });
      return { id: planId, financedCents: financed, feeCents };
    });
  }),

  /** Annule l'échéancier : la vente redevient un crédit ordinaire, les frais sont retirés s'ils n'ont pas été payés. */
  cancel: permissionProcedure("customers.manage").input(z.object({ saleId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    return db.transaction(async (tx: Tx) => {
      const plan = (await tx.select().from(installmentPlans).where(and(companyScope(installmentPlans.companyId, ctx.user.companyId), eq(installmentPlans.saleId, input.saleId), eq(installmentPlans.status, "active"))).limit(1).for("update"))[0];
      if (!plan) throw new TRPCError({ code: "NOT_FOUND", message: "Aucun échéancier en cours sur cette vente." });
      const sale = (await tx.select().from(sales).where(eq(sales.id, plan.saleId)).limit(1).for("update"))[0];
      const owed = (await openSales(tx, ctx.user.companyId, [plan.customerId])).find(item => item.saleId === plan.saleId)?.owedCents ?? 0;
      if (plan.feeCents > 0) {
        if (owed < plan.feeCents) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Les frais de paiement échelonné sont déjà en partie réglés : l’échéancier ne peut plus être annulé." });
        const total = sale.totalCents - plan.feeCents;
        await tx.update(sales).set({ totalCents: total, installmentFeeCents: Math.max(0, (sale.installmentFeeCents ?? 0) - plan.feeCents), netProfitCents: sale.netProfitCents - plan.feeCents, status: owed - plan.feeCents <= 0 && sale.amountPaidCents >= total ? "paid" : sale.status }).where(eq(sales.id, sale.id));
      }
      await tx.update(installmentPlans).set({ status: "cancelled" }).where(eq(installmentPlans.id, plan.id));
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Échéancier annulé", entityType: "Vente", entityId: String(plan.saleId), detail: `${sale.invoiceNumber} : paiement en plusieurs fois annulé${plan.feeCents ? `, frais de ${moneyLabel(plan.feeCents)} retirés` : ""}` });
      return { success: true };
    });
  }),

  /** Ventes en cours de paiement échelonné : retards d'abord, puis prochaine échéance. */
  list: permissionProcedure("customers.view").query(async ({ ctx }) => {
    const db = await requireDb();
    await closeSettledPlans(db, ctx.user.companyId);
    const plans = await db.select({ saleId: installmentPlans.saleId, customerId: installmentPlans.customerId, financedCents: installmentPlans.financedCents, createdAt: installmentPlans.createdAt }).from(installmentPlans).where(and(companyScope(installmentPlans.companyId, ctx.user.companyId), eq(installmentPlans.status, "active")));
    if (!plans.length) return [];
    const open = (await openSales(db, ctx.user.companyId, Array.from(new Set(plans.map((plan: any) => plan.customerId))))).filter(item => plans.some((plan: any) => plan.saleId === item.saleId));
    const names = new Map<number, { name: string; phone: string | null }>((await db.select({ id: customers.id, name: customers.name, phone: customers.phone }).from(customers).where(inArray(customers.id, plans.map((plan: any) => plan.customerId)))).map((row: any) => [row.id, { name: row.name, phone: row.phone }]));
    return open.map(item => {
      const info = item.installment!;
      const plan = plans.find((row: any) => row.saleId === item.saleId)!;
      return { saleId: item.saleId, invoiceNumber: item.invoiceNumber, customerId: item.customerId, customerName: names.get(item.customerId)?.name ?? "Client", customerPhone: names.get(item.customerId)?.phone ?? null, owedCents: item.owedCents, financedCents: plan.financedCents, paidCents: Math.max(0, plan.financedCents - item.owedCents), ...info };
    }).filter(item => item.planId).sort((a, b) => b.lateCents - a.lateCents || (a.next?.dueDate ?? "9999").localeCompare(b.next?.dueDate ?? "9999"));
  }),
});

/** Cloche : échéances du jour et en retard (au plus 5 ventes nommées). */
export async function installmentNotifications(db: Tx, companyId: number | null) {
  const settings = await installmentSettings(db, companyId);
  if (!settings.enabled) return [];
  const plans = await db.select({ saleId: installmentPlans.saleId, customerId: installmentPlans.customerId }).from(installmentPlans).where(and(companyScope(installmentPlans.companyId, companyId), eq(installmentPlans.status, "active")));
  if (!plans.length) return [];
  const open = (await openSales(db, companyId, Array.from(new Set(plans.map((plan: any) => plan.customerId))))).filter(item => item.installment);
  const day = today();
  const late = open.filter(item => item.installment!.lateCents > 0);
  const dueToday = open.filter(item => !item.installment!.lateCents && item.installment!.next?.dueDate === day);
  if (!late.length && !dueToday.length) return [];
  const lateCents = late.reduce((sum, item) => sum + item.installment!.lateCents, 0);
  const todayCents = dueToday.reduce((sum, item) => sum + (item.installment!.next?.amountCents ?? 0), 0);
  const parts = [late.length ? `${late.length} en retard (${moneyLabel(lateCents)})` : "", dueToday.length ? `${dueToday.length} à encaisser aujourd’hui (${moneyLabel(todayCents)})` : ""].filter(Boolean);
  return [{ key: `installments:${day}:${late.length}:${dueToday.length}`, title: late.length ? "Échéances de paiement en retard" : "Échéances à encaisser aujourd’hui", detail: `Paiement en plusieurs fois : ${parts.join(", ")}.`, tone: late.length ? "rose" as const : "amber" as const, path: "/creances?onglet=echeanciers", at: `${day}T08:00:00.000Z` }];
}
