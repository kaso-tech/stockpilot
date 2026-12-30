import { TRPCError } from "@trpc/server";
import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { agentPayments, agents, auditLogs, remunerationProfiles, saleSettings, staffContracts, users } from "../../drizzle/schema";
import { can } from "@shared/permissions";
import {
  ALLOWANCE_LIMITS, CONTRACT_TYPES, CONTRACT_TYPE_SHORT, END_KINDS, END_KIND_LABELS, INDEMNITY_MODES, addDays, contractError, contractHasNoEnd, contractPhase, daysBetween, endIndemnityCents,
  type ContractType, type IndemnityMode,
} from "@shared/staffContracts";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { fixedRemunerationCents } from "../commerceRules";
import { moneyLabel } from "../moneyLabel";
import { applyContractAllowanceLimit } from "../staffContractAllowance";
import { assertModuleAllowed } from "../subscriptionPlan";
import { adminProcedure, permissionProcedure, protectedProcedure, router } from "../_core/trpc";

type Db = any;
type User = { id: number; companyId: number | null; role?: string | null; permissions?: string[] | null };
type Member = { type: "user" | "agent"; id: number };
type ContractRow = typeof staffContracts.$inferSelect;
const bad = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });
async function requireDb() { const db = await getDb(); if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." }); return db; }

export type ContractSettings = { enabled: boolean; alertDays: number; noticeDays: number; indemnityMode: IndemnityMode; indemnityValue: number; timezone: string };
export async function contractSettings(db: Db, companyId: number | null): Promise<ContractSettings> {
  const row = (await db.select({ enabled: saleSettings.staffContractsEnabled, alertDays: saleSettings.staffContractAlertDays, noticeDays: saleSettings.staffContractNoticeDays, indemnityMode: saleSettings.staffContractIndemnityMode, indemnityValue: saleSettings.staffContractIndemnityValue, timezone: saleSettings.timezone }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  return { enabled: Boolean(row?.enabled), alertDays: row?.alertDays ?? 30, noticeDays: row?.noticeDays ?? 15, indemnityMode: (INDEMNITY_MODES as readonly string[]).includes(row?.indemnityMode ?? "") ? row!.indemnityMode as IndemnityMode : "none", indemnityValue: row?.indemnityValue ?? 0, timezone: row?.timezone || "Africa/Abidjan" };
}

/** Date du jour dans le fuseau de l'entreprise (AAAA-MM-JJ). */
export function todayIn(timezone: string, now = new Date()) {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now); } catch { return now.toISOString().slice(0, 10); }
}

async function requireEnabled(db: Db, companyId: number | null) {
  const settings = await contractSettings(db, companyId);
  if (!settings.enabled) throw bad("Le module « Contrats de l’équipe » n’est pas activé.");
  return settings;
}

async function assertMember(db: Db, companyId: number | null, member: Member) {
  const row = member.type === "agent"
    ? (await db.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.id, member.id), companyScope(agents.companyId, companyId))).limit(1))[0]
    : (await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(and(eq(users.id, member.id), companyScope(users.companyId, companyId))).limit(1))[0];
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Membre de l’équipe introuvable." });
  return { name: (row.name || row.email || "Membre") as string };
}

const memberWhere = (companyId: number | null, member: Member) => and(companyScope(staffContracts.companyId, companyId), eq(staffContracts.beneficiaryType, member.type), eq(staffContracts.beneficiaryId, member.id));

async function loadContract(db: Db, companyId: number | null, id: number): Promise<ContractRow> {
  const row = (await db.select().from(staffContracts).where(and(eq(staffContracts.id, id), companyScope(staffContracts.companyId, companyId))).limit(1))[0];
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Contrat introuvable." });
  return row;
}

