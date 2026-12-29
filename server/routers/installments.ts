import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, customers, installmentDueItems, installmentPlans, saleItems, salePayments, saleSettings, sales } from "../../drizzle/schema";
import { randomUUID } from "node:crypto";
import { roundQty } from "@shared/quantity";
import { daysWithoutPayment, LAYAWAY_OUTCOME_LABELS, LAYAWAY_OUTCOMES, layawayRetention, parseLayawayModes, type LayawayOutcome, INSTALLMENT_FEE_MODES, INSTALLMENT_FREQUENCIES, installmentFee, MAX_INSTALLMENTS, scheduleError, scheduleProgress, type DueItem, type InstallmentFeeMode } from "@shared/installments";
import { can } from "@shared/permissions";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { moneyLabel } from "../moneyLabel";
import { assertModuleAllowed } from "../subscriptionPlan";
import { adminProcedure, permissionProcedure, protectedProcedure, router } from "../_core/trpc";
import { closeSettledPlans, creditSettings, openSales, type InstallmentInfo } from "./customerCredit";
import { recordSaleReturn } from "./transactions";
import { voucherSettings } from "./changeVouchers";

type Tx = any;
const today = () => new Date().toISOString().slice(0, 10);
const MAX_CENTS = 2_000_000_000;

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

