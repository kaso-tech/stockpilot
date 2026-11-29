import { TRPCError } from "@trpc/server";
import { and, between, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { can } from "@shared/permissions";
import { agentPayments, agents, auditLogs, expenses, financeSettings, paymentApprovals, paymentDueOccurrences, paymentDueSchedules, payrollLines, payrollRuns, supplierBillPayments, supplierBills, suppliers, users } from "../../drizzle/schema";
import { companyScope } from "../companyScope";
import { companyTimezone, dayKey } from "../companyTime";
import { getDb } from "../db";
import { toCsv, amount } from "../accounting";
import { ACCOUNT_GROUPS, DEFAULT_ACCOUNT_CODES, disbursementJournal, paymentNeedsApproval, resolveAccountCodes, type AccountKey } from "../financeRules";
import { moneyLabel } from "../moneyLabel";
import { payrollLineNet } from "../payrollRules";
import { adminProcedure, permissionProcedure, protectedProcedure, router } from "../_core/trpc";
import { settleOccurrenceInTx } from "./paymentDues";
import { payBillInTx } from "./supplierBills";
import { payPayrollLineInTx } from "./payrollRuns";

async function dbOrThrow() { const db = await getDb(); if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." }); return db; }
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date au format AAAA-MM-JJ attendue.");
const financeReader = protectedProcedure.use(async ({ ctx, next }) => {
  if (!["expenses.manage", "payroll.manage", "purchasing.manage"].some(permission => can(ctx.user.role, permission as any, ctx.user.permissions))) throw new TRPCError({ code: "FORBIDDEN", message: "Cette action n’est pas autorisée pour votre rôle." });
  return next();
});

export async function loadFinanceSettings(db: any, companyId: number | null) {
  return (await db.select().from(financeSettings).where(companyScope(financeSettings.companyId, companyId)).limit(1))[0] ?? null;
}

/**
 * Refuse un paiement direct qui doit passer par l’approbation (non-administrateur, au-dessus du seuil).
 * Le message invite à « Demander l’approbation » depuis l’écran de paiement.
 */
export async function assertPaymentAllowed(db: any, user: { role: string; companyId: number | null }, amountsCents: number[]) {
  const settings = await loadFinanceSettings(db, user.companyId);
  const blocked = amountsCents.filter(cents => paymentNeedsApproval(settings, user.role, cents));
  if (blocked.length) throw new TRPCError({ code: "FORBIDDEN", message: `Approbation requise : les paiements à partir de ${moneyLabel(settings!.approvalThresholdCents)} doivent être approuvés par un administrateur (demandez l’approbation).` });
}

/** Exécute le paiement d’une demande approuvée (par l’administrateur qui approuve). */
async function executeApproval(tx: any, ctx: { user: { id: number; companyId: number | null } }, approval: typeof paymentApprovals.$inferSelect) {
  const operationId = `approval-${approval.id}`;
  if (approval.kind === "due") await settleOccurrenceInTx(tx, ctx, { occurrenceId: approval.targetId, operationId: `${operationId}-due-payment`, amountCents: approval.amountCents, settledAt: approval.paidAt, note: approval.note ?? "Paiement approuvé" });
  else if (approval.kind === "bill") await payBillInTx(tx, ctx, { billId: approval.targetId, amountCents: approval.amountCents, method: (approval.method ?? "cash") as any, paidAt: approval.paidAt, operationId: `${operationId}-bill-payment`, note: approval.note ?? "Paiement approuvé" });
  else await payPayrollLineInTx(tx, ctx, { lineId: approval.targetId, amountCents: approval.amountCents, paidAt: approval.paidAt, operationId: `${operationId}-payroll-payment` });
}

/** Libellé et reste à payer de la cible, contrôlés côté serveur (le client ne fixe pas le montant maximal). */
async function describeTarget(db: any, companyId: number | null, kind: "due" | "bill" | "payroll", targetId: number) {
  if (kind === "due") {
    const row = (await db.select({ amountCents: paymentDueOccurrences.amountCents, paidCents: paymentDueOccurrences.paidCents, status: paymentDueOccurrences.status, title: paymentDueSchedules.title, dueAt: paymentDueOccurrences.dueAt }).from(paymentDueOccurrences).innerJoin(paymentDueSchedules, eq(paymentDueSchedules.id, paymentDueOccurrences.scheduleId)).where(and(eq(paymentDueOccurrences.id, targetId), companyScope(paymentDueOccurrences.companyId, companyId))).limit(1))[0];
    if (!row || ["paid", "cancelled"].includes(row.status)) throw new TRPCError({ code: "NOT_FOUND", message: "Échéance introuvable ou déjà réglée." });
    return { label: `${row.title} · ${row.dueAt.toISOString().slice(0, 10)}`, remainingCents: row.amountCents - row.paidCents };
  }
  if (kind === "bill") {
    const row = (await db.select({ amountCents: supplierBills.amountCents, paidCents: supplierBills.paidCents, status: supplierBills.status, label: supplierBills.label, supplierName: suppliers.name }).from(supplierBills).leftJoin(suppliers, eq(suppliers.id, supplierBills.supplierId)).where(and(eq(supplierBills.id, targetId), companyScope(supplierBills.companyId, companyId))).limit(1))[0];
    if (!row || row.status !== "open") throw new TRPCError({ code: "NOT_FOUND", message: "Facture introuvable ou déjà réglée." });
    return { label: `${row.supplierName ?? "Fournisseur"} · ${row.label}`, remainingCents: row.amountCents - row.paidCents };
  }
  const line = (await db.select().from(payrollLines).where(and(eq(payrollLines.id, targetId), companyScope(payrollLines.companyId, companyId))).limit(1))[0];
  if (!line) throw new TRPCError({ code: "NOT_FOUND", message: "Ligne de paie introuvable." });
  const run = (await db.select().from(payrollRuns).where(eq(payrollRuns.id, line.runId)).limit(1))[0];
  const paid = (await db.select({ amountCents: agentPayments.amountCents, kind: agentPayments.paymentKind }).from(agentPayments).where(and(companyScope(agentPayments.companyId, companyId), eq(agentPayments.beneficiaryType, line.beneficiaryType), eq(agentPayments.beneficiaryId, line.beneficiaryId), eq(agentPayments.periodLabel, run.periodLabel)))).filter((row: { kind: string }) => row.kind !== "food_allowance").reduce((sum: number, row: { amountCents: number }) => sum + row.amountCents, 0);
  return { label: `Paie ${run.periodLabel} · ${line.name}`, remainingCents: payrollLineNet(line) - paid };
}

export const financeRouter = router({
  /** Réglages : mode avancé, circuit d’approbation, plan de comptes effectif. */
  settings: financeReader.query(async ({ ctx }) => {
    const db = await dbOrThrow();
    const row = await loadFinanceSettings(db, ctx.user.companyId);
    return { advancedMode: row?.advancedMode ?? false, approvalEnabled: row?.approvalEnabled ?? false, approvalThresholdCents: row?.approvalThresholdCents ?? 0, accounts: resolveAccountCodes(row?.accountCodesJson), defaults: DEFAULT_ACCOUNT_CODES, groups: ACCOUNT_GROUPS };
  }),

  saveSettings: adminProcedure.input(z.object({ advancedMode: z.boolean(), approvalEnabled: z.boolean(), approvalThresholdCents: z.number().int().min(0).max(1_000_000_000_000), accountCodes: z.record(z.string(), z.string().trim().regex(/^\d{3,12}$/, "Un numéro de compte contient 3 à 12 chiffres.")).optional() })).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    if (input.approvalEnabled && input.approvalThresholdCents <= 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Indiquez le montant à partir duquel un paiement doit être approuvé." });
    const custom = Object.fromEntries(Object.entries(input.accountCodes ?? {}).filter(([key, number]) => key in DEFAULT_ACCOUNT_CODES && number !== DEFAULT_ACCOUNT_CODES[key as AccountKey].number));
    const values = { companyId: ctx.user.companyId!, advancedMode: input.advancedMode, approvalEnabled: input.advancedMode && input.approvalEnabled, approvalThresholdCents: input.approvalThresholdCents, accountCodesJson: Object.keys(custom).length ? JSON.stringify(custom) : null, updatedByUserId: ctx.user.id };
    const current = await loadFinanceSettings(db, ctx.user.companyId);
    if (current) await db.update(financeSettings).set(values).where(eq(financeSettings.id, current.id)); else await db.insert(financeSettings).values(values);
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Finances avancées", entityType: "Paramètres", entityId: null, detail: `Mode avancé ${input.advancedMode ? "activé" : "désactivé"} ; approbation ${values.approvalEnabled ? `à partir de ${moneyLabel(input.approvalThresholdCents)}` : "désactivée"} ; ${Object.keys(custom).length} compte(s) personnalisé(s)` });
    return { success: true };
  }),

  approvals: router({
    /** Demandes en attente (et décisions des 30 derniers jours). */
    list: financeReader.query(async ({ ctx }) => {
      const db = await dbOrThrow();
      const rows = await db.select().from(paymentApprovals).where(companyScope(paymentApprovals.companyId, ctx.user.companyId)).orderBy(desc(paymentApprovals.createdAt)).limit(100);
      const ids = Array.from(new Set(rows.flatMap(row => [row.requestedByUserId, row.decidedByUserId]).filter((id): id is number => Boolean(id))));
      const names = ids.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids)) : [];
      const since = Date.now() - 30 * 86_400_000;
      return rows.filter(row => row.status === "pending" || row.createdAt.getTime() > since).map(row => ({ ...row, requestedBy: names.find(item => item.id === row.requestedByUserId)?.name ?? "—", decidedBy: names.find(item => item.id === row.decidedByUserId)?.name ?? null }));
    }),

    /** Demande l’approbation d’un paiement (le montant ne peut dépasser le reste dû). */
    request: financeReader.input(z.object({ kind: z.enum(["due", "bill", "payroll"]), targetId: z.number().int().positive(), amountCents: z.number().int().positive(), method: z.enum(["cash", "mobile_money", "bank_transfer", "card"]).optional(), paidAt: z.coerce.date(), note: z.string().trim().max(300).nullable().optional() })).mutation(async ({ ctx, input }) => {
      const db = await dbOrThrow();
      const target = await describeTarget(db, ctx.user.companyId, input.kind, input.targetId);
      if (input.amountCents > target.remainingCents) throw new TRPCError({ code: "BAD_REQUEST", message: `Le reste à payer est de ${moneyLabel(target.remainingCents)}.` });
      const pending = (await db.select({ id: paymentApprovals.id }).from(paymentApprovals).where(and(companyScope(paymentApprovals.companyId, ctx.user.companyId), eq(paymentApprovals.kind, input.kind), eq(paymentApprovals.targetId, input.targetId), eq(paymentApprovals.status, "pending"))).limit(1))[0];
      if (pending) throw new TRPCError({ code: "CONFLICT", message: "Une demande d’approbation est déjà en attente pour ce paiement." });
      const result = await db.insert(paymentApprovals).values({ companyId: ctx.user.companyId!, kind: input.kind, targetId: input.targetId, label: target.label, amountCents: input.amountCents, method: input.method ?? null, paidAt: input.paidAt, note: input.note ?? null, requestedByUserId: ctx.user.id });
      await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Approbation demandée", entityType: "Paiement", entityId: String(result[0].insertId), detail: `${target.label} : ${moneyLabel(input.amountCents)}` });
      return { id: Number(result[0].insertId) };
    }),

    /** L’administrateur approuve : le paiement est enregistré immédiatement. */
    approve: financeReader.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Seul un administrateur peut approuver un paiement." });
      const db = await dbOrThrow();
      return db.transaction(async tx => {
        const approval = (await tx.select().from(paymentApprovals).where(and(eq(paymentApprovals.id, input.id), companyScope(paymentApprovals.companyId, ctx.user.companyId))).limit(1).for("update"))[0];
        if (!approval) throw new TRPCError({ code: "NOT_FOUND", message: "Demande introuvable." });
        if (approval.status !== "pending") throw new TRPCError({ code: "BAD_REQUEST", message: "Cette demande a déjà été traitée." });
        await executeApproval(tx, ctx, approval);
        await tx.update(paymentApprovals).set({ status: "approved", decidedByUserId: ctx.user.id, decidedAt: new Date() }).where(eq(paymentApprovals.id, approval.id));
        await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Paiement approuvé", entityType: "Paiement", entityId: String(approval.id), detail: `${approval.label} : ${moneyLabel(approval.amountCents)} payé` });
        return { success: true };
      });
    }),

    /** Refus (administrateur, avec motif) ou retrait par le demandeur. */
    reject: financeReader.input(z.object({ id: z.number().int().positive(), reason: z.string().trim().min(2, "Indiquez le motif.").max(300) })).mutation(async ({ ctx, input }) => {
      const db = await dbOrThrow();
      const approval = (await db.select().from(paymentApprovals).where(and(eq(paymentApprovals.id, input.id), companyScope(paymentApprovals.companyId, ctx.user.companyId))).limit(1))[0];
      if (!approval || approval.status !== "pending") throw new TRPCError({ code: "BAD_REQUEST", message: "Cette demande a déjà été traitée." });
      const isAdmin = ctx.user.role === "admin";
      if (!isAdmin && approval.requestedByUserId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN", message: "Seul un administrateur peut refuser cette demande." });
      await db.update(paymentApprovals).set({ status: isAdmin ? "rejected" : "cancelled", decidedByUserId: ctx.user.id, decidedAt: new Date(), decisionNote: input.reason }).where(eq(paymentApprovals.id, approval.id));
      await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: isAdmin ? "Paiement refusé" : "Demande retirée", entityType: "Paiement", entityId: String(approval.id), detail: `${approval.label} : ${input.reason}` });
      return { success: true };
    }),
  }),

  /** Export comptable des décaissements et achats (journal SYSCOHADA en CSV) ou liste simple des paiements. */
  exportDisbursements: permissionProcedure("accounting.export").input(z.object({ from: day, to: day, format: z.enum(["journal_csv", "payments_csv"]) })).mutation(async ({ ctx, input }) => {
    if (input.from > input.to) throw new TRPCError({ code: "BAD_REQUEST", message: "La date de début doit précéder la date de fin." });
    const db = await dbOrThrow();
    const timezone = await companyTimezone(db, ctx.user.companyId);
    const start = new Date(`${input.from}T00:00:00Z`); start.setUTCDate(start.getUTCDate() - 1);
    const end = new Date(`${input.to}T23:59:59Z`); end.setUTCDate(end.getUTCDate() + 1);
    const dayOf = (date: Date) => dayKey(date, timezone);
    const within = (date: Date) => { const key = dayOf(date); return key >= input.from && key <= input.to; };
    const [expenseRows, payrollRows, billRows, billPaymentRows, settings] = await Promise.all([
      db.select().from(expenses).where(and(companyScope(expenses.companyId, ctx.user.companyId), between(expenses.spentAt, start, end))),
      db.select().from(agentPayments).where(and(companyScope(agentPayments.companyId, ctx.user.companyId), between(agentPayments.paidAt, start, end))),
      db.select({ bill: supplierBills, supplierName: suppliers.name }).from(supplierBills).leftJoin(suppliers, eq(suppliers.id, supplierBills.supplierId)).where(and(companyScope(supplierBills.companyId, ctx.user.companyId), between(supplierBills.issuedAt, start, end), inArray(supplierBills.status, ["open", "paid"]))),
      db.select({ payment: supplierBillPayments, label: supplierBills.label, supplierName: suppliers.name }).from(supplierBillPayments).innerJoin(supplierBills, eq(supplierBills.id, supplierBillPayments.billId)).leftJoin(suppliers, eq(suppliers.id, supplierBills.supplierId)).where(and(companyScope(supplierBillPayments.companyId, ctx.user.companyId), between(supplierBillPayments.paidAt, start, end))),
      loadFinanceSettings(db, ctx.user.companyId),
    ]);
    const userIds = payrollRows.filter(row => row.beneficiaryType === "user").map(row => row.beneficiaryId);
    const agentIds = payrollRows.filter(row => row.beneficiaryType === "agent").map(row => row.beneficiaryId);
    const [userNames, agentNames] = await Promise.all([userIds.length ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds)) : [], agentIds.length ? db.select({ id: agents.id, name: agents.name }).from(agents).where(inArray(agents.id, agentIds)) : []]);
    const beneficiary = (type: string, id: number) => (type === "user" ? userNames.find(row => row.id === id)?.name : agentNames.find(row => row.id === id)?.name) ?? "Membre";
    const data = {
      expenses: expenseRows.filter(row => within(row.spentAt)).map(row => ({ id: row.id, date: dayOf(row.spentAt), category: row.category, description: row.description, amountCents: row.amountCents })),
      payroll: payrollRows.filter(row => within(row.paidAt)).map(row => ({ id: row.id, date: dayOf(row.paidAt), kind: row.paymentKind, beneficiary: beneficiary(row.beneficiaryType, row.beneficiaryId), periodLabel: row.periodLabel, amountCents: row.amountCents })),
      bills: billRows.filter(row => within(row.bill.issuedAt)).map(row => ({ id: row.bill.id, date: dayOf(row.bill.issuedAt), supplier: row.supplierName ?? "Fournisseur", label: row.bill.label, reference: row.bill.reference, amountCents: row.bill.amountCents })),
      billPayments: billPaymentRows.filter(row => within(row.payment.paidAt)).map(row => ({ id: row.payment.id, date: dayOf(row.payment.paidAt), supplier: row.supplierName ?? "Fournisseur", label: row.label, method: row.payment.method, amountCents: row.payment.amountCents })),
    };
    const suffix = `${input.from}_${input.to}`;
    let filename: string; let content: string;
    if (input.format === "journal_csv") {
      const lines = disbursementJournal({ codes: resolveAccountCodes(settings?.accountCodesJson), ...data });
      filename = `journal-decaissements-achats_${suffix}.csv`;
      content = toCsv(["Date", "Journal", "Pièce", "Compte", "Intitulé du compte", "Libellé", "Débit", "Crédit"], lines.map(line => [line.date, line.journal, line.piece, line.account, line.accountLabel, line.label, line.debitCents ? amount(line.debitCents) : "", line.creditCents ? amount(line.creditCents) : ""]));
    } else {
      const methodLabels: Record<string, string> = { cash: "Espèces", mobile_money: "Mobile money", bank_transfer: "Virement", card: "Carte" };
      const rows = [
        ...data.expenses.map(row => [row.date, "Charge", row.description, "Espèces", amount(row.amountCents)]),
        ...data.payroll.map(row => [row.date, row.kind === "food_allowance" ? "Indemnité" : "Paie", `${row.beneficiary}${row.periodLabel ? ` · ${row.periodLabel}` : ""}`, "Espèces", amount(row.amountCents)]),
        ...data.billPayments.map(row => [row.date, "Fournisseur", `${row.supplier} · ${row.label}`, methodLabels[row.method] ?? row.method, amount(row.amountCents)]),
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      filename = `paiements_${suffix}.csv`;
      content = toCsv(["Date", "Nature", "Libellé", "Moyen", "Montant"], rows);
    }
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Export comptable", entityType: "Comptabilité", entityId: null, detail: `${filename}` });
    return { filename, content, mimeType: "text/csv" };
  }),
});