/** Salaire fixe mensuel et sommes versées pendant le contrat : base de l'indemnité de fin. */
async function indemnityContext(db: Db, companyId: number | null, contract: ContractRow, endDate: string) {
  const profile = (await db.select().from(remunerationProfiles).where(and(companyScope(remunerationProfiles.companyId, companyId), eq(remunerationProfiles.beneficiaryType, contract.beneficiaryType), eq(remunerationProfiles.beneficiaryId, contract.beneficiaryId))).limit(1))[0];
  const paid = await db.select({ amountCents: agentPayments.amountCents }).from(agentPayments).where(and(companyScope(agentPayments.companyId, companyId), eq(agentPayments.beneficiaryType, contract.beneficiaryType), eq(agentPayments.beneficiaryId, contract.beneficiaryId), gte(agentPayments.paidAt, new Date(`${contract.startDate}T00:00:00.000Z`)), lte(agentPayments.paidAt, new Date(`${endDate}T23:59:59.999Z`))));
  return {
    monthlySalaryCents: profile ? fixedRemunerationCents(profile.remunerationMode, profile.fixedMonthlyCents) : 0,
    paidDuringContractCents: paid.reduce((sum: number, row: { amountCents: number }) => sum + row.amountCents, 0),
    startDate: contract.startDate, endDate,
  };
}

const contractTermsInput = z.object({
  contractType: z.enum(CONTRACT_TYPES),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  trialEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  noticeDays: z.number().int().min(0).max(365),
  indemnityMode: z.enum(INDEMNITY_MODES),
  indemnityValue: z.number().int().min(0).max(2_000_000_000),
  allowanceLimit: z.enum(ALLOWANCE_LIMITS),
  allowanceDays: z.number().int().min(1).max(3660).nullable(),
  note: z.string().trim().max(500).nullable(),
});
type ContractTerms = z.infer<typeof contractTermsInput>;
const memberInput = z.object({ beneficiaryType: z.enum(["user", "agent"]), beneficiaryId: z.number().int().positive() });

function normalizedTerms(input: ContractTerms) {
  const terms = { ...input, endDate: contractHasNoEnd(input.contractType as ContractType) ? null : input.endDate, allowanceDays: input.allowanceLimit === "days" ? input.allowanceDays : null, indemnityValue: input.indemnityMode === "none" ? 0 : input.indemnityValue };
  const error = contractError(terms);
  if (error) throw bad(error);
  return terms;
}

function contractView(row: ContractRow, settings: ContractSettings, today: string) {
  const phase = contractPhase(row, today, settings.alertDays);
  // Fin enregistrée mais pas encore atteinte : le membre est en préavis jusqu'à la date effective.
  const inNotice = row.status === "ended" && Boolean(row.endedOn && row.endedOn >= today);
  return { ...row, phase, inNotice, daysLeft: row.status === "active" && row.endDate ? daysBetween(today, row.endDate) : inNotice ? daysBetween(today, row.endedOn!) : null };
}

const audit = (db: Db, user: User, action: string, id: number, detail: string) => db.insert(auditLogs).values({ companyId: user.companyId, actorUserId: user.id, action, entityType: "Contrat", entityId: String(id), detail });

