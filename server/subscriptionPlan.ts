import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { agents, auditLogs, companies, companySubscriptions, customerReminderSettings, saleSettings, subscriptionPlans, userSessions, users } from "../drizzle/schema";
import { cheapestPlanFor, FREE_PLAN_CODE, PLAN_MODULE_IDS, PLAN_MODULE_LABELS, planDefinition, resolvePlanState, type PlanModuleId, type PlanState } from "@shared/plans";
import { parseEnabledProductTypes, serializeEnabledProductTypes } from "@shared/productTypes";
import { companyScope } from "./companyScope";

export type EffectiveLimits = { users?: number; products?: number; warehouses?: number; creditCustomers?: number };
export type EffectivePlan = {
  state: PlanState; planId: number | null; code: string | null; name: string;
  limits: EffectiveLimits; modules: PlanModuleId[] | null; branding: boolean;
  trialEndsAt: Date | null; periodEndsAt: Date | null; graceEndsAt: Date | null; founder: boolean; billingInterval: "monthly" | "annual";
  appliedPlanCode: string | null; hasSubscription: boolean;
};

const LIMIT_KEYS = ["users", "products", "warehouses", "creditCustomers"] as const;

export function parseLimits(value: unknown): EffectiveLimits {
  let parsed: unknown = value;
  if (typeof value === "string") { try { parsed = JSON.parse(value); } catch { return {}; } }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const limits: EffectiveLimits = {};
  for (const key of LIMIT_KEYS) {
    const candidate = (parsed as Record<string, unknown>)[key];
    if (typeof candidate === "number" && Number.isSafeInteger(candidate) && candidate >= 0 && candidate <= 1_000_000) limits[key] = candidate;
  }
  return limits;
}

/** Liste JSON de modules ; absente ou illisible = tous les modules. */
export function parseModules(value: string | null | undefined): PlanModuleId[] | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return null;
    return PLAN_MODULE_IDS.filter(module => parsed.includes(module));
  } catch { return null; }
}

export async function getEffectivePlan(db: any, companyId: number | null): Promise<EffectivePlan> {
  const base = { trialEndsAt: null, periodEndsAt: null, graceEndsAt: null, founder: false, billingInterval: "monthly" as const, appliedPlanCode: null, hasSubscription: false };
  const unrestricted: EffectivePlan = { ...base, state: "legacy", planId: null, code: null, name: "Accès complet", limits: {}, modules: null, branding: false };
  if (companyId === null) return unrestricted;
  const subscription = (await db.select().from(companySubscriptions).where(eq(companySubscriptions.companyId, companyId)).limit(1))[0];
  const { state, usesStoredPlan } = resolvePlanState(subscription);
  const details = subscription ? { trialEndsAt: subscription.trialEndsAt ?? null, periodEndsAt: subscription.currentPeriodEndsAt ?? null, graceEndsAt: subscription.graceEndsAt ?? null, founder: Boolean(subscription.founder), billingInterval: subscription.billingInterval ?? "monthly", appliedPlanCode: subscription.appliedPlanCode ?? null, hasSubscription: true } : base;
  if (state === "legacy") return { ...unrestricted, ...details };
  const plan = usesStoredPlan
    ? (await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, subscription.planId)).limit(1))[0]
    : (await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.code, FREE_PLAN_CODE)).limit(1))[0];
  // Offre introuvable (catalogue pas encore installé) : on ne bloque personne.
  if (!plan) return { ...unrestricted, ...details, state };
  return { ...details, state, planId: plan.id, code: plan.code, name: plan.name, limits: parseLimits(plan.limitsJson), modules: parseModules(plan.modulesJson), branding: Boolean(plan.branding) };
}

export const moduleAllowed = (plan: Pick<EffectivePlan, "modules">, module: PlanModuleId) => plan.modules === null || plan.modules.includes(module);

export function moduleRefusal(module: PlanModuleId) {
  const upgrade = cheapestPlanFor(module);
  return `${PLAN_MODULE_LABELS[module]} n’est pas inclus dans votre offre${upgrade ? ` : disponible dès l’offre ${upgrade.name} (${upgrade.monthlyXof.toLocaleString("fr-FR").replace(/\u202f|\u00a0/g, " ")} FCFA par mois)` : ""}. Voir Paramètres › Abonnement.`;
}

/** À appeler avant d'activer un module (jamais à la désactivation). */
export async function assertModuleAllowed(db: any, companyId: number | null, module: PlanModuleId) {
  const plan = await getEffectivePlan(db, companyId);
  if (!moduleAllowed(plan, module)) throw new TRPCError({ code: "FORBIDDEN", message: moduleRefusal(module) });
}

/**
 * Au changement d'offre (fin d'essai, abonnement non renouvelé), coupe les modules non inclus.
 * Les données restent : réactiver le module après un nouvel abonnement les retrouve telles quelles.
 */
