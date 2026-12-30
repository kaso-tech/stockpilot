import { TRPCError } from "@trpc/server";
import { and, eq, gte, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { agentPayments, agents, auditLogs, paymentDueOccurrences, paymentDueSchedules, payrollLines, payrollRuns, remunerationProfiles, saleCommissions, saleSettings, sales, staffContracts, users } from "../../drizzle/schema";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { moneyLabel } from "../moneyLabel";
import { initialRecurringDueAt } from "../paymentDueRules";
import { absenceDeductionCents, computedPayrollAmounts, payrollLineNet } from "../payrollRules";
import { attendanceAbsences } from "./attendance";
import { normalizeDailyDueDay } from "@shared/dailyWeekdays";
import { allowanceEndDate, type AllowanceLimit } from "@shared/staffContracts";
import { applyContractAllowanceLimit } from "../staffContractAllowance";
import { getDefaultWarehouse } from "../warehouseStock";
import { permissionProcedure, router } from "../_core/trpc";
import { assertPaymentAllowed } from "./finance";
import { materializePaymentDueOccurrences, removeFutureUnpaidOccurrences } from "./paymentDues";

async function dbOrThrow() { const db = await getDb(); if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." }); return db; }
type Db = Awaited<ReturnType<typeof dbOrThrow>>;
const period = z.string().regex(/^\d{4}-\d{2}$/);
const key = (type: string, id: number) => `${type}:${id}`;

const CONTRACT_BONUS_NOTE = "Indemnité de fin de contrat";

/**
 * Contrats (module activé) qui touchent la paie du mois : date de fin de l'indemnité journalière et indemnité de fin
 * de contrat d'un contrat terminé dans le mois.
 */
async function contractPayrollTerms(db: Db, companyId: number | null, periodLabel: string) {
  const map = new Map<string, { beneficiaryType: "user" | "agent"; beneficiaryId: number; name: string; allowanceUntil: string | null; indemnityCents: number }>();
  const enabled = (await db.select({ on: saleSettings.staffContractsEnabled }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0]?.on;
  if (!enabled) return map;
  const rows = await db.select().from(staffContracts).where(and(companyScope(staffContracts.companyId, companyId), inArray(staffContracts.status, ["active", "ended"])));
  for (const row of rows.sort((a, b) => a.id - b.id)) {
    const k = key(row.beneficiaryType, row.beneficiaryId);
    const endedThisMonth = row.status === "ended" && row.endedOn?.slice(0, 7) === periodLabel;
    if (row.status === "ended" && !endedThisMonth) continue;
    const until = allowanceEndDate({ allowanceLimit: row.allowanceLimit as AllowanceLimit, allowanceDays: row.allowanceDays, startDate: row.startDate, endDate: row.status === "ended" ? row.endedOn : row.endDate });
    const current = map.get(k);
    map.set(k, { beneficiaryType: row.beneficiaryType, beneficiaryId: row.beneficiaryId, name: current?.name ?? "", allowanceUntil: row.status === "ended" ? (until && row.endedOn && until > row.endedOn ? row.endedOn : until ?? row.endedOn) : until, indemnityCents: (current?.indemnityCents ?? 0) + (endedThisMonth ? row.indemnityDueCents : 0) });
  }
  const needNames = Array.from(map.values()).filter(item => item.indemnityCents > 0);
  for (const item of needNames) {
    const named = item.beneficiaryType === "agent" ? (await db.select({ name: agents.name }).from(agents).where(eq(agents.id, item.beneficiaryId)).limit(1))[0]?.name : (await db.select({ name: users.name }).from(users).where(eq(users.id, item.beneficiaryId)).limit(1))[0]?.name;
    item.name = named || "Membre";
  }
  return map;
}

/** Membres actifs à payer : vendeurs actifs et fiches d’équipe actives, avec leur profil et leurs commissions du mois. */
export async function computedLines(db: Db, companyId: number | null, periodLabel: string) {
  const [sellerRows, agentRows, profiles, commissions] = await Promise.all([
    db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(and(companyScope(users.companyId, companyId), eq(users.role, "seller"), eq(users.active, true))),
    db.select({ id: agents.id, name: agents.name }).from(agents).where(and(companyScope(agents.companyId, companyId), eq(agents.active, true))),
    db.select().from(remunerationProfiles).where(and(companyScope(remunerationProfiles.companyId, companyId), eq(remunerationProfiles.active, true))),
    db.select({ beneficiaryType: saleCommissions.beneficiaryType, beneficiaryId: saleCommissions.beneficiaryId, commissionCents: saleCommissions.commissionCents, createdAt: saleCommissions.createdAt }).from(saleCommissions).innerJoin(sales, eq(sales.id, saleCommissions.saleId)).where(companyScope(sales.companyId, companyId)),
  ]);
  const members = [...sellerRows.map(row => ({ beneficiaryType: "user" as const, beneficiaryId: row.id, name: row.name || row.email || "Vendeur" })), ...agentRows.map(row => ({ beneficiaryType: "agent" as const, beneficiaryId: row.id, name: row.name }))];
  const absences = await attendanceAbsences(db, companyId, periodLabel);
  // Contrats : fin de l'indemnité journalière, et indemnité de fin de contrat ajoutée en prime au mois de fin.
  const contracts = await contractPayrollTerms(db, companyId, periodLabel);
  for (const item of contracts.values()) if (item.indemnityCents > 0 && !members.some(member => key(member.beneficiaryType, member.beneficiaryId) === key(item.beneficiaryType, item.beneficiaryId))) members.push({ beneficiaryType: item.beneficiaryType, beneficiaryId: item.beneficiaryId, name: item.name });
  return members.map(member => {
    const contract = contracts.get(key(member.beneficiaryType, member.beneficiaryId));
    const profile = profiles.find(item => item.beneficiaryType === member.beneficiaryType && item.beneficiaryId === member.beneficiaryId);
    const commission = commissions.filter(item => item.beneficiaryType === member.beneficiaryType && item.beneficiaryId === member.beneficiaryId && item.createdAt.toISOString().slice(0, 7) === periodLabel).reduce((sum, item) => sum + item.commissionCents, 0);
    const amounts = computedPayrollAmounts(profile as any, commission, periodLabel, contract?.allowanceUntil);
    const absence = absences.get(key(member.beneficiaryType, member.beneficiaryId));
    const absenceDays = absence?.absentDays ?? 0;
    return { ...member, ...amounts, bonusCents: contract?.indemnityCents ?? 0, note: contract?.indemnityCents ? CONTRACT_BONUS_NOTE : null, absenceDays, absenceDeductionCents: absence ? absenceDeductionCents(amounts.fixedCents, absence.absentDays, absence.plannedDays) : 0 };
  }).filter(line => line.fixedCents + line.commissionCents + line.allowanceCents + line.bonusCents > 0);
}

/** Paiements de paie de la période par membre (les indemnités versées chaque jour ne réduisent pas la paie du mois). */
export async function paidByBeneficiary(db: Db, companyId: number | null, periodLabel: string) {
  const rows = await db.select({ beneficiaryType: agentPayments.beneficiaryType, beneficiaryId: agentPayments.beneficiaryId, amountCents: agentPayments.amountCents }).from(agentPayments).where(and(companyScope(agentPayments.companyId, companyId), eq(agentPayments.periodLabel, periodLabel), ne(agentPayments.paymentKind, "food_allowance")));
  const map = new Map<string, number>();
  for (const row of rows) map.set(key(row.beneficiaryType, row.beneficiaryId), (map.get(key(row.beneficiaryType, row.beneficiaryId)) ?? 0) + row.amountCents);
  return map;
}

async function loadRun(db: Db, companyId: number | null, runId: number) {
  const run = (await db.select().from(payrollRuns).where(and(eq(payrollRuns.id, runId), companyScope(payrollRuns.companyId, companyId))).limit(1))[0];
  if (!run) throw new TRPCError({ code: "NOT_FOUND", message: "Paie introuvable." });
  return run;
}

/** Échéanciers de salaire et d’indemnité encore gérés dans « À payer » (à reprendre dans la paie et sur les fiches). */
async function legacySchedules(db: Db, companyId: number | null) {
  const rows = await db.select().from(paymentDueSchedules).where(and(companyScope(paymentDueSchedules.companyId, companyId), inArray(paymentDueSchedules.status, ["active", "paused"]), inArray(paymentDueSchedules.scheduleType, ["salary", "food_allowance"])));
  if (!rows.length) return { salary: [], food: [] };
  const profiles = await db.select().from(remunerationProfiles).where(companyScope(remunerationProfiles.companyId, companyId));
  const linked = (row: any) => profiles.find(profile => profile.beneficiaryType === row.beneficiaryType && profile.beneficiaryId === row.beneficiaryId);
  return { salary: rows.filter(row => row.scheduleType === "salary" && row.beneficiaryId), food: rows.filter(row => row.scheduleType === "food_allowance" && row.beneficiaryId && !(linked(row)?.dailyAllowanceCents)) };
}

/**
 * Indemnité journalière versée chaque jour : un paiement récurrent « Indemnité journalière » est tenu à jour dans « À payer »
 * à partir de la fiche ; versée au mois (ou nulle), il est arrêté et l’indemnité passe dans la paie.
 */
export async function syncDailyAllowanceSchedule(db: any, companyId: number, actorUserId: number, beneficiary: { type: "user" | "agent"; id: number; name: string }, profile: { dailyAllowanceCents?: number | null; allowanceWeekdays?: number | null; allowancePayout?: "daily" | "monthly" | null }) {
  // Champs absents (ancien formulaire) : on ne touche à rien.
  if (profile.dailyAllowanceCents === undefined) return;
  // Toutes les primes d’alimentation actives du membre, quel que soit leur rythme : il ne doit en rester qu’une.
  const active = await db.select().from(paymentDueSchedules).where(and(companyScope(paymentDueSchedules.companyId, companyId), eq(paymentDueSchedules.scheduleType, "food_allowance"), eq(paymentDueSchedules.beneficiaryType, beneficiary.type), eq(paymentDueSchedules.beneficiaryId, beneficiary.id), inArray(paymentDueSchedules.status, ["active", "paused"])));
  const archive = async (schedule: { id: number }) => { await db.update(paymentDueSchedules).set({ status: "archived", endsAt: new Date() }).where(eq(paymentDueSchedules.id, schedule.id)); await removeFutureUnpaidOccurrences(db, schedule.id); };
  const amount = profile.dailyAllowanceCents ?? 0;
  // Fiche sans indemnité : seule l’indemnité journalière est arrêtée ; une prime hebdomadaire ou mensuelle
  // (réglée dans « À payer », souvent pour un groupe) reste en place.
  if (amount <= 0) { for (const schedule of active.filter((row: any) => row.recurrence === "daily")) await archive(schedule); return; }
  // Indemnité versée avec la paie du mois : aucune prime ne doit aussi rester dans « À payer » (sinon payée deux fois).
  if ((profile.allowancePayout ?? "daily") !== "daily") { for (const schedule of active) await archive(schedule); return; }
  const amountCents = amount; const dueDay = normalizeDailyDueDay(profile.allowanceWeekdays ?? 6);
  const current = active.filter((row: any) => row.recurrence === "daily").sort((a: any, b: any) => b.id - a.id)[0];
  for (const schedule of active.filter((row: any) => row.id !== current?.id)) await archive(schedule);
  if (current && current.amountCents === amountCents && current.dueDay === dueDay && current.status === "active") return;
  const startsAt = initialRecurringDueAt("daily", dueDay, new Date());
  if (current) {
    await db.update(paymentDueSchedules).set({ amountCents, dueDay, startsAt, status: "active" }).where(eq(paymentDueSchedules.id, current.id));
    await removeFutureUnpaidOccurrences(db, current.id);
    await materializePaymentDueOccurrences(db, { ...current, amountCents, dueDay, startsAt, status: "active" });
    await applyContractAllowanceLimit(db, companyId, beneficiary);
    return;
  }
  const warehouse = await getDefaultWarehouse(db, companyId);
  const result = await db.insert(paymentDueSchedules).values({ companyId, warehouseId: warehouse.id, scheduleType: "food_allowance", title: "Indemnité journalière", expenseCategory: null, beneficiaryType: beneficiary.type, beneficiaryId: beneficiary.id, amountCents, recurrence: "daily", dueDay, startsAt, reminderDaysJson: "[0]", createdByUserId: actorUserId });
  const schedule = (await db.select().from(paymentDueSchedules).where(eq(paymentDueSchedules.id, Number(result[0].insertId))).limit(1))[0];
  if (schedule) await materializePaymentDueOccurrences(db, schedule);
  // Contrat : l'indemnité journalière s'arrête à la date prévue.
  await applyContractAllowanceLimit(db, companyId, beneficiary);
}

export const payrollRunsRouter = router({
  /** Paie d’un mois : lignes, net, déjà payé, reste ; et salaires encore programmés à reprendre. */
  get: permissionProcedure("payroll.manage").input(z.object({ periodLabel: period })).query(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const run = (await db.select().from(payrollRuns).where(and(companyScope(payrollRuns.companyId, ctx.user.companyId), eq(payrollRuns.periodLabel, input.periodLabel))).limit(1))[0] ?? null;
    const legacy = await legacySchedules(db, ctx.user.companyId);
    const legacyCount = legacy.salary.length + legacy.food.length;
    if (!run) { const preview = await computedLines(db, ctx.user.companyId, input.periodLabel); return { run: null, lines: [], preview: { count: preview.length, totalCents: preview.reduce((sum, line) => sum + Math.max(0, line.fixedCents + line.commissionCents + line.allowanceCents - line.absenceDeductionCents), 0) }, legacyCount }; }
    const [lines, paid] = await Promise.all([db.select().from(payrollLines).where(eq(payrollLines.runId, run.id)).orderBy(payrollLines.name), paidByBeneficiary(db, ctx.user.companyId, input.periodLabel)]);
    return { run, lines: lines.map(line => { const netCents = payrollLineNet(line); const paidCents = paid.get(key(line.beneficiaryType, line.beneficiaryId)) ?? 0; return { ...line, netCents, paidCents, remainingCents: Math.max(0, netCents - paidCents) }; }), preview: null, legacyCount };
  }),

  /** Prépare la paie du mois depuis les fiches (salaire fixe, commissions, indemnités cumulées). */
  prepare: permissionProcedure("payroll.manage").input(z.object({ periodLabel: period })).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const existing = (await db.select({ id: payrollRuns.id }).from(payrollRuns).where(and(companyScope(payrollRuns.companyId, ctx.user.companyId), eq(payrollRuns.periodLabel, input.periodLabel))).limit(1))[0];
    if (existing) return { id: existing.id };
    const lines = await computedLines(db, ctx.user.companyId, input.periodLabel);
    const id = await db.transaction(async tx => {
      const result = await tx.insert(payrollRuns).values({ companyId: ctx.user.companyId!, periodLabel: input.periodLabel, createdByUserId: ctx.user.id });
      const runId = Number(result[0].insertId);
      if (lines.length) await tx.insert(payrollLines).values(lines.map(line => ({ runId, companyId: ctx.user.companyId!, beneficiaryType: line.beneficiaryType, beneficiaryId: line.beneficiaryId, name: line.name, fixedCents: line.fixedCents, commissionCents: line.commissionCents, allowanceCents: line.allowanceCents, bonusCents: line.bonusCents, note: line.note, absenceDays: line.absenceDays, absenceDeductionCents: line.absenceDeductionCents })));
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Paie préparée", entityType: "Paie", entityId: String(runId), detail: `Paie ${input.periodLabel} préparée : ${lines.length} membre(s).` });
      return runId;
    });
    return { id };
  }),

  /** Recalcule une paie en préparation (fiches, commissions) en gardant primes, retenues et notes saisies. */
  recalculate: permissionProcedure("payroll.manage").input(z.object({ runId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const run = await loadRun(db, ctx.user.companyId, input.runId);
    if (run.status !== "draft") throw new TRPCError({ code: "BAD_REQUEST", message: "Rouvrez la paie pour la recalculer." });
    const [computed, current] = await Promise.all([computedLines(db, ctx.user.companyId, run.periodLabel), db.select().from(payrollLines).where(eq(payrollLines.runId, run.id))]);
    for (const line of computed) {
      const found = current.find(row => row.beneficiaryType === line.beneficiaryType && row.beneficiaryId === line.beneficiaryId);
      // Prime saisie à la main : gardée. Indemnité de fin de contrat : reprise (ou retirée si la fin a été annulée).
      const contractBonus = found && ((found.note === CONTRACT_BONUS_NOTE) || (!found.bonusCents && !found.note && line.bonusCents)) ? { bonusCents: line.bonusCents, note: line.note } : {};
      if (found) await db.update(payrollLines).set({ name: line.name, fixedCents: line.fixedCents, commissionCents: line.commissionCents, allowanceCents: line.allowanceCents, absenceDays: line.absenceDays, absenceDeductionCents: line.absenceDeductionCents, ...contractBonus }).where(eq(payrollLines.id, found.id));
      else await db.insert(payrollLines).values({ runId: run.id, companyId: ctx.user.companyId!, beneficiaryType: line.beneficiaryType, beneficiaryId: line.beneficiaryId, name: line.name, fixedCents: line.fixedCents, commissionCents: line.commissionCents, allowanceCents: line.allowanceCents, bonusCents: line.bonusCents, note: line.note, absenceDays: line.absenceDays, absenceDeductionCents: line.absenceDeductionCents });
    }
    return { success: true };
  }),

  /** Prime et retenue d’une ligne (paie en préparation). */
  updateLine: permissionProcedure("payroll.manage").input(z.object({ lineId: z.number().int().positive(), bonusCents: z.number().int().min(0).max(1_000_000_000), deductionCents: z.number().int().min(0).max(1_000_000_000), note: z.string().trim().max(300).nullable() })).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const line = (await db.select().from(payrollLines).where(and(eq(payrollLines.id, input.lineId), companyScope(payrollLines.companyId, ctx.user.companyId))).limit(1))[0];
    if (!line) throw new TRPCError({ code: "NOT_FOUND", message: "Ligne de paie introuvable." });
    const run = await loadRun(db, ctx.user.companyId, line.runId);
    if (run.status !== "draft") throw new TRPCError({ code: "BAD_REQUEST", message: "La paie est validée : rouvrez-la pour la modifier." });
    await db.update(payrollLines).set({ bonusCents: input.bonusCents, deductionCents: input.deductionCents, note: input.note }).where(eq(payrollLines.id, line.id));
    return { success: true };
  }),

  /** Valide (fige) ou rouvre la paie. Les paiements déjà faits restent comptés. */
  setStatus: permissionProcedure("payroll.manage").input(z.object({ runId: z.number().int().positive(), status: z.enum(["draft", "validated"]) })).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const run = await loadRun(db, ctx.user.companyId, input.runId);
    await db.update(payrollRuns).set(input.status === "validated" ? { status: "validated", validatedAt: new Date(), validatedByUserId: ctx.user.id } : { status: "draft", validatedAt: null, validatedByUserId: null }).where(eq(payrollRuns.id, run.id));
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: input.status === "validated" ? "Paie validée" : "Paie rouverte", entityType: "Paie", entityId: String(run.id), detail: `Paie ${run.periodLabel}` });
    return { success: true };
  }),

  /** Paie le reste de chaque ligne choisie (toutes si aucune), en une fois ; rejouable sans double paiement. */
  pay: permissionProcedure("payroll.manage").input(z.object({ runId: z.number().int().positive(), lineIds: z.array(z.number().int().positive()).max(500).optional(), operationId: z.string().trim().min(16).max(60), paidAt: z.coerce.date() })).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const run = await loadRun(db, ctx.user.companyId, input.runId);
    if (run.status !== "validated") throw new TRPCError({ code: "BAD_REQUEST", message: "Validez la paie avant de la payer." });
    const [lines, paid] = await Promise.all([db.select().from(payrollLines).where(eq(payrollLines.runId, run.id)), paidByBeneficiary(db, ctx.user.companyId, run.periodLabel)]);
    const toPay = lines.filter(row => !input.lineIds || input.lineIds.includes(row.id)).map(line => payrollLineNet(line) - (paid.get(key(line.beneficiaryType, line.beneficiaryId)) ?? 0)).filter(cents => cents > 0);
    await assertPaymentAllowed(db, ctx.user, toPay);
    const warehouse = await getDefaultWarehouse(db, ctx.user.companyId);
    let count = 0; let totalCents = 0;
    await db.transaction(async tx => {
      for (const line of lines.filter(row => !input.lineIds || input.lineIds.includes(row.id))) {
        const remaining = payrollLineNet(line) - (paid.get(key(line.beneficiaryType, line.beneficiaryId)) ?? 0);
        if (remaining <= 0) continue;
        const operationId = `${input.operationId}-${line.id}`;
        const already = (await tx.select({ id: agentPayments.id }).from(agentPayments).where(and(companyScope(agentPayments.companyId, ctx.user.companyId), eq(agentPayments.operationId, operationId))).limit(1))[0];
        if (already) continue;
        await tx.insert(agentPayments).values({ companyId: ctx.user.companyId, operationId, warehouseId: warehouse.id, beneficiaryType: line.beneficiaryType, beneficiaryId: line.beneficiaryId, paymentKind: "mixed", amountCents: remaining, paidAt: input.paidAt, periodLabel: run.periodLabel, note: `Paie ${run.periodLabel}`, createdByUserId: ctx.user.id });
        count += 1; totalCents += remaining;
      }
      if (count) await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Paie payée", entityType: "Paie", entityId: String(run.id), detail: `Paie ${run.periodLabel} : ${count} paiement(s), ${moneyLabel(totalCents)}.` });
    });
    return { count, totalCents };
  }),

  /**
   * Reprend les salaires et indemnités programmés dans « À payer » : le salaire passe sur la fiche (paie du mois) et
   * l’échéancier est arrêté ; l’indemnité passe sur la fiche (versée chaque jour) et reste payable dans « À payer ».
   */
  importSchedules: permissionProcedure("payroll.manage").mutation(async ({ ctx }) => {
    const db = await dbOrThrow();
    const legacy = await legacySchedules(db, ctx.user.companyId);
    const now = new Date(); const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const profileFor = async (type: "user" | "agent", id: number) => (await db.select().from(remunerationProfiles).where(and(companyScope(remunerationProfiles.companyId, ctx.user.companyId), eq(remunerationProfiles.beneficiaryType, type), eq(remunerationProfiles.beneficiaryId, id))).limit(1))[0];
    let salaries = 0; let allowances = 0;
    for (const schedule of legacy.salary) {
      const type = schedule.beneficiaryType!; const id = schedule.beneficiaryId!;
      const monthly = schedule.recurrence === "weekly" ? Math.round(schedule.amountCents * 52 / 12) : schedule.recurrence === "daily" ? schedule.amountCents * 26 : schedule.amountCents;
      const profile = await profileFor(type, id);
      if (profile) { if (!profile.fixedMonthlyCents) await db.update(remunerationProfiles).set({ fixedMonthlyCents: monthly, remunerationMode: profile.remunerationMode === "commission" ? "fixed_plus_commission" : profile.remunerationMode }).where(eq(remunerationProfiles.id, profile.id)); }
      else await db.insert(remunerationProfiles).values({ companyId: ctx.user.companyId, beneficiaryType: type, beneficiaryId: id, remunerationMode: "fixed", fixedMonthlyCents: monthly, commissionBasis: "revenue", rateBasisPoints: 0, active: true });
      await db.update(paymentDueSchedules).set({ status: "archived", endsAt: now }).where(eq(paymentDueSchedules.id, schedule.id));
      const future = await db.select({ id: paymentDueOccurrences.id }).from(paymentDueOccurrences).where(and(eq(paymentDueOccurrences.scheduleId, schedule.id), gte(paymentDueOccurrences.dueAt, today), eq(paymentDueOccurrences.paidCents, 0)));
      if (future.length) await db.update(paymentDueOccurrences).set({ status: "cancelled", resolvedAt: now }).where(inArray(paymentDueOccurrences.id, future.map(row => row.id)));
      salaries += 1;
    }
    for (const schedule of legacy.food) {
      const type = schedule.beneficiaryType!; const id = schedule.beneficiaryId!;
      const dueDay = schedule.recurrence === "daily" ? schedule.dueDay ?? 6 : 7;
      const profile = await profileFor(type, id);
      if (profile) await db.update(remunerationProfiles).set({ dailyAllowanceCents: schedule.amountCents, allowanceWeekdays: dueDay, allowancePayout: "daily" }).where(eq(remunerationProfiles.id, profile.id));
      else await db.insert(remunerationProfiles).values({ companyId: ctx.user.companyId, beneficiaryType: type, beneficiaryId: id, remunerationMode: "fixed", fixedMonthlyCents: 0, commissionBasis: "revenue", rateBasisPoints: 0, dailyAllowanceCents: schedule.amountCents, allowanceWeekdays: dueDay, allowancePayout: "daily", active: true });
      if (schedule.title !== "Indemnité journalière") await db.update(paymentDueSchedules).set({ title: schedule.title }).where(eq(paymentDueSchedules.id, schedule.id));
      allowances += 1;
    }
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Salaires repris dans la paie", entityType: "Paie", entityId: null, detail: `${salaries} salaire(s) et ${allowances} indemnité(s) repris sur les fiches.` });
    return { salaries, allowances };
  }),
});

