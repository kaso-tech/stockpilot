import { changeVoucherCash } from "./changeVouchers";
import { TRPCError } from "@trpc/server";
import { and, eq, gte, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { agentPayments, auditLogs, customers, expenses, paymentDueOccurrences, paymentDueSchedules, payrollLines, payrollRuns, purchaseOrders, saleReturns, salePayments, sales, supplierBillPayments, supplierBills, suppliers, treasurySettings } from "../../drizzle/schema";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { moneyLabel } from "../moneyLabel";
import { payrollLineNet } from "../payrollRules";
import { accountForMethod, buildTreasuryForecast, type ForecastItem, type TreasuryAccount } from "../treasuryRules";
import { permissionProcedure, router } from "../_core/trpc";
import { containerCashMovements } from "./containers";
import { projectedOccurrences } from "./paymentDues";
import { computedLines, paidByBeneficiary } from "./payrollRuns";

async function dbOrThrow() { const db = await getDb(); if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." }); return db; }
type Db = Awaited<ReturnType<typeof dbOrThrow>>;
const DAY = 86_400_000;
const monthLabel = (date: Date) => date.toISOString().slice(0, 7);
const lastDayOfMonth = (period: string) => { const [year, month] = period.split("-").map(Number); return new Date(Date.UTC(year, month, 0, 12)); };

/** Soldes réels par compte : soldes de départ + encaissements − décaissements enregistrés depuis la date de départ. */
async function actualBalances(db: Db, companyId: number | null, opening: typeof treasurySettings.$inferSelect) {
  const since = opening.openingDate;
  const [payments, refunds, expenseRows, payrollPayments, supplierPayments] = await Promise.all([
    db.select({ method: salePayments.method, amountCents: salePayments.amountCents }).from(salePayments).innerJoin(sales, eq(sales.id, salePayments.saleId)).where(and(companyScope(sales.companyId, companyId), gte(salePayments.createdAt, since))),
    db.select({ method: saleReturns.method, amountCents: saleReturns.refundCents }).from(saleReturns).where(and(companyScope(saleReturns.companyId, companyId), gte(saleReturns.createdAt, since))),
    db.select({ amountCents: expenses.amountCents }).from(expenses).where(and(companyScope(expenses.companyId, companyId), gte(expenses.spentAt, since))),
    db.select({ amountCents: agentPayments.amountCents }).from(agentPayments).where(and(companyScope(agentPayments.companyId, companyId), gte(agentPayments.paidAt, since))),
    db.select({ method: supplierBillPayments.method, amountCents: supplierBillPayments.amountCents }).from(supplierBillPayments).where(and(companyScope(supplierBillPayments.companyId, companyId), gte(supplierBillPayments.paidAt, since))),
  ]);
  const balances: Record<TreasuryAccount, number> = { cash: opening.openingCashCents, mobile: opening.openingMobileCents, bank: opening.openingBankCents };
  const flows = { inflowCents: 0, outflowCents: 0 };
  const move = (account: TreasuryAccount | null, cents: number) => { if (!account || !cents) return; balances[account] += cents; if (cents > 0) flows.inflowCents += cents; else flows.outflowCents += -cents; };
  for (const row of payments) move(accountForMethod(row.method), row.amountCents);
  // Remboursé en avoir : aucun argent ne sort.
  for (const row of refunds) if (row.method !== "voucher") move(accountForMethod(row.method) ?? "cash", -row.amountCents);
  // Monnaie rendue en avoir : l’argent reste en caisse.
  for (const row of await changeVoucherCash(db, companyId, { from: since })) move("cash", row.amountCents);
  // Dépenses et paie n’ont pas de moyen enregistré : comptées en caisse (espèces).
  for (const row of expenseRows) move("cash", -row.amountCents);
  for (const row of payrollPayments) move("cash", -row.amountCents);
  for (const row of supplierPayments) move(accountForMethod(row.method) ?? "cash", -row.amountCents);
  // Consignes d'emballages : encaissées (+) ou remboursées / versées au fournisseur (−).
  for (const row of await containerCashMovements(db, companyId, { since })) move(accountForMethod(row.method) ?? "cash", row.depositCents);
  return { balances, flows };
}

/** Entrées et sorties prévues entre aujourd’hui et la fin de l’horizon, à partir de toutes les sources. */
async function forecastItems(db: Db, companyId: number | null, today: Date, end: Date, includeSalesEstimate: boolean): Promise<ForecastItem[]> {
  const items: ForecastItem[] = [];
  // 1. Créances clients : factures non soldées (encaissement attendu 30 jours après la facture, ou tout de suite si dépassé).
  const receivables = await db.select({ invoiceNumber: sales.invoiceNumber, channel: sales.channel, status: sales.status, totalCents: sales.totalCents, paidCents: sales.amountPaidCents, returnedCents: sales.returnedCents, createdAt: sales.createdAt, customerName: customers.name }).from(sales).leftJoin(customers, eq(customers.id, sales.customerId)).where(and(companyScope(sales.companyId, companyId), inArray(sales.status, ["draft", "partial"]), inArray(sales.channel, ["invoice", "pos"])));
  for (const row of receivables) {
    if (row.channel === "pos" && row.status === "draft") continue; // ticket en caisse, pas une créance
    const balance = row.totalCents - row.paidCents - (row.returnedCents ?? 0);
    if (balance > 0) items.push({ date: new Date(row.createdAt.getTime() + 30 * DAY), amountCents: balance, label: `Facture ${row.invoiceNumber}${row.customerName ? ` · ${row.customerName}` : ""}`, kind: "receivable" });
  }
  // 2. Ventes estimées (facultatif) : moyenne quotidienne des encaissements des 30 derniers jours.
  if (includeSalesEstimate) {
    const recent = await db.select({ method: salePayments.method, amountCents: salePayments.amountCents }).from(salePayments).innerJoin(sales, eq(sales.id, salePayments.saleId)).where(and(companyScope(sales.companyId, companyId), gte(salePayments.createdAt, new Date(today.getTime() - 30 * DAY))));
    const daily = Math.round(recent.filter(row => accountForMethod(row.method)).reduce((sum, row) => sum + row.amountCents, 0) / 30);
    if (daily > 0) for (let day = new Date(today.getTime() + DAY); day < end; day = new Date(day.getTime() + DAY)) items.push({ date: day, amountCents: daily, label: "Ventes estimées (moyenne 30 jours)", kind: "sales_estimate" });
  }
  // 3. Charges à payer : échéances ouvertes, puis dates calculées des charges fixes au-delà de la préparation.
  const occurrences = await db.select({ dueAt: paymentDueOccurrences.dueAt, amountCents: paymentDueOccurrences.amountCents, paidCents: paymentDueOccurrences.paidCents, title: paymentDueSchedules.title, scheduleType: paymentDueSchedules.scheduleType }).from(paymentDueOccurrences).innerJoin(paymentDueSchedules, eq(paymentDueSchedules.id, paymentDueOccurrences.scheduleId)).where(and(companyScope(paymentDueOccurrences.companyId, companyId), inArray(paymentDueOccurrences.status, ["upcoming", "due", "overdue", "partially_paid"])));
  for (const row of occurrences) { const left = row.amountCents - row.paidCents; if (left > 0) items.push({ date: row.dueAt, amountCents: -left, label: row.title, kind: row.scheduleType === "expense" ? "charge" : "payroll" }); }
  for (const row of await projectedOccurrences(db, companyId, undefined, today, end)) items.push({ date: row.dueAt, amountCents: -row.schedule.amountCents, label: row.schedule.title, kind: row.schedule.scheduleType === "expense" ? "charge" : "payroll" });
  // 4. Paie : reste de la paie du mois en cours (ou estimation), puis estimation des mois suivants (fixe + indemnités au mois).
  const currentPeriod = monthLabel(today);
  for (let month = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)); month < end; month = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1))) {
    const period = monthLabel(month);
    let amount = 0;
    if (period === currentPeriod) {
      const run = (await db.select({ id: payrollRuns.id }).from(payrollRuns).where(and(companyScope(payrollRuns.companyId, companyId), eq(payrollRuns.periodLabel, period))).limit(1))[0];
      const paid = await paidByBeneficiary(db, companyId, period);
      const lines = run ? (await db.select().from(payrollLines).where(eq(payrollLines.runId, run.id))).map(line => ({ type: line.beneficiaryType, id: line.beneficiaryId, net: payrollLineNet(line) })) : (await computedLines(db, companyId, period)).map(line => ({ type: line.beneficiaryType, id: line.beneficiaryId, net: line.fixedCents + line.commissionCents + line.allowanceCents }));
      amount = lines.reduce((sum, line) => sum + Math.max(0, line.net - (paid.get(`${line.type}:${line.id}`) ?? 0)), 0);
    } else amount = (await computedLines(db, companyId, period)).reduce((sum, line) => sum + line.fixedCents + line.allowanceCents, 0);
    if (amount > 0) items.push({ date: lastDayOfMonth(period), amountCents: -amount, label: `Paie de ${month.toLocaleDateString("fr-FR", { month: "long", timeZone: "UTC" })}`, kind: "payroll" });
  }
  // 5. Fournisseurs : factures ouvertes à leur échéance, puis commandes envoyées pas encore reçues.
  const bills = await db.select({ dueAt: supplierBills.dueAt, amountCents: supplierBills.amountCents, paidCents: supplierBills.paidCents, label: supplierBills.label, purchaseOrderId: supplierBills.purchaseOrderId, supplierName: suppliers.name }).from(supplierBills).leftJoin(suppliers, eq(suppliers.id, supplierBills.supplierId)).where(and(companyScope(supplierBills.companyId, companyId), eq(supplierBills.status, "open")));
  for (const row of bills) { const left = row.amountCents - row.paidCents; if (left > 0) items.push({ date: row.dueAt, amountCents: -left, label: `${row.supplierName ?? "Fournisseur"} · ${row.label}`, kind: "supplier" }); }
  const billedOrders = new Map(bills.filter(row => row.purchaseOrderId).map(row => [row.purchaseOrderId as number, row.amountCents]));
  const pending = await db.select({ id: purchaseOrders.id, orderNumber: purchaseOrders.orderNumber, totalCents: purchaseOrders.totalCents, expectedDeliveryDate: purchaseOrders.expectedDeliveryDate, terms: suppliers.paymentTermsDays, supplierName: suppliers.name }).from(purchaseOrders).leftJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId)).where(and(companyScope(purchaseOrders.companyId, companyId), eq(purchaseOrders.status, "sent")));
  for (const row of pending) {
    const left = row.totalCents - (billedOrders.get(row.id) ?? 0);
    const delivery = row.expectedDeliveryDate && row.expectedDeliveryDate > today ? row.expectedDeliveryDate : new Date(today.getTime() + 7 * DAY);
    if (left > 0) items.push({ date: new Date(delivery.getTime() + (row.terms ?? 0) * DAY), amountCents: -left, label: `Commande ${row.orderNumber} · ${row.supplierName ?? "Fournisseur"}`, kind: "purchase_order" });
  }
  return items;
}

