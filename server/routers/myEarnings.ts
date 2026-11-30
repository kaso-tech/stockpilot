import { TRPCError } from "@trpc/server";
import { and, desc, eq, gte } from "drizzle-orm";
import { z } from "zod";
import { agentPayments, agents, payrollLines, payrollRuns, remunerationProfiles, saleCommissions, sales } from "../../drizzle/schema";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { memberEarnings } from "../payrollRules";
import { protectedProcedure, router } from "../_core/trpc";

async function dbOrThrow() { const db = await getDb(); if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." }); return db; }
type Db = Awaited<ReturnType<typeof dbOrThrow>>;
type Member = { beneficiaryType: "user" | "agent"; beneficiaryId: number; name: string; since: string };

const monthOf = (date: Date) => date.toISOString().slice(0, 7);
const currentMonth = () => monthOf(new Date());
/** Les 12 derniers mois, du plus récent au plus ancien. */
export function lastMonths(from: string, count = 12) {
  const [year, month] = from.split("-").map(Number);
  return Array.from({ length: count }, (_, index) => { const date = new Date(Date.UTC(year, month - 1 - index, 1)); return monthOf(date); });
}

/**
 * Fiche d’équipe du compte connecté : un vendeur est payé sur son compte, les autres membres (agent commercial,
 * caissier, autre fonction) sur leur fiche d’équipe liée au compte.
 */
export async function memberForUser(db: Db, user: { id: number; role: string; name?: string | null; companyId: number | null; createdAt?: Date }): Promise<Member | null> {
  if (user.role === "seller") return { beneficiaryType: "user", beneficiaryId: user.id, name: user.name || "Vendeur", since: monthOf(user.createdAt ?? new Date()) };
  const agent = (await db.select({ id: agents.id, name: agents.name, active: agents.active, createdAt: agents.createdAt }).from(agents).where(and(eq(agents.userId, user.id), companyScope(agents.companyId, user.companyId))).limit(1))[0];
  return agent?.active ? { beneficiaryType: "agent", beneficiaryId: agent.id, name: agent.name, since: monthOf(agent.createdAt) } : null;
}

/** Gains d’un membre sur plusieurs mois (même calcul que « Paie du mois »). */
export async function earningsFor(db: Db, companyId: number | null, member: Pick<Member, "beneficiaryType" | "beneficiaryId">, months: string[]) {
  const oldest = months[months.length - 1];
  const since = new Date(`${oldest}-01T00:00:00.000Z`);
  const [profile, commissions, payments, runs] = await Promise.all([
    db.select().from(remunerationProfiles).where(and(companyScope(remunerationProfiles.companyId, companyId), eq(remunerationProfiles.beneficiaryType, member.beneficiaryType), eq(remunerationProfiles.beneficiaryId, member.beneficiaryId))).limit(1),
    db.select({ saleId: saleCommissions.saleId, commissionCents: saleCommissions.commissionCents, createdAt: saleCommissions.createdAt, invoiceNumber: sales.invoiceNumber, channel: sales.channel, status: sales.status, totalCents: sales.totalCents, saleDate: sales.createdAt })
      .from(saleCommissions).innerJoin(sales, eq(sales.id, saleCommissions.saleId))
      .where(and(companyScope(sales.companyId, companyId), eq(saleCommissions.beneficiaryType, member.beneficiaryType), eq(saleCommissions.beneficiaryId, member.beneficiaryId), gte(saleCommissions.createdAt, since)))
      .orderBy(desc(saleCommissions.createdAt)),
    db.select({ id: agentPayments.id, amountCents: agentPayments.amountCents, paymentKind: agentPayments.paymentKind, periodLabel: agentPayments.periodLabel, paidAt: agentPayments.paidAt })
      .from(agentPayments).where(and(companyScope(agentPayments.companyId, companyId), eq(agentPayments.beneficiaryType, member.beneficiaryType), eq(agentPayments.beneficiaryId, member.beneficiaryId))).orderBy(desc(agentPayments.paidAt)),
    db.select({ id: payrollRuns.id, periodLabel: payrollRuns.periodLabel, status: payrollRuns.status }).from(payrollRuns).where(and(companyScope(payrollRuns.companyId, companyId), gte(payrollRuns.periodLabel, oldest))),
  ]);
  const runIds = runs.map(run => run.id);
  const lines = runIds.length ? await db.select().from(payrollLines).where(and(companyScope(payrollLines.companyId, companyId), eq(payrollLines.beneficiaryType, member.beneficiaryType), eq(payrollLines.beneficiaryId, member.beneficiaryId))) : [];
  const activeProfile = profile[0]?.active ? profile[0] : null;
  return months.map(periodLabel => {
    const run = runs.find(item => item.periodLabel === periodLabel) ?? null;
    const line = run ? lines.find(item => item.runId === run.id) ?? null : null;
    const monthCommissions = commissions.filter(item => monthOf(item.createdAt) === periodLabel);
    const paidCents = payments.filter(item => item.periodLabel === periodLabel && item.paymentKind !== "food_allowance").reduce((sum, item) => sum + item.amountCents, 0);
    const dailyAllowancePaidCents = payments.filter(item => item.periodLabel === periodLabel && item.paymentKind === "food_allowance").reduce((sum, item) => sum + item.amountCents, 0);
    const earnings = memberEarnings({ line, runStatus: run?.status ?? null, profile: activeProfile as any, commissionCents: monthCommissions.reduce((sum, item) => sum + item.commissionCents, 0), periodLabel, paidCents });
    return {
      periodLabel, ...earnings, dailyAllowancePaidCents,
      commissionSales: monthCommissions.map(item => ({ saleId: item.saleId, invoiceNumber: item.invoiceNumber, channel: item.channel, status: item.status, totalCents: item.totalCents, saleDate: item.saleDate, commissionCents: item.commissionCents })),
      payments: payments.filter(item => item.periodLabel === periodLabel || (!item.periodLabel && monthOf(item.paidAt) === periodLabel)).map(item => ({ id: item.id, amountCents: item.amountCents, paymentKind: item.paymentKind, paidAt: item.paidAt })),
    };
  }).map(month => ({ ...month, profile: activeProfile ? { mode: activeProfile.remunerationMode, fixedMonthlyCents: activeProfile.fixedMonthlyCents, commissionBasis: activeProfile.commissionBasis, rateBasisPoints: activeProfile.rateBasisPoints, dailyAllowanceCents: activeProfile.dailyAllowanceCents ?? 0, allowancePayout: activeProfile.allowancePayout ?? "monthly" } : null }));
}

const periodInput = z.object({ periodLabel: z.string().regex(/^\d{4}-\d{2}$/).optional() }).optional();

/** « Mes gains » : uniquement les gains du compte connecté. Aucun prix d’achat ni marge. */
export const myEarningsRouter = router({
  get: protectedProcedure.input(periodInput).query(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const member = await memberForUser(db, ctx.user);
    if (!member) return { member: null };
    const now = currentMonth();
    // Historique à partir du mois d’arrivée du membre (pas de salaire « dû » avant son embauche).
    const months = lastMonths(now).filter(item => item >= member.since || item === now);
    const selected = input?.periodLabel && months.includes(input.periodLabel) ? input.periodLabel : now;
    const all = await earningsFor(db, ctx.user.companyId, member, months);
    const month = all.find(item => item.periodLabel === selected)!;
    return {
      member: { name: member.name },
      periodLabel: selected,
      months,
      month,
      history: all.map(item => ({ periodLabel: item.periodLabel, status: item.status, netCents: item.netCents, paidCents: item.paidCents, remainingCents: item.remainingCents })),
    };
  }),
  /** Résumé du mois en cours pour les cartes des accueils. */
  summary: protectedProcedure.query(async ({ ctx }) => {
    const db = await dbOrThrow();
    const member = await memberForUser(db, ctx.user);
    if (!member) return null;
    const [month] = await earningsFor(db, ctx.user.companyId, member, [currentMonth()]);
    return { periodLabel: month.periodLabel, status: month.status, commissionCents: month.commissionCents, commissionSalesCount: month.commissionSales.length, netCents: month.netCents, paidCents: month.paidCents, remainingCents: month.remainingCents, hasProfile: Boolean(month.profile) };
  }),
});