/** Paie une ligne de paie validée pour un montant (≤ reste), idempotent par operationId. Utilisé par l’approbation des paiements. */
export async function payPayrollLineInTx(tx: any, ctx: { user: { id: number; companyId: number | null } }, input: { lineId: number; amountCents: number; paidAt: Date; operationId: string }) {
  const line = (await tx.select().from(payrollLines).where(and(eq(payrollLines.id, input.lineId), companyScope(payrollLines.companyId, ctx.user.companyId))).limit(1))[0];
  if (!line) throw new TRPCError({ code: "NOT_FOUND", message: "Ligne de paie introuvable." });
  const run = (await tx.select().from(payrollRuns).where(eq(payrollRuns.id, line.runId)).limit(1))[0];
  if (!run || run.status !== "validated") throw new TRPCError({ code: "BAD_REQUEST", message: "La paie doit être validée avant d’être payée." });
  const already = (await tx.select({ id: agentPayments.id }).from(agentPayments).where(and(companyScope(agentPayments.companyId, ctx.user.companyId), eq(agentPayments.operationId, input.operationId))).limit(1))[0];
  if (already) return { alreadyPaid: true };
  const paid = await paidByBeneficiary(tx, ctx.user.companyId, run.periodLabel);
  const remaining = payrollLineNet(line) - (paid.get(key(line.beneficiaryType, line.beneficiaryId)) ?? 0);
  if (input.amountCents > remaining) throw new TRPCError({ code: "BAD_REQUEST", message: `Le reste à payer est de ${moneyLabel(Math.max(0, remaining))}.` });
  const warehouse = await getDefaultWarehouse(tx, ctx.user.companyId);
  await tx.insert(agentPayments).values({ companyId: ctx.user.companyId, operationId: input.operationId, warehouseId: warehouse.id, beneficiaryType: line.beneficiaryType, beneficiaryId: line.beneficiaryId, paymentKind: "mixed", amountCents: input.amountCents, paidAt: input.paidAt, periodLabel: run.periodLabel, note: `Paie ${run.periodLabel}`, createdByUserId: ctx.user.id });
  return { alreadyPaid: false };
}