export async function installmentSettings(db: Tx, companyId: number | null) {
  const row = (await db.select({ enabled: saleSettings.installmentsEnabled, feeMode: saleSettings.installmentFeeMode, feeValue: saleSettings.installmentFeeValue, layawayEnabled: saleSettings.layawayEnabled, layawayInactivityDays: saleSettings.layawayInactivityDays, layawayCancelModes: saleSettings.layawayCancelModes, layawayRetentionBasisPoints: saleSettings.layawayRetentionBasisPoints }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  const credit = await creditSettings(db, companyId);
  const vouchersOn = (await voucherSettings(db, companyId)).enabled;
  const chosenModes = parseLayawayModes(row?.layawayCancelModes ?? "refund,retain,voucher");
  // « Transformer en avoir » n'est proposé que si le module Avoirs est activé.
  const offered = chosenModes.filter(mode => mode !== "voucher" || vouchersOn);
  const feeMode = (INSTALLMENT_FEE_MODES as string[]).includes(row?.feeMode) ? row.feeMode as InstallmentFeeMode : "none";
  return {
    enabled: Boolean(row?.enabled) && credit.enabled, configured: Boolean(row?.enabled), creditEnabled: credit.enabled, feeMode, feeValue: Number(row?.feeValue ?? 0),
    layaway: { enabled: Boolean(row?.layawayEnabled) && credit.enabled, configured: Boolean(row?.layawayEnabled), inactivityDays: Number(row?.layawayInactivityDays ?? 30), modes: offered.length ? offered : ["refund" as LayawayOutcome], configuredModes: chosenModes, vouchersEnabled: vouchersOn, retentionBasisPoints: Number(row?.layawayRetentionBasisPoints ?? 1000) },
  };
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

  saveLayawaySettings: adminProcedure.input(z.object({ enabled: z.boolean(), inactivityDays: z.number().int().min(1).max(365), modes: z.array(z.enum(LAYAWAY_OUTCOMES as [LayawayOutcome, ...LayawayOutcome[]])).min(1).max(3), retentionBasisPoints: z.number().int().min(0).max(10_000) })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.enabled) await assertModuleAllowed(db, ctx.user.companyId, "credit");
    const row = (await db.select({ id: saleSettings.id }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
    const modes = LAYAWAY_OUTCOMES.filter(mode => input.modes.includes(mode));
    const values = { layawayEnabled: input.enabled, layawayInactivityDays: input.inactivityDays, layawayCancelModes: modes.join(","), layawayRetentionBasisPoints: input.retentionBasisPoints, updatedByUserId: ctx.user.id };
    if (row) await db.update(saleSettings).set(values).where(eq(saleSettings.id, row.id));
    else await db.insert(saleSettings).values({ companyId: ctx.user.companyId!, ...values });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Modification", entityType: "Paramètres", entityId: null, detail: `Mise de côté ${input.enabled ? "activée" : "désactivée"} · alerte après ${input.inactivityDays} j sans versement · abandon : ${modes.map(mode => LAYAWAY_OUTCOME_LABELS[mode].label.toLowerCase()).join(", ")}${modes.includes("retain") ? ` (retenue ${input.retentionBasisPoints / 100} %)` : ""}` });
    return { success: true };
  }),

  /** Échéancier d'une vente (ou ce qu'il faudrait pour en créer un). */
  forSale: permissionProcedure("customers.view").input(z.object({ saleId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const settings = await installmentSettings(db, ctx.user.companyId);
    const sale = (await db.select({ id: sales.id, customerId: sales.customerId, status: sales.status, channel: sales.channel, invoiceNumber: sales.invoiceNumber, totalCents: sales.totalCents, returnedCents: sales.returnedCents }).from(sales).where(and(eq(sales.id, input.saleId), companyScope(sales.companyId, ctx.user.companyId))).limit(1))[0];
    if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Vente introuvable." });
    const plan = (await db.select().from(installmentPlans).where(and(companyScope(installmentPlans.companyId, ctx.user.companyId), eq(installmentPlans.saleId, sale.id), inArray(installmentPlans.status, ["active", "completed"]))).orderBy(desc(installmentPlans.id)).limit(1))[0] ?? null;
    const open = sale.customerId ? (await openSales(db, ctx.user.companyId, [sale.customerId], { includeLayaway: true })).find(item => item.saleId === sale.id) ?? null : null;
    const owedCents = open?.owedCents ?? 0;
    const customer = sale.customerId ? (await db.select({ id: customers.id, name: customers.name, phone: customers.phone, creditBlocked: customers.creditBlocked }).from(customers).where(eq(customers.id, sale.customerId)).limit(1))[0] ?? null : null;
    let schedule: null | { hold: boolean; collectedAt: Date | null; daysWithoutPayment: number; mode: string; frequency: string | null; financedCents: number; feeCents: number; paidCents: number; finalDueDate: string | null; status: string; note: string | null; createdAt: Date; rows: ReturnType<typeof scheduleProgress>["rows"]; lateCents: number; next: InstallmentInfo["next"] } = null;
    if (plan) {
      const items: DueItem[] = (await db.select({ dueDate: installmentDueItems.dueDate, amountCents: installmentDueItems.amountCents }).from(installmentDueItems).where(eq(installmentDueItems.planId, plan.id)));
      const paidCents = Math.max(0, plan.financedCents - owedCents);
      const progress = scheduleProgress(items, paidCents, today());
      const freeLate = plan.mode === "free" && plan.finalDueDate && plan.finalDueDate < today() ? owedCents : 0;
      const lastPayment = (await db.select({ at: sql<Date | null>`max(${salePayments.createdAt})` }).from(salePayments).where(and(eq(salePayments.saleId, sale.id), sql`${salePayments.amountCents} > 0`, sql`${salePayments.method} <> 'credit'`)))[0]?.at;
      const lastActivity = lastPayment && new Date(lastPayment) > new Date(plan.createdAt) ? lastPayment : plan.createdAt;
      schedule = { hold: Boolean(plan.holdUntilPaid), collectedAt: plan.collectedAt ?? null, daysWithoutPayment: daysWithoutPayment(lastActivity), mode: plan.mode, frequency: plan.frequency, financedCents: plan.financedCents, feeCents: plan.feeCents, paidCents, finalDueDate: plan.finalDueDate, status: owedCents === 0 ? "completed" : plan.status, note: plan.note, createdAt: plan.createdAt, rows: progress.rows, lateCents: plan.mode === "free" ? freeLate : progress.lateCents, next: plan.mode === "free" ? (plan.finalDueDate ? { seq: 1, dueDate: plan.finalDueDate, amountCents: owedCents } : null) : progress.next };
    }
    const base = !plan && Boolean(customer) && owedCents > 0 && sale.channel !== "quote" && sale.status !== "void";
    const eligible = base && (settings.enabled || settings.layaway.enabled);
    // Versements reçus (reçus imprimables) : paiements réels de la facture, sans le moyen « Crédit ».
    const payments = await db.select({ id: salePayments.id, method: salePayments.method, amountCents: salePayments.amountCents, createdAt: salePayments.createdAt }).from(salePayments).where(and(eq(salePayments.saleId, sale.id), sql`${salePayments.method} <> 'credit'`)).orderBy(salePayments.id);
    const paidTotal = payments.reduce((sum: number, row: any) => sum + row.amountCents, 0);
    // Mise de côté : les articles gardés en magasin (fiche, reçus, bon de retrait).
    const items = plan?.holdUntilPaid ? (await db.select({ productName: saleItems.productName, quantity: saleItems.quantity, returnedQuantity: saleItems.returnedQuantity }).from(saleItems).where(eq(saleItems.saleId, sale.id))).map((row: any) => ({ name: row.productName, quantity: roundQty(Number(row.quantity) - Number(row.returnedQuantity ?? 0)) })).filter((row: any) => row.quantity > 0) : [];
    return { settings, plan: plan ? { id: plan.id } : null, schedule, owedCents, customer, eligible, canInstall: base && settings.enabled, canHold: base && settings.layaway.enabled, items, saleTotalCents: sale.totalCents - (sale.returnedCents ?? 0), payments: payments.filter((row: any) => row.amountCents > 0), paidTotalCents: paidTotal, retentionPreviewCents: layawayRetention(paidTotal, settings.layaway.retentionBasisPoints), canRefund: can(ctx.user.role as never, "sales.refund", ctx.user.permissions as never), canManage: canGrant(ctx.user as never), feePreviewCents: installmentFee(settings.feeMode, settings.feeValue, owedCents) };
  }),

  create: permissionProcedure("customers.manage").input(z.object({
    saleId: z.number().int().positive(),
    mode: z.enum(["scheduled", "free"]),
    frequency: z.enum(INSTALLMENT_FREQUENCIES as [string, ...string[]]).nullable().optional(),
    items: z.array(itemSchema).max(MAX_INSTALLMENTS).optional(),
    finalDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    applyFee: z.boolean().default(false),
    /** Mise de côté : le produit reste en magasin jusqu'au solde. */
    hold: z.boolean().default(false),
    note: z.string().trim().max(300).nullable().optional(),
  })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const settings = await installmentSettings(db, ctx.user.companyId);
    if (input.hold ? !settings.layaway.enabled : !settings.enabled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: input.hold ? "Activez la mise de côté dans Paramètres > Modules > Crédit clients." : "Activez le paiement en plusieurs fois dans Paramètres > Modules > Crédit clients." });
    return db.transaction(async (tx: Tx) => {
      const sale = (await tx.select().from(sales).where(and(eq(sales.id, input.saleId), companyScope(sales.companyId, ctx.user.companyId))).limit(1).for("update"))[0];
      if (!sale || sale.channel === "quote" || sale.status === "void") throw new TRPCError({ code: "NOT_FOUND", message: "Vente introuvable." });
      if (!sale.customerId) throw new TRPCError({ code: "BAD_REQUEST", message: "Un paiement en plusieurs fois doit être au nom d’un client : choisissez le client sur la facture." });
      const customer = (await tx.select().from(customers).where(eq(customers.id, sale.customerId)).limit(1))[0];
      if (customer?.creditBlocked && !input.hold) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Le crédit de ${customer.name} est suspendu : levez la suspension sur sa fiche avant d’échelonner.` });
      const existing = (await tx.select({ id: installmentPlans.id }).from(installmentPlans).where(and(eq(installmentPlans.saleId, sale.id), eq(installmentPlans.status, "active"))).limit(1))[0];
      if (existing) throw new TRPCError({ code: "CONFLICT", message: "Cette vente a déjà un échéancier." });
      const owed = (await openSales(tx, ctx.user.companyId, [sale.customerId], { includeLayaway: true })).find(item => item.saleId === sale.id)?.owedCents ?? 0;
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
      const [inserted] = await tx.insert(installmentPlans).values({ companyId: ctx.user.companyId!, saleId: sale.id, customerId: sale.customerId, mode: input.mode, frequency: input.mode === "scheduled" ? input.frequency ?? null : null, financedCents: financed, feeCents, finalDueDate: input.mode === "free" ? input.finalDueDate ?? null : null, status: "active", note: input.note || null, holdUntilPaid: input.hold, createdByUserId: ctx.user.id });
      const planId = Number((inserted as { insertId: number }).insertId);
      if (items.length) await tx.insert(installmentDueItems).values(items.map(item => ({ companyId: ctx.user.companyId!, planId, dueDate: item.dueDate, amountCents: item.amountCents })));
      const firstDue = input.mode === "scheduled" ? items[0]!.dueDate : input.finalDueDate ?? null;
      await tx.update(sales).set({ dueDate: firstDue }).where(eq(sales.id, sale.id));
      const detail = input.mode === "scheduled" ? `${items.length} échéance${items.length > 1 ? "s" : ""} à partir du ${items[0]!.dueDate.split("-").reverse().join("/")}` : `paiement libre${input.finalDueDate ? ` jusqu’au ${input.finalDueDate.split("-").reverse().join("/")}` : ""}`;
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: input.hold ? "Mise de côté" : "Paiement en plusieurs fois", entityType: "Vente", entityId: String(sale.id), detail: `${sale.invoiceNumber} · ${customer?.name ?? "client"} : ${moneyLabel(financed)}${feeCents ? ` dont ${moneyLabel(feeCents)} de frais` : ""}, ${detail}` });
      return { id: planId, financedCents: financed, feeCents };
    });
  }),

  /** Annule l'échéancier : la vente redevient un crédit ordinaire, les frais sont retirés s'ils n'ont pas été payés. */
  cancel: permissionProcedure("customers.manage").input(z.object({ saleId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    return db.transaction(async (tx: Tx) => {
      const plan = (await tx.select().from(installmentPlans).where(and(companyScope(installmentPlans.companyId, ctx.user.companyId), eq(installmentPlans.saleId, input.saleId), eq(installmentPlans.status, "active"))).limit(1).for("update"))[0];
      if (!plan) throw new TRPCError({ code: "NOT_FOUND", message: "Aucun échéancier en cours sur cette vente." });
      if (plan.holdUntilPaid) throw new TRPCError({ code: "BAD_REQUEST", message: "Une mise de côté se termine par la remise du produit ou par l’abandon du client." });
      const sale = (await tx.select().from(sales).where(eq(sales.id, plan.saleId)).limit(1).for("update"))[0];
      const owed = (await openSales(tx, ctx.user.companyId, [plan.customerId], { includeLayaway: true })).find(item => item.saleId === plan.saleId)?.owedCents ?? 0;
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

  /** Mise de côté soldée : le produit est remis au client (bon de retrait). */
  handOver: permissionProcedure("sales.create").input(z.object({ saleId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    return db.transaction(async (tx: Tx) => {
      const plan = (await tx.select().from(installmentPlans).where(and(companyScope(installmentPlans.companyId, ctx.user.companyId), eq(installmentPlans.saleId, input.saleId), eq(installmentPlans.holdUntilPaid, true), inArray(installmentPlans.status, ["active", "completed"]))).limit(1).for("update"))[0];
      if (!plan) throw new TRPCError({ code: "NOT_FOUND", message: "Aucune mise de côté sur cette vente." });
      if (plan.collectedAt) throw new TRPCError({ code: "CONFLICT", message: "Le produit a déjà été remis au client." });
      const owed = (await openSales(tx, ctx.user.companyId, [plan.customerId], { includeLayaway: true })).find(item => item.saleId === plan.saleId)?.owedCents ?? 0;
      if (owed > 0) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Le produit se remet au solde : il reste ${moneyLabel(owed)} à payer.` });
      const sale = (await tx.select({ invoiceNumber: sales.invoiceNumber, status: sales.status }).from(sales).where(eq(sales.id, plan.saleId)).limit(1))[0];
      if (!sale || sale.status === "void") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette vente a été annulée." });
      const at = new Date();
      await tx.update(installmentPlans).set({ status: "completed", collectedAt: at, collectedByUserId: ctx.user.id }).where(eq(installmentPlans.id, plan.id));
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Produit remis", entityType: "Vente", entityId: String(plan.saleId), detail: `${sale.invoiceNumber} : mise de côté soldée, produit remis au client` });
      return { collectedAt: at };
    });
  }),

  /**
   * Abandon d'une mise de côté : le produit revient en stock, la facture est annulée par un avoir, et les versements sont
   * remboursés en entier, remboursés avec retenue (la retenue reste acquise) ou transformés en avoir client.
   */
  abandon: permissionProcedure("sales.refund").input(z.object({ saleId: z.number().int().positive(), outcome: z.enum(LAYAWAY_OUTCOMES as [LayawayOutcome, ...LayawayOutcome[]]), method: z.enum(["cash", "card", "mobile_money", "bank_transfer"]).default("cash"), reason: z.string().trim().max(300).nullable().optional() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const settings = await installmentSettings(db, ctx.user.companyId);
    if (!settings.layaway.modes.includes(input.outcome)) throw new TRPCError({ code: "BAD_REQUEST", message: "Cette option d’abandon n’est pas proposée par l’entreprise." });
    return db.transaction(async (tx: Tx) => {
      const plan = (await tx.select().from(installmentPlans).where(and(companyScope(installmentPlans.companyId, ctx.user.companyId), eq(installmentPlans.saleId, input.saleId), eq(installmentPlans.holdUntilPaid, true), inArray(installmentPlans.status, ["active", "completed"]))).limit(1).for("update"))[0];
      if (!plan) throw new TRPCError({ code: "NOT_FOUND", message: "Aucune mise de côté en cours sur cette vente." });
      if (plan.collectedAt) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Le produit a déjà été remis : faites un retour depuis la facture." });
      const sale = (await tx.select().from(sales).where(and(eq(sales.id, plan.saleId), companyScope(sales.companyId, ctx.user.companyId))).limit(1))[0];
      if (!sale || sale.status === "void") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette vente est déjà annulée." });
      const payments = await tx.select({ method: salePayments.method, amountCents: salePayments.amountCents }).from(salePayments).where(eq(salePayments.saleId, sale.id));
      const paidCents = Math.max(0, payments.filter((row: any) => row.method !== "credit").reduce((sum: number, row: any) => sum + row.amountCents, 0));
      const creditCents = Math.max(0, payments.filter((row: any) => row.method === "credit").reduce((sum: number, row: any) => sum + row.amountCents, 0));
      const retainedCents = input.outcome === "retain" ? layawayRetention(paidCents, settings.layaway.retentionBasisPoints) : 0;
      const refundCents = paidCents - retainedCents;
      const items = await tx.select().from(saleItems).where(eq(saleItems.saleId, sale.id));
      const lines = items.map((item: any) => ({ saleItemId: item.id, quantity: roundQty(Number(item.quantity) - Number(item.returnedQuantity ?? 0)), restock: true })).filter((line: any) => line.quantity > 0);
      if (!lines.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Aucun article à remettre en stock sur cette vente." });
      const keepActive = retainedCents > 0;
      const reason = [`Abandon de la mise de côté (${LAYAWAY_OUTCOME_LABELS[input.outcome].label.toLowerCase()})`, input.reason?.trim()].filter(Boolean).join(" : ");
      const result = await recordSaleReturn(tx, ctx.user, { saleId: sale.id, requestKey: `layaway-${randomUUID()}`, lines, method: input.outcome === "voucher" ? "voucher" : input.method, reason }, {
        refundCents,
        // Retenue : la facture reste pour ce montant (chiffre d'affaires acquis), le reste est annulé par l'avoir.
        valueCents: Math.max(0, sale.totalCents - (sale.returnedCents ?? 0) - retainedCents),
        amountPaidAfterCents: keepActive ? retainedCents : Math.max(0, sale.amountPaidCents - refundCents),
        keepActive,
      });
      // Le crédit restant (moyen « Crédit ») est soldé : rien n'est plus dû.
      if (keepActive && creditCents > 0) await tx.insert(salePayments).values({ saleId: sale.id, method: "credit", amountCents: -creditCents, createdByUserId: ctx.user.id });
      await tx.update(installmentPlans).set({ status: "cancelled", cancelOutcome: input.outcome, retainedCents }).where(eq(installmentPlans.id, plan.id));
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Abandon de mise de côté", entityType: "Vente", entityId: String(sale.id), detail: `${sale.invoiceNumber} : versé ${moneyLabel(paidCents)}${retainedCents ? `, retenue ${moneyLabel(retainedCents)}` : ""}, ${input.outcome === "voucher" ? `avoir ${result.voucher?.code ?? ""} de` : "remboursé"} ${moneyLabel(refundCents)} · articles remis en stock` });
      return { paidCents, retainedCents, refundCents, creditNoteNumber: result.creditNoteNumber, voucher: result.voucher };
    });
  }),

  /** Ventes en cours de paiement échelonné et mises de côté (y compris soldées, à remettre) : retards d'abord. */
  list: permissionProcedure("customers.view").query(async ({ ctx }) => {
    const db = await requireDb();
    await closeSettledPlans(db, ctx.user.companyId);
    return planRows(db, ctx.user.companyId);
  }),
});