export const treasuryRouter = router({
  /** Soldes de départ et seuil d’alerte. */
  settings: permissionProcedure("expenses.manage").query(async ({ ctx }) => {
    const db = await dbOrThrow();
    return (await db.select().from(treasurySettings).where(companyScope(treasurySettings.companyId, ctx.user.companyId)).limit(1))[0] ?? null;
  }),

  /** Déclare les soldes réels (caisse, mobile money, banque) à une date ; tout ce qui est enregistré ensuite s’y ajoute. */
  setOpening: permissionProcedure("expenses.manage").input(z.object({ openingDate: z.coerce.date(), cashCents: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000), mobileCents: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000), bankCents: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000), lowBalanceAlertCents: z.number().int().min(0).max(1_000_000_000_000) })).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const values = { companyId: ctx.user.companyId!, openingDate: input.openingDate, openingCashCents: input.cashCents, openingMobileCents: input.mobileCents, openingBankCents: input.bankCents, lowBalanceAlertCents: input.lowBalanceAlertCents, updatedByUserId: ctx.user.id };
    const current = (await db.select({ id: treasurySettings.id }).from(treasurySettings).where(companyScope(treasurySettings.companyId, ctx.user.companyId)).limit(1))[0];
    if (current) await db.update(treasurySettings).set(values).where(eq(treasurySettings.id, current.id)); else await db.insert(treasurySettings).values(values);
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Soldes de trésorerie déclarés", entityType: "Trésorerie", entityId: null, detail: `Au ${input.openingDate.toISOString().slice(0, 10)} : caisse ${moneyLabel(input.cashCents)}, mobile money ${moneyLabel(input.mobileCents)}, banque ${moneyLabel(input.bankCents)}` });
    return { success: true };
  }),

  /** Solde réel et prévision sur 1 à 12 mois (entrées attendues, sorties prévues, alerte de solde bas). */
  overview: permissionProcedure("expenses.manage").input(z.object({ months: z.number().int().min(1).max(12).default(3), includeSalesEstimate: z.boolean().default(false) })).query(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const opening = (await db.select().from(treasurySettings).where(companyScope(treasurySettings.companyId, ctx.user.companyId)).limit(1))[0] ?? null;
    const now = new Date(); const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12));
    const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + input.months, today.getUTCDate()));
    const actual = opening ? await actualBalances(db, ctx.user.companyId, opening) : null;
    const startBalance = actual ? actual.balances.cash + actual.balances.mobile + actual.balances.bank : 0;
    const items = await forecastItems(db, ctx.user.companyId, today, end, input.includeSalesEstimate);
    const forecast = buildTreasuryForecast(startBalance, today, input.months, items, opening?.lowBalanceAlertCents ?? 0);
    const byKind = items.filter(item => item.date < end).reduce<Record<string, number>>((totals, item) => { totals[item.kind] = (totals[item.kind] ?? 0) + item.amountCents; return totals; }, {});
    const upcoming = items.filter(item => item.kind !== "sales_estimate" && item.date < new Date(today.getTime() + 31 * DAY)).sort((a, b) => a.date.getTime() - b.date.getTime()).slice(0, 25).map(item => ({ ...item, overdue: item.date < today }));
    return { opening, balances: actual?.balances ?? null, sinceOpening: actual?.flows ?? null, startBalanceCents: startBalance, forecast, byKind, upcoming };
  }),
});