export const staffContractsRouter = router({
  settings: protectedProcedure.query(async ({ ctx }) => {
    const db = await requireDb();
    const settings = await contractSettings(db, ctx.user.companyId);
    return { ...settings, today: todayIn(settings.timezone) };
  }),

  saveSettings: adminProcedure.input(z.object({ enabled: z.boolean(), alertDays: z.number().int().min(1).max(180), noticeDays: z.number().int().min(0).max(365), indemnityMode: z.enum(INDEMNITY_MODES), indemnityValue: z.number().int().min(0).max(2_000_000_000) })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.enabled) await assertModuleAllowed(db, ctx.user.companyId, "contracts");
    if (input.indemnityMode === "percent_paid" && input.indemnityValue > 10_000) throw bad("Le pourcentage ne peut pas dépasser 100 %.");
    const values = { staffContractsEnabled: input.enabled, staffContractAlertDays: input.alertDays, staffContractNoticeDays: input.noticeDays, staffContractIndemnityMode: input.indemnityMode, staffContractIndemnityValue: input.indemnityMode === "none" ? 0 : input.indemnityValue, updatedByUserId: ctx.user.id };
    const row = (await db.select({ id: saleSettings.id }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
    if (row) await db.update(saleSettings).set(values).where(eq(saleSettings.id, row.id));
    else await db.insert(saleSettings).values({ companyId: ctx.user.companyId, ...values });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Réglages des contrats", entityType: "Réglages", entityId: "contrats", detail: input.enabled ? `Contrats activés : alerte ${input.alertDays} j avant la fin, préavis par défaut ${input.noticeDays} j.` : "Contrats de l’équipe désactivés." });
    return { success: true };
  }),

  /** Contrat en cours et historique d'un membre. */
  forMember: permissionProcedure("team.view").input(memberInput).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const settings = await contractSettings(db, ctx.user.companyId);
    if (!settings.enabled) return { enabled: false as const, current: null, history: [], settings: { ...settings, today: todayIn(settings.timezone) }, canManage: false };
    const member = { type: input.beneficiaryType, id: input.beneficiaryId };
    await assertMember(db, ctx.user.companyId, member);
    const rows: ContractRow[] = await db.select().from(staffContracts).where(memberWhere(ctx.user.companyId, member)).orderBy(desc(staffContracts.startDate), desc(staffContracts.id));
    const today = todayIn(settings.timezone);
    const views = rows.map(row => contractView(row, settings, today));
    const current = views.find(row => row.status === "active") ?? views.find(row => row.inNotice) ?? null;
    return { enabled: true as const, current, history: views.filter(row => row !== current), settings: { ...settings, today }, canManage: can(ctx.user.role, "team.manage", ctx.user.permissions) };
  }),

  /** Crée le contrat d'un membre (s'il n'en a pas en cours) ou corrige le contrat en cours. */
  save: permissionProcedure("team.manage").input(memberInput.extend({ contractId: z.number().int().positive().nullable(), terms: contractTermsInput })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    await requireEnabled(db, ctx.user.companyId);
    const member = { type: input.beneficiaryType, id: input.beneficiaryId };
    const { name } = await assertMember(db, ctx.user.companyId, member);
    const terms = normalizedTerms(input.terms);
    let id: number;
    if (input.contractId) {
      const current = await loadContract(db, ctx.user.companyId, input.contractId);
      if (current.beneficiaryType !== member.type || current.beneficiaryId !== member.id) throw bad("Ce contrat appartient à un autre membre.");
      if (current.status !== "active") throw bad("Un contrat terminé ne se modifie plus.");
      await db.update(staffContracts).set(terms).where(eq(staffContracts.id, current.id));
      id = current.id;
      await audit(db, ctx.user, "Contrat modifié", id, `Contrat de ${name} modifié (${CONTRACT_TYPE_SHORT[terms.contractType]}, du ${terms.startDate}${terms.endDate ? ` au ${terms.endDate}` : ""}).`);
    } else {
      const open = (await db.select({ id: staffContracts.id }).from(staffContracts).where(and(memberWhere(ctx.user.companyId, member), eq(staffContracts.status, "active"))).limit(1))[0];
      if (open) throw bad("Ce membre a déjà un contrat en cours : modifiez-le, renouvelez-le ou mettez-y fin.");
      const result = await db.insert(staffContracts).values({ companyId: ctx.user.companyId!, beneficiaryType: member.type, beneficiaryId: member.id, ...terms, createdByUserId: ctx.user.id });
      id = Number(result[0].insertId);
      await audit(db, ctx.user, "Contrat créé", id, `Contrat ${CONTRACT_TYPE_SHORT[terms.contractType]} de ${name} à partir du ${terms.startDate}${terms.endDate ? ` jusqu’au ${terms.endDate}` : ""}.`);
    }
    await applyContractAllowanceLimit(db, ctx.user.companyId, member);
    return { id };
  }),

  /** Renouvelle : l'ancien contrat est clos à sa date de fin (ou la veille du nouveau début) et un nouveau commence. */
  renew: permissionProcedure("team.manage").input(z.object({ contractId: z.number().int().positive(), terms: contractTermsInput })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    await requireEnabled(db, ctx.user.companyId);
    const current = await loadContract(db, ctx.user.companyId, input.contractId);
    if (current.status !== "active") throw bad("Seul un contrat en cours peut être renouvelé.");
    const member = { type: current.beneficiaryType, id: current.beneficiaryId };
    const { name } = await assertMember(db, ctx.user.companyId, member);
    const terms = normalizedTerms(input.terms);
    if (terms.startDate <= current.startDate) throw bad("Le nouveau contrat doit commencer après le début du contrat actuel.");
    const id = await db.transaction(async (tx: Db) => {
      await tx.update(staffContracts).set({ status: "renewed", endedOn: addDays(terms.startDate, -1), endKind: "term" }).where(eq(staffContracts.id, current.id));
      const result = await tx.insert(staffContracts).values({ companyId: ctx.user.companyId!, beneficiaryType: member.type, beneficiaryId: member.id, ...terms, renewedFromId: current.id, createdByUserId: ctx.user.id });
      return Number(result[0].insertId);
    });
    await audit(db, ctx.user, "Contrat renouvelé", id, `Contrat de ${name} renouvelé : ${CONTRACT_TYPE_SHORT[terms.contractType]} du ${terms.startDate}${terms.endDate ? ` au ${terms.endDate}` : " sans date de fin"}.`);
    await applyContractAllowanceLimit(db, ctx.user.companyId, member);
    return { id };
  }),

  /** Aperçu de la fin : date effective (préavis compris) et indemnité calculée selon le contrat. */
  endPreview: permissionProcedure("team.view").input(z.object({ contractId: z.number().int().positive(), endKind: z.enum(END_KINDS), noticeGivenOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), withNotice: z.boolean() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    await requireEnabled(db, ctx.user.companyId);
    const contract = await loadContract(db, ctx.user.companyId, input.contractId);
    const endedOn = input.withNotice ? addDays(input.noticeGivenOn, contract.noticeDays) : input.noticeGivenOn;
    const context = await indemnityContext(db, ctx.user.companyId, contract, endedOn);
    return { endedOn, indemnityCents: endIndemnityCents({ indemnityMode: contract.indemnityMode as IndemnityMode, indemnityValue: contract.indemnityValue }, context), ...context };
  }),

  /** Met fin au contrat : date effective, motif, indemnité (calculée ou ajustée) ajoutée à la paie du mois de fin. */
  terminate: permissionProcedure("team.manage").input(z.object({
    contractId: z.number().int().positive(), endKind: z.enum(END_KINDS), noticeGivenOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), endedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    indemnityCents: z.number().int().min(0).max(2_000_000_000), reason: z.string().trim().max(300).nullable(), deactivate: z.boolean(),
  })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    await requireEnabled(db, ctx.user.companyId);
    const contract = await loadContract(db, ctx.user.companyId, input.contractId);
    if (contract.status !== "active") throw bad("Ce contrat est déjà terminé.");
    if (input.endedOn < input.noticeGivenOn) throw bad("La fin effective ne peut pas précéder la date de l’annonce.");
    if (input.endedOn < contract.startDate) throw bad("La fin ne peut pas précéder le début du contrat.");
    const member = { type: contract.beneficiaryType, id: contract.beneficiaryId };
    const { name } = await assertMember(db, ctx.user.companyId, member);
    await db.update(staffContracts).set({ status: "ended", endKind: input.endKind, noticeGivenOn: input.noticeGivenOn, endedOn: input.endedOn, endReason: input.reason, indemnityDueCents: input.indemnityCents }).where(eq(staffContracts.id, contract.id));
    // Fiche désactivée seulement si la fin est déjà passée ou aujourd'hui : sinon le membre travaille jusqu'à la date prévue.
    const settings = await contractSettings(db, ctx.user.companyId);
    const today = todayIn(settings.timezone);
    if (input.deactivate && input.endedOn <= today) {
      // Comme « Retirer » : fiche désactivée, et son accès à l'application coupé ; l'historique reste.
      if (member.type === "agent") {
        await db.update(agents).set({ active: false }).where(and(eq(agents.id, member.id), companyScope(agents.companyId, ctx.user.companyId)));
        const linked = (await db.select({ userId: agents.userId }).from(agents).where(eq(agents.id, member.id)).limit(1))[0];
        if (linked?.userId) await db.update(users).set({ active: false }).where(and(eq(users.id, linked.userId), companyScope(users.companyId, ctx.user.companyId)));
      } else if (member.id !== ctx.user.id) await db.update(users).set({ active: false }).where(and(eq(users.id, member.id), eq(users.role, "seller"), companyScope(users.companyId, ctx.user.companyId)));
    }
    await audit(db, ctx.user, "Fin de contrat", contract.id, `Fin du contrat de ${name} le ${input.endedOn} (${END_KIND_LABELS[input.endKind]})${input.indemnityCents ? `, indemnité ${moneyLabel(input.indemnityCents)} ajoutée à la paie ${input.endedOn.slice(0, 7)}` : ""}.`);
    await applyContractAllowanceLimit(db, ctx.user.companyId, member);
    return { success: true, endedOn: input.endedOn };
  }),

  /** Annule une fin de contrat saisie par erreur (le contrat repart en cours). */
  reopen: permissionProcedure("team.manage").input(z.object({ contractId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    await requireEnabled(db, ctx.user.companyId);
    const contract = await loadContract(db, ctx.user.companyId, input.contractId);
    if (contract.status !== "ended") throw bad("Seul un contrat terminé peut être rouvert.");
    const member = { type: contract.beneficiaryType, id: contract.beneficiaryId };
    const open = (await db.select({ id: staffContracts.id }).from(staffContracts).where(and(memberWhere(ctx.user.companyId, member), eq(staffContracts.status, "active"))).limit(1))[0];
    if (open) throw bad("Ce membre a déjà un autre contrat en cours.");
    const { name } = await assertMember(db, ctx.user.companyId, member);
    await db.update(staffContracts).set({ status: "active", endKind: null, noticeGivenOn: null, endedOn: null, endReason: null, indemnityDueCents: 0 }).where(eq(staffContracts.id, contract.id));
    await audit(db, ctx.user, "Fin de contrat annulée", contract.id, `Fin du contrat de ${name} annulée : le contrat est de nouveau en cours.`);
    await applyContractAllowanceLimit(db, ctx.user.companyId, member);
    return { success: true };
  }),

  /** Contrats en cours de l'équipe (pour les badges de la liste). */
  list: permissionProcedure("team.view").query(async ({ ctx }) => {
    const db = await requireDb();
    const settings = await contractSettings(db, ctx.user.companyId);
    if (!settings.enabled) return { enabled: false, rows: [] };
    const today = todayIn(settings.timezone);
    const rows: ContractRow[] = await db.select().from(staffContracts).where(and(companyScope(staffContracts.companyId, ctx.user.companyId), eq(staffContracts.status, "active")));
    return { enabled: true, rows: rows.map(row => { const view = contractView(row, settings, today); return { id: row.id, beneficiaryType: row.beneficiaryType, beneficiaryId: row.beneficiaryId, contractType: row.contractType, endDate: row.endDate, phase: view.phase, daysLeft: view.daysLeft }; }) };
  }),
});

