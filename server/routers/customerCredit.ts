import { TRPCError } from "@trpc/server";
import { assertModuleAllowed } from "../subscriptionPlan";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, customerPayments, customerPrices, customers, installmentDueItems, installmentPlans, products, salePayments, saleSettings, sales, users } from "../../drizzle/schema";
import { scheduleProgress, type DueItem } from "@shared/installments";
import { agingBuckets, allocatePayment, creditRefusal, dueDateFrom, overdueDays, saleOwedCents, settlementOrder } from "@shared/customerCredit";
import { can } from "@shared/permissions";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { moneyLabel } from "../moneyLabel";
import { assertSellerWarehouseAccess } from "../sellerWarehouseAccess";
import { adminProcedure, permissionProcedure, protectedProcedure, router } from "../_core/trpc";
import { syncLoyalty } from "./promotions";
import { getEffectivePlan } from "../subscriptionPlan";

type Tx = any;
type Actor = { id: number; companyId: number | null; role?: string | null; permissions?: readonly string[] | null };
const MAX_CENTS = 2_000_000_000;
const today = () => new Date().toISOString().slice(0, 10);

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

export async function creditSettings(db: Tx, companyId: number | null) {
  const row = (await db.select({ enabled: saleSettings.customerCreditEnabled, defaultPaymentTermDays: saleSettings.defaultPaymentTermDays, blockCreditWhenOverdue: saleSettings.blockCreditWhenOverdue }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  return { enabled: Boolean(row?.enabled), defaultPaymentTermDays: Number(row?.defaultPaymentTermDays ?? 30), blockCreditWhenOverdue: Boolean(row?.blockCreditWhenOverdue) };
}

/** Plafond, délai et suspension : réservés à l'administrateur et au gérant (ou rôle personnalisé avec clients + prix). */
function canSetTerms(actor: Actor) {
  if (actor.role === "admin" || actor.role === "manager") return true;
  return actor.role === "custom" && can(actor.role, "customers.manage", actor.permissions) && can(actor.role, "catalog.price", actor.permissions);
}

export type OpenSale = { saleId: number; customerId: number; invoiceNumber: string; createdAt: Date; dueDate: string | null; totalCents: number; owedCents: number; creditPaidCents: number; balanceCents: number; status: string; /** Vente à tempérament : avancement de l’échéancier. */ installment?: InstallmentInfo };

export type InstallmentInfo = { /** Mise de côté : pas une dette (le client peut abandonner), exclue des créances. */ hold: boolean; planId: number; mode: string; count: number; paidCount: number; lateCents: number; lateCount: number; next: { seq: number; dueDate: string; amountCents: number } | null; finalDueDate: string | null };

/** Échéanciers actifs des ventes données, avec leur avancement (ce qui a été versé = montant financé − reste dû). */
export async function installmentInfo(db: Tx, companyId: number | null, open: Array<Pick<OpenSale, "saleId" | "owedCents">>): Promise<Map<number, InstallmentInfo>> {
  const result = new Map<number, InstallmentInfo>();
  if (!open.length) return result;
  const plans = await db.select().from(installmentPlans).where(and(companyScope(installmentPlans.companyId, companyId), eq(installmentPlans.status, "active"), inArray(installmentPlans.saleId, open.map(item => item.saleId))));
  if (!plans.length) return result;
  const items = await db.select().from(installmentDueItems).where(inArray(installmentDueItems.planId, plans.map((plan: any) => plan.id)));
  const day = today();
  for (const plan of plans) {
    const sale = open.find(item => item.saleId === plan.saleId);
    if (!sale) continue;
    const paid = Math.max(0, plan.financedCents - sale.owedCents);
    if (plan.mode === "free") {
      const late = plan.finalDueDate && plan.finalDueDate < day ? sale.owedCents : 0;
      result.set(plan.saleId, { hold: Boolean(plan.holdUntilPaid), planId: plan.id, mode: "free", count: 0, paidCount: 0, lateCents: late, lateCount: late ? 1 : 0, next: plan.finalDueDate ? { seq: 1, dueDate: plan.finalDueDate, amountCents: sale.owedCents } : null, finalDueDate: plan.finalDueDate });
      continue;
    }
    const own: DueItem[] = items.filter((item: any) => item.planId === plan.id).map((item: any) => ({ dueDate: item.dueDate, amountCents: item.amountCents }));
    const progress = scheduleProgress(own, paid, day);
    result.set(plan.saleId, { hold: Boolean(plan.holdUntilPaid), planId: plan.id, mode: "scheduled", count: own.length, paidCount: progress.paidCount, lateCents: progress.lateCents, lateCount: progress.lateCount, next: progress.next, finalDueDate: null });
  }
  return result;
}


/** Ventes encore dues (solde non encaissé ou réglé « à crédit ») des clients donnés, ou de tous les clients. */
export async function openSales(db: Tx, companyId: number | null, customerIds?: number[], options: { includeLayaway?: boolean } = {}): Promise<OpenSale[]> {
  if (customerIds && !customerIds.length) return [];
  const customerFilter = customerIds ? inArray(sales.customerId, customerIds) : sql`${sales.customerId} is not null`;
  const creditRows = await db.select({ saleId: salePayments.saleId, creditCents: sql<number>`coalesce(sum(${salePayments.amountCents}), 0)` }).from(salePayments).innerJoin(sales, eq(sales.id, salePayments.saleId))
    .where(and(companyScope(sales.companyId, companyId), customerFilter, eq(salePayments.method, "credit"), ne(sales.status, "void"))).groupBy(salePayments.saleId);
  const credit = new Map<number, number>(creditRows.map((row: any) => [row.saleId, Number(row.creditCents)]).filter(([, cents]: [number, number]) => cents > 0) as Array<[number, number]>);
  const rows = await db.select({ id: sales.id, customerId: sales.customerId, invoiceNumber: sales.invoiceNumber, createdAt: sales.createdAt, dueDate: sales.dueDate, totalCents: sales.totalCents, returnedCents: sales.returnedCents, amountPaidCents: sales.amountPaidCents, status: sales.status })
    .from(sales).where(and(companyScope(sales.companyId, companyId), customerFilter, ne(sales.channel, "quote"), credit.size ? sql`(${sales.status} = 'partial' or ${inArray(sales.id, Array.from(credit.keys()))})` : eq(sales.status, "partial")));
  const list: OpenSale[] = rows.map((row: any) => {
    const creditPaidCents = credit.get(row.id) ?? 0;
    const owedCents = saleOwedCents(row, creditPaidCents);
    return { saleId: row.id, customerId: row.customerId, invoiceNumber: row.invoiceNumber, createdAt: row.createdAt, dueDate: row.dueDate, totalCents: row.totalCents - (row.returnedCents ?? 0), owedCents, creditPaidCents, balanceCents: Math.max(0, row.totalCents - (row.returnedCents ?? 0) - row.amountPaidCents), status: row.status };
  }).filter((row: OpenSale) => row.owedCents > 0);
  // Vente à tempérament : l'échéance retenue est la prochaine échéance impayée, et seul ce qui est échu compte en retard.
  const plans = await installmentInfo(db, companyId, list);
  for (const item of list) {
    const info = plans.get(item.saleId);
    if (info) { item.installment = info; item.dueDate = info.next?.dueDate ?? info.finalDueDate ?? null; }
  }
  // Mises de côté : versements encaissables, mais pas des créances (encours, plafond, relances, retards).
  return options.includeLayaway ? list : list.filter(item => !item.installment?.hold);
}

/** Échéanciers dont la vente est soldée (ou annulée) : marqués terminés. */
export async function closeSettledPlans(db: Tx, companyId: number | null, saleIds?: number[]) {
  const where = [companyScope(installmentPlans.companyId, companyId), eq(installmentPlans.status, "active")];
  if (saleIds) { if (!saleIds.length) return; where.push(inArray(installmentPlans.saleId, saleIds)); }
  const plans = await db.select({ id: installmentPlans.id, saleId: installmentPlans.saleId, customerId: installmentPlans.customerId }).from(installmentPlans).where(and(...where));
  if (!plans.length) return;
  const open = new Set((await openSales(db, companyId, Array.from(new Set(plans.map((plan: any) => plan.customerId))), { includeLayaway: true })).map(item => item.saleId));
  const done = plans.filter((plan: any) => !open.has(plan.saleId)).map((plan: any) => plan.id);
  if (done.length) await db.update(installmentPlans).set({ status: "completed" }).where(inArray(installmentPlans.id, done));
}

function summarize(items: OpenSale[]) {
  const day = today();
  const outstandingCents = items.reduce((sum, item) => sum + item.owedCents, 0);
  const overdueCents = items.filter(item => overdueDays(item.dueDate, day) > 0).reduce((sum, item) => sum + (item.installment ? item.installment.lateCents : item.owedCents), 0);
  const oldestDue = items.map(item => item.dueDate).filter((value): value is string => Boolean(value)).sort()[0] ?? null;
  return { outstandingCents, overdueCents, oldestDue, maxOverdueDays: overdueDays(oldestDue, day), openCount: items.length };
}

/**
 * Encaissement d'une vente : contrôle du nouveau crédit (reste dû + moyen « Crédit ») et échéance.
 * Sans effet tant que les comptes clients ne sont pas activés.
 */
export async function applyCreditPolicy(tx: Tx, actor: Actor, input: { sale: { id: number; customerId: number | null; dueDate?: string | null }; newCreditCents: number }) {
  if (input.newCreditCents <= 0) return;
  await assertCreditCustomerQuota(tx, actor.companyId, input.sale.customerId, input.sale.id);
  const settings = await creditSettings(tx, actor.companyId);
  if (!settings.enabled) return;
  if (!input.sale.customerId) throw new TRPCError({ code: "BAD_REQUEST", message: "Une vente à crédit doit être au nom d’un client : choisissez le client avant d’encaisser." });
  const customer = (await tx.select().from(customers).where(and(eq(customers.id, input.sale.customerId), companyScope(customers.companyId, actor.companyId))).limit(1))[0];
  if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
  // L'encours se calcule hors de la vente en cours (son crédit est compté à part).
  const open = (await openSales(tx, actor.companyId, [customer.id])).filter(item => item.saleId !== input.sale.id);
  const summary = summarize(open);
  const refusal = creditRefusal({ customerName: customer.name, blocked: customer.creditBlocked, limitCents: customer.creditLimitCents ?? null, outstandingCents: summary.outstandingCents, newCreditCents: input.newCreditCents, overdueCents: summary.overdueCents, blockWhenOverdue: settings.blockCreditWhenOverdue, formatMoney: moneyLabel });
  if (refusal) throw new TRPCError({ code: "PRECONDITION_FAILED", message: refusal });
  if (!input.sale.dueDate) await tx.update(sales).set({ dueDate: dueDateFrom(today(), customer.paymentTermDays ?? settings.defaultPaymentTermDays) }).where(eq(sales.id, input.sale.id));
}

/** Offre Gratuit : nombre de clients qui peuvent avoir une dette en même temps. */
export async function assertCreditCustomerQuota(tx: Tx, companyId: number | null, customerId: number | null, saleId?: number) {
  if (companyId === null || !customerId) return;
  const limit = (await getEffectivePlan(tx, companyId)).limits.creditCustomers;
  if (limit === undefined) return;
  const debtors = new Set((await openSales(tx, companyId)).filter(item => item.saleId !== saleId).map(item => item.customerId));
  if (debtors.has(customerId) || debtors.size < limit) return;
  throw new TRPCError({ code: "FORBIDDEN", message: `Votre offre permet ${limit} clients à crédit en même temps, et ils ont tous un reste dû. Encaissez la totalité, faites régler un ancien crédit, ou passez à l’offre Essentiel (crédit illimité) dans Paramètres › Abonnement.` });
}

/** Prix négociés d'un client, par produit. */
export async function customerPriceMap(db: Tx, companyId: number | null, customerId: number | null | undefined, productIds?: number[]) {
  if (!customerId || !(await creditSettings(db, companyId)).enabled) return new Map<number, number>();
  const rows = await db.select({ productId: customerPrices.productId, priceCents: customerPrices.priceCents }).from(customerPrices).where(and(companyScope(customerPrices.companyId, companyId), eq(customerPrices.customerId, customerId), productIds ? inArray(customerPrices.productId, productIds.length ? productIds : [0]) : sql`1=1`));
  return new Map<number, number>(rows.map((row: any) => [row.productId, row.priceCents]));
}

const methodSchema = z.enum(["cash", "card", "mobile_money", "bank_transfer"]);

export const customerCreditRouter = router({
  settings: protectedProcedure.query(async ({ ctx }) => creditSettings(await requireDb(), ctx.user.companyId)),
  saveSettings: adminProcedure.input(z.object({ enabled: z.boolean(), defaultPaymentTermDays: z.number().int().min(0).max(365), blockCreditWhenOverdue: z.boolean() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.enabled) await assertModuleAllowed(db, ctx.user.companyId, "credit");
    const row = (await db.select({ id: saleSettings.id }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
    const values = { customerCreditEnabled: input.enabled, defaultPaymentTermDays: input.defaultPaymentTermDays, blockCreditWhenOverdue: input.blockCreditWhenOverdue, updatedByUserId: ctx.user.id };
    if (row) await db.update(saleSettings).set(values).where(eq(saleSettings.id, row.id));
    else await db.insert(saleSettings).values({ companyId: ctx.user.companyId!, ...values });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Modification", entityType: "Paramètres", entityId: null, detail: `Comptes clients ${input.enabled ? "activés" : "désactivés"} · délai ${input.defaultPaymentTermDays} j${input.blockCreditWhenOverdue ? " · crédit refusé en cas de retard" : ""}` });
    return input;
  }),

  /** Créances : encours par client, retards et ancienneté. */
  overview: permissionProcedure("customers.view").query(async ({ ctx }) => {
    const db = await requireDb();
    const open = await openSales(db, ctx.user.companyId);
    const limited = await db.select({ id: customers.id }).from(customers).where(and(companyScope(customers.companyId, ctx.user.companyId), sql`(${customers.creditLimitCents} is not null or ${customers.creditBlocked} = true)`));
    const ids = Array.from(new Set([...open.map(item => item.customerId), ...limited.map((row: { id: number }) => row.id)]));
    const rows = ids.length ? await db.select({ id: customers.id, name: customers.name, phone: customers.phone, type: customers.type, creditLimitCents: customers.creditLimitCents, paymentTermDays: customers.paymentTermDays, creditBlocked: customers.creditBlocked }).from(customers).where(and(companyScope(customers.companyId, ctx.user.companyId), inArray(customers.id, ids))) : [];
    const list = rows.map((customer: any) => ({ ...customer, ...summarize(open.filter(item => item.customerId === customer.id)) }))
      .sort((a: any, b: any) => b.overdueCents - a.overdueCents || b.outstandingCents - a.outstandingCents);
    return { customers: list, totals: { ...summarize(open), customerCount: new Set(open.map(item => item.customerId)).size, aging: agingBuckets(open.flatMap(item => item.installment ? [{ owedCents: item.installment.lateCents, dueDate: item.dueDate }, { owedCents: item.owedCents - item.installment.lateCents, dueDate: null }] : [item]), today()) } };
  }),

  /** Compte d'un client : conditions, encours, factures ouvertes et derniers règlements. */
  account: permissionProcedure("customers.view").input(z.object({ customerId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const customer = (await db.select({ id: customers.id, name: customers.name, phone: customers.phone, creditLimitCents: customers.creditLimitCents, paymentTermDays: customers.paymentTermDays, creditBlocked: customers.creditBlocked }).from(customers).where(and(eq(customers.id, input.customerId), companyScope(customers.companyId, ctx.user.companyId))).limit(1))[0];
    if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
    const settings = await creditSettings(db, ctx.user.companyId);
    const open = settlementOrder(await openSales(db, ctx.user.companyId, [customer.id]));
    const summary = summarize(open);
    const payments = await db.select({ id: customerPayments.id, amountCents: customerPayments.amountCents, method: customerPayments.method, allocations: customerPayments.allocations, note: customerPayments.note, createdAt: customerPayments.createdAt, userName: users.name }).from(customerPayments).leftJoin(users, eq(users.id, customerPayments.createdByUserId))
      .where(and(companyScope(customerPayments.companyId, ctx.user.companyId), eq(customerPayments.customerId, customer.id))).orderBy(desc(customerPayments.createdAt)).limit(20);
    const day = today();
    return {
      customer, settings, canSetTerms: canSetTerms(ctx.user as Actor), ...summary,
      availableCents: customer.creditLimitCents === null ? null : Math.max(0, customer.creditLimitCents - summary.outstandingCents),
      items: open.map(item => ({ ...item, overdueDays: overdueDays(item.dueDate, day) })),
      payments,
    };
  }),

  saveTerms: permissionProcedure("customers.manage").input(z.object({ customerId: z.number().int().positive(), creditLimitCents: z.number().int().min(0).max(MAX_CENTS).nullable(), paymentTermDays: z.number().int().min(0).max(365).nullable(), creditBlocked: z.boolean() })).mutation(async ({ ctx, input }) => {
    if (!canSetTerms(ctx.user as Actor)) throw new TRPCError({ code: "FORBIDDEN", message: "Seuls l’administrateur et le gérant fixent le plafond et le délai de paiement." });
    const db = await requireDb();
    const customer = (await db.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.id, input.customerId), companyScope(customers.companyId, ctx.user.companyId))).limit(1))[0];
    if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
    await db.update(customers).set({ creditLimitCents: input.creditLimitCents, paymentTermDays: input.paymentTermDays, creditBlocked: input.creditBlocked }).where(eq(customers.id, customer.id));
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Conditions de crédit", entityType: "Client", entityId: String(customer.id), detail: `${customer.name} : plafond ${input.creditLimitCents === null ? "aucun" : moneyLabel(input.creditLimitCents)}, délai ${input.paymentTermDays === null ? "par défaut" : `${input.paymentTermDays} j`}${input.creditBlocked ? ", crédit suspendu" : ""}` });
    return { success: true };
  }),

  /** Règlement d'un client : réparti sur ses factures (les plus anciennes d'abord, ou celles choisies). */
  collect: permissionProcedure("sales.create").input(z.object({
    operationId: z.string().trim().min(8).max(80),
    customerId: z.number().int().positive(),
    amountCents: z.number().int().positive().max(MAX_CENTS),
    method: methodSchema,
    saleIds: z.array(z.number().int().positive()).max(200).optional(),
    warehouseId: z.number().int().positive().optional(),
    note: z.string().trim().max(300).nullable().optional(),
  })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const replay = (await db.select({ id: customerPayments.id, allocations: customerPayments.allocations }).from(customerPayments).where(and(companyScope(customerPayments.companyId, ctx.user.companyId), eq(customerPayments.operationId, input.operationId))).limit(1))[0];
    if (replay) return { id: replay.id, allocations: replay.allocations, replayed: true };
    return db.transaction(async (tx: Tx) => {
      const customer = (await tx.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.id, input.customerId), companyScope(customers.companyId, ctx.user.companyId))).limit(1).for("update"))[0];
      if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
      if (input.warehouseId) await assertSellerWarehouseAccess(tx, ctx.user as never, input.warehouseId, { permission: "checkout" });
      // Une mise de côté ne se règle que si elle est choisie (versement depuis sa facture).
      const open = await openSales(tx, ctx.user.companyId, [customer.id], { includeLayaway: Boolean(input.saleIds?.length) });
      const total = open.reduce((sum, item) => sum + item.owedCents, 0);
      if (!total) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${customer.name} n’a rien à régler.` });
      const { allocations, unallocatedCents } = allocatePayment(open, input.amountCents, input.saleIds);
      if (unallocatedCents > 0) throw new TRPCError({ code: "BAD_REQUEST", message: `Le règlement dépasse ce qui est dû (${moneyLabel(input.saleIds?.length ? input.amountCents - unallocatedCents : total)}${input.saleIds?.length ? " sur les factures choisies" : ""}).` });
      const [inserted] = await tx.insert(customerPayments).values({ companyId: ctx.user.companyId!, customerId: customer.id, warehouseId: input.warehouseId ?? null, amountCents: input.amountCents, method: input.method, allocations, operationId: input.operationId, note: input.note || null, createdByUserId: ctx.user.id });
      const paymentId = Number((inserted as { insertId: number }).insertId);
      for (const allocation of allocations) {
        const item = open.find(row => row.saleId === allocation.saleId)!;
        const sale = (await tx.select().from(sales).where(eq(sales.id, item.saleId)).limit(1).for("update"))[0];
        // D'abord ce qui a été enregistré « à crédit » : le crédit devient un vrai paiement, sans changer le montant payé.
        const fromCredit = Math.min(allocation.amountCents, item.creditPaidCents);
        if (fromCredit > 0) {
          await tx.insert(salePayments).values({ saleId: sale.id, method: "credit", amountCents: -fromCredit, customerPaymentId: paymentId, createdByUserId: ctx.user.id });
          await tx.insert(salePayments).values({ saleId: sale.id, method: input.method, amountCents: fromCredit, customerPaymentId: paymentId, createdByUserId: ctx.user.id });
        }
        // Puis le solde non encaissé de la facture.
        const fromBalance = allocation.amountCents - fromCredit;
        if (fromBalance > 0) {
          const balance = Math.max(0, sale.totalCents - (sale.returnedCents ?? 0) - sale.amountPaidCents);
          if (fromBalance > balance) throw new TRPCError({ code: "CONFLICT", message: `La facture ${sale.invoiceNumber} a changé. Actualisez avant de recommencer.` });
          await tx.insert(salePayments).values({ saleId: sale.id, method: input.method, amountCents: fromBalance, customerPaymentId: paymentId, createdByUserId: ctx.user.id });
          await tx.update(sales).set({ amountPaidCents: sale.amountPaidCents + fromBalance, status: fromBalance === balance ? "paid" : "partial" }).where(eq(sales.id, sale.id));
        }
        await syncLoyalty(tx, ctx.user.companyId, sale.id, ctx.user.id);
      }
      await closeSettledPlans(tx, ctx.user.companyId, allocations.map(item => item.saleId));
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Règlement client", entityType: "Client", entityId: String(customer.id), detail: `${customer.name} : ${moneyLabel(input.amountCents)} sur ${allocations.map(item => item.invoiceNumber).join(", ")}` });
      return { id: paymentId, allocations, replayed: false };
    });
  }),

  /** Tarifs négociés d'un client. */
  prices: permissionProcedure("customers.view").input(z.object({ customerId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    return db.select({ id: customerPrices.id, productId: customerPrices.productId, priceCents: customerPrices.priceCents, updatedAt: customerPrices.updatedAt, name: products.name, reference: products.reference, unit: products.unit, retailPriceCents: products.retailPriceCents, wholesalePriceCents: products.wholesalePriceCents })
      .from(customerPrices).innerJoin(products, eq(products.id, customerPrices.productId)).where(and(companyScope(customerPrices.companyId, ctx.user.companyId), eq(customerPrices.customerId, input.customerId))).orderBy(products.name);
  }),
  savePrice: permissionProcedure("catalog.price").input(z.object({ customerId: z.number().int().positive(), productId: z.number().int().positive(), priceCents: z.number().int().positive().max(MAX_CENTS) })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const customer = (await db.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.id, input.customerId), companyScope(customers.companyId, ctx.user.companyId))).limit(1))[0];
    const product = (await db.select({ id: products.id, name: products.name }).from(products).where(and(eq(products.id, input.productId), companyScope(products.companyId, ctx.user.companyId))).limit(1))[0];
    if (!customer || !product) throw new TRPCError({ code: "NOT_FOUND", message: "Client ou produit introuvable." });
    await db.insert(customerPrices).values({ companyId: ctx.user.companyId!, customerId: customer.id, productId: product.id, priceCents: input.priceCents }).onDuplicateKeyUpdate({ set: { priceCents: input.priceCents } });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Tarif client", entityType: "Client", entityId: String(customer.id), detail: `${customer.name} · ${product.name} : ${moneyLabel(input.priceCents)}` });
    return { success: true };
  }),
  removePrice: permissionProcedure("catalog.price").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const row = (await db.select({ id: customerPrices.id }).from(customerPrices).where(and(eq(customerPrices.id, input.id), companyScope(customerPrices.companyId, ctx.user.companyId))).limit(1))[0];
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Tarif introuvable." });
    await db.delete(customerPrices).where(eq(customerPrices.id, row.id));
    return { success: true };
  }),
});