export async function syncPlanModules(db: any, companyId: number | null) {
  if (companyId === null) return null;
  const plan = await getEffectivePlan(db, companyId);
  if (!plan.hasSubscription || plan.code === null || plan.code === plan.appliedPlanCode) return plan;
  const off = (module: PlanModuleId) => !moduleAllowed(plan, module);
  const settings = (await db.select({ enabledProductTypes: saleSettings.enabledProductTypes }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  if (settings) {
    const patch: Record<string, unknown> = {};
    const types = parseEnabledProductTypes(settings.enabledProductTypes);
    const kept = types.filter(type => !off(type as PlanModuleId));
    if (kept.length !== types.length) patch.enabledProductTypes = serializeEnabledProductTypes(kept);
    const flags: Array<[PlanModuleId, string]> = [["variants", "variantsEnabled"], ["regulated", "regulatedProductsEnabled"], ["containers", "returnableContainersEnabled"], ["production", "productionEnabled"], ["orders", "customerOrdersEnabled"], ["runs", "deliveryRunsEnabled"], ["credit", "customerCreditEnabled"], ["portal", "customerPortalEnabled"], ["promotions", "promotionsEnabled"], ["loyalty", "loyaltyEnabled"], ["vouchers", "changeVouchersEnabled"], ["attendance", "attendanceEnabled"], ["contracts", "staffContractsEnabled"]];
    for (const [module, column] of flags) if (off(module)) patch[column] = false;
    if (Object.keys(patch).length) await db.update(saleSettings).set(patch).where(companyScope(saleSettings.companyId, companyId));
  }
  if (plan.limits.users !== undefined) await enforceUserLimit(db, companyId, plan.limits.users, plan.name);
  if (off("reminders")) await db.update(customerReminderSettings).set({ enabled: false }).where(eq(customerReminderSettings.companyId, companyId));
  await db.update(companySubscriptions).set({ appliedPlanCode: plan.code }).where(and(eq(companySubscriptions.companyId, companyId), sql`coalesce(${companySubscriptions.appliedPlanCode}, '') <> ${plan.code}`));
  return { ...plan, appliedPlanCode: plan.code };
}

type ActiveUser = { id: number; role: string | null; lastSignedIn: Date | null };

/** Comptes gardés : le propriétaire, puis les administrateurs, puis les plus récemment connectés. */
export function usersToKeep(rows: ActiveUser[], ownerUserId: number | null, limit: number) {
  const rank = (row: ActiveUser) => row.id === ownerUserId ? 0 : row.role === "admin" ? 1 : 2;
  const sorted = [...rows].sort((a, b) => rank(a) - rank(b) || (b.lastSignedIn?.getTime() ?? 0) - (a.lastSignedIn?.getTime() ?? 0) || a.id - b.id);
  return new Set(sorted.slice(0, Math.max(1, limit)).map(row => row.id));
}

/** Au passage à une offre plus petite : les comptes en trop ne peuvent plus se connecter ; leur historique reste. */
async function enforceUserLimit(db: any, companyId: number, limit: number, planName: string) {
  const rows: ActiveUser[] = await db.select({ id: users.id, role: users.role, lastSignedIn: users.lastSignedIn }).from(users).where(and(companyScope(users.companyId, companyId), eq(users.active, true))).orderBy(desc(users.lastSignedIn));
  if (rows.length <= limit) return 0;
  const owner = (await db.select({ ownerUserId: companies.ownerUserId }).from(companies).where(eq(companies.id, companyId)).limit(1))[0];
  const keep = usersToKeep(rows, owner?.ownerUserId ?? null, limit);
  const removed = rows.filter(row => !keep.has(row.id)).map(row => row.id);
  if (!removed.length) return 0;
  await db.update(users).set({ active: false }).where(inArray(users.id, removed));
  await db.update(userSessions).set({ revokedAt: new Date() }).where(and(inArray(userSessions.userId, removed), isNull(userSessions.revokedAt)));
  await db.update(agents).set({ active: false }).where(and(companyScope(agents.companyId, companyId), inArray(agents.userId, removed)));
  const actor = owner?.ownerUserId ?? [...keep][0];
  if (actor) await db.insert(auditLogs).values({ companyId, actorUserId: actor, action: PLAN_USERS_DEACTIVATED, entityType: "Abonnement SaaS", entityId: String(companyId), detail: `${removed.length} compte${removed.length > 1 ? "s" : ""} désactivé${removed.length > 1 ? "s" : ""} : l’offre ${planName} permet ${limit} utilisateur${limit > 1 ? "s" : ""}. Historique conservé ; réactivables depuis Équipe après passage à une offre supérieure.` });
  return removed.length;
}

export const PLAN_USERS_DEACTIVATED = "Comptes désactivés (offre)";

export const planDisplay = (code: string | null) => planDefinition(code);