/** Cloche : contrats qui finissent bientôt, échus sans décision, période d'essai qui se termine. */
export async function staffContractNotifications(db: Db, user: User) {
  if (!can(user.role, "team.view", user.permissions)) return [];
  const settings = await contractSettings(db, user.companyId);
  if (!settings.enabled) return [];
  const today = todayIn(settings.timezone);
  const rows: ContractRow[] = await db.select().from(staffContracts).where(and(companyScope(staffContracts.companyId, user.companyId), eq(staffContracts.status, "active")));
  if (!rows.length) return [];
  const agentIds = rows.filter(row => row.beneficiaryType === "agent").map(row => row.beneficiaryId);
  const userIds = rows.filter(row => row.beneficiaryType === "user").map(row => row.beneficiaryId);
  const [agentNames, userNames] = await Promise.all([
    agentIds.length ? db.select({ id: agents.id, name: agents.name, active: agents.active }).from(agents).where(inArray(agents.id, agentIds)) : [],
    userIds.length ? db.select({ id: users.id, name: users.name, email: users.email, active: users.active }).from(users).where(inArray(users.id, userIds)) : [],
  ]);
  const who = (row: ContractRow) => { const found = row.beneficiaryType === "agent" ? agentNames.find((item: any) => item.id === row.beneficiaryId) : userNames.find((item: any) => item.id === row.beneficiaryId); return found && found.active !== false ? (found.name || found.email || "Membre") as string : null; };
  const href = (row: ContractRow) => `/agents/${row.beneficiaryType}/${row.beneficiaryId}`;
  const items: Array<{ key: string; title: string; detail: string; path: string; tone: "rose" | "amber" | "violet"; at: string }> = [];
  for (const row of rows) {
    const name = who(row);
    if (!name) continue;
    const type = CONTRACT_TYPE_SHORT[row.contractType as ContractType] ?? "Contrat";
    if (row.endDate && row.endDate < today) items.push({ key: `contract-expired-${row.id}`, title: "Contrat arrivé à son terme", detail: `${type} de ${name} terminé le ${frDay(row.endDate)} : renouvelez-le ou mettez-y fin.`, path: href(row), tone: "rose", at: `${row.endDate}T08:00:00Z` });
    else if (row.endDate && daysBetween(today, row.endDate) <= settings.alertDays) { const left = daysBetween(today, row.endDate); items.push({ key: `contract-ending-${row.id}-${row.endDate}`, title: "Contrat bientôt terminé", detail: `${type} de ${name} : fin ${left === 0 ? "aujourd’hui" : `dans ${left} jour${left > 1 ? "s" : ""}`} (${frDay(row.endDate)}).`, path: href(row), tone: "amber", at: `${addDays(row.endDate, -settings.alertDays)}T08:00:00Z` }); }
    if (row.trialEndDate && row.trialEndDate >= today && daysBetween(today, row.trialEndDate) <= 7) { const left = daysBetween(today, row.trialEndDate); items.push({ key: `contract-trial-${row.id}-${row.trialEndDate}`, title: "Fin de période d’essai", detail: `Essai de ${name} : se termine ${left === 0 ? "aujourd’hui" : `dans ${left} jour${left > 1 ? "s" : ""}`}. Confirmez ou mettez fin.`, path: href(row), tone: "violet", at: `${addDays(row.trialEndDate, -7)}T08:00:00Z` }); }
  }
  // Préavis terminé : la fiche est encore active, à désactiver (rappel pendant 7 jours).
  const ended: ContractRow[] = await db.select().from(staffContracts).where(and(companyScope(staffContracts.companyId, user.companyId), eq(staffContracts.status, "ended"), gte(staffContracts.endedOn, addDays(today, -7)), lte(staffContracts.endedOn, today)));
  if (ended.length) {
    const endedAgents = ended.filter(row => row.beneficiaryType === "agent").map(row => row.beneficiaryId);
    const endedUsers = ended.filter(row => row.beneficiaryType === "user").map(row => row.beneficiaryId);
    const [a2, u2] = await Promise.all([
      endedAgents.length ? db.select({ id: agents.id, name: agents.name, active: agents.active }).from(agents).where(inArray(agents.id, endedAgents)) : [],
      endedUsers.length ? db.select({ id: users.id, name: users.name, email: users.email, active: users.active }).from(users).where(inArray(users.id, endedUsers)) : [],
    ]);
    for (const row of ended) {
      const found: any = row.beneficiaryType === "agent" ? a2.find((item: any) => item.id === row.beneficiaryId) : u2.find((item: any) => item.id === row.beneficiaryId);
      if (!found || found.active === false) continue;
      items.push({ key: `contract-left-${row.id}`, title: "Fin de contrat effective", detail: `Le contrat de ${found.name || found.email || "ce membre"} s’est terminé le ${frDay(row.endedOn!)} : désactivez sa fiche s’il a quitté l’entreprise.`, path: href(row), tone: "rose", at: `${row.endedOn}T08:00:00Z` });
    }
  }
  return items;
}

const frDay = (day: string) => { const [y, m, d] = day.split("-"); return `${d}/${m}/${y}`; };