/** Échéanciers en cours et mises de côté soldées non remises, avec avancement et jours sans versement. */
export type PlanRow = { saleId: number; invoiceNumber: string; customerId: number; customerName: string; customerPhone: string | null; hold: boolean; ready: boolean; owedCents: number; financedCents: number; paidCents: number; daysWithoutPayment: number; mode: string; count: number; paidCount: number; lateCents: number; next: InstallmentInfo["next"]; finalDueDate: string | null };
async function planRows(db: Tx, companyId: number | null): Promise<PlanRow[]> {
  const plans = await db.select({ saleId: installmentPlans.saleId, customerId: installmentPlans.customerId, financedCents: installmentPlans.financedCents, createdAt: installmentPlans.createdAt, status: installmentPlans.status, hold: installmentPlans.holdUntilPaid })
    .from(installmentPlans).where(and(companyScope(installmentPlans.companyId, companyId), sql`(${installmentPlans.status} = 'active' or (${installmentPlans.status} = 'completed' and ${installmentPlans.holdUntilPaid} = true and ${installmentPlans.collectedAt} is null))`));
  if (!plans.length) return [];
  const open = (await openSales(db, companyId, Array.from(new Set(plans.map((plan: any) => plan.customerId))), { includeLayaway: true }));
  const names = new Map<number, { name: string; phone: string | null }>((await db.select({ id: customers.id, name: customers.name, phone: customers.phone }).from(customers).where(inArray(customers.id, plans.map((plan: any) => plan.customerId)))).map((row: any) => [row.id, { name: row.name, phone: row.phone }]));
  const saleIds = plans.map((plan: any) => plan.saleId);
  const saleRows = new Map<number, { invoiceNumber: string; netCents: number }>((await db.select({ id: sales.id, invoiceNumber: sales.invoiceNumber, totalCents: sales.totalCents, returnedCents: sales.returnedCents }).from(sales).where(inArray(sales.id, saleIds))).map((row: any) => [row.id, { invoiceNumber: row.invoiceNumber, netCents: row.totalCents - (row.returnedCents ?? 0) }]));
  const lastPayments = new Map<number, Date>((await db.select({ saleId: salePayments.saleId, at: sql<Date>`max(${salePayments.createdAt})` }).from(salePayments).where(and(inArray(salePayments.saleId, saleIds), sql`${salePayments.amountCents} > 0`, sql`${salePayments.method} <> 'credit'`)).groupBy(salePayments.saleId)).map((row: any) => [row.saleId, new Date(row.at)]));
  return (plans as any[]).map((plan: any): PlanRow => {
    const item = open.find(row => row.saleId === plan.saleId);
    const info = item?.installment;
    const owedCents = item?.owedCents ?? 0;
    const last = lastPayments.get(plan.saleId);
    const lastActivity = last && last > new Date(plan.createdAt) ? last : new Date(plan.createdAt);
    // Mise de côté : prix bloqué = toute la facture (l'acompte versé avant compte dans le versé).
    const total = plan.hold ? saleRows.get(plan.saleId)?.netCents ?? plan.financedCents : plan.financedCents;
    return {
      saleId: plan.saleId, invoiceNumber: saleRows.get(plan.saleId)?.invoiceNumber ?? "", customerId: plan.customerId, customerName: names.get(plan.customerId)?.name ?? "Client", customerPhone: names.get(plan.customerId)?.phone ?? null,
      hold: Boolean(plan.hold), ready: Boolean(plan.hold) && owedCents === 0, owedCents, financedCents: total, paidCents: Math.max(0, total - owedCents), daysWithoutPayment: daysWithoutPayment(lastActivity),
      mode: info?.mode ?? "free", count: info?.count ?? 0, paidCount: info?.paidCount ?? 0, lateCents: info?.lateCents ?? 0, next: owedCents ? info?.next ?? null : null, finalDueDate: info?.finalDueDate ?? null,
    };
  }).filter(row => row.owedCents > 0 || row.ready)
    .sort((a, b) => Number(b.ready) - Number(a.ready) || b.lateCents - a.lateCents || (a.next?.dueDate ?? "9999").localeCompare(b.next?.dueDate ?? "9999"));
}

/** Cloche : échéances du jour et en retard, mises de côté prêtes à remettre ou sans versement depuis trop longtemps. */
export async function installmentNotifications(db: Tx, companyId: number | null) {
  const settings = await installmentSettings(db, companyId);
  if (!settings.enabled && !settings.layaway.enabled) return [];
  await closeSettledPlans(db, companyId);
  const rows = await planRows(db, companyId);
  if (!rows.length) return [];
  const day = today();
  const at = `${day}T08:00:00.000Z`;
  const list: Array<{ key: string; title: string; detail: string; tone: "rose" | "amber" | "violet"; path: string; at: string }> = [];
  const late = rows.filter(row => row.lateCents > 0);
  const dueToday = rows.filter(row => !row.lateCents && row.next?.dueDate === day);
  if (late.length || dueToday.length) {
    const lateCents = late.reduce((sum, row) => sum + row.lateCents, 0);
    const todayCents = dueToday.reduce((sum, row) => sum + (row.next?.amountCents ?? 0), 0);
    const parts = [late.length ? `${late.length} en retard (${moneyLabel(lateCents)})` : "", dueToday.length ? `${dueToday.length} à encaisser aujourd’hui (${moneyLabel(todayCents)})` : ""].filter(Boolean);
    list.push({ key: `installments:${day}:${late.length}:${dueToday.length}`, title: late.length ? "Échéances de paiement en retard" : "Échéances à encaisser aujourd’hui", detail: `Paiement en plusieurs fois : ${parts.join(", ")}.`, tone: late.length ? "rose" : "amber", path: "/creances?onglet=echeanciers", at });
  }
  const ready = rows.filter(row => row.ready);
  if (ready.length) list.push({ key: `layaway:ready:${ready.map(row => row.saleId).join(".")}`, title: "Produits mis de côté à remettre", detail: ready.length === 1 ? `${ready[0]!.customerName} a tout payé (${ready[0]!.invoiceNumber}) : remettez-lui son produit.` : `${ready.length} clients ont tout payé : remettez-leur leurs produits.`, tone: "violet", path: ready.length === 1 ? `/factures/${ready[0]!.saleId}` : "/creances?onglet=echeanciers", at });
  const idle = rows.filter(row => row.hold && !row.ready && row.daysWithoutPayment >= settings.layaway.inactivityDays);
  if (idle.length) list.push({ key: `layaway:idle:${day}:${idle.length}`, title: "Mises de côté sans versement", detail: idle.length === 1 ? `${idle[0]!.customerName} n’a rien versé depuis ${idle[0]!.daysWithoutPayment} jours (${idle[0]!.invoiceNumber}).` : `${idle.length} clients n’ont rien versé depuis ${settings.layaway.inactivityDays} jours ou plus.`, tone: "amber", path: idle.length === 1 ? `/factures/${idle[0]!.saleId}` : "/creances?onglet=echeanciers", at });
  return list;
}
