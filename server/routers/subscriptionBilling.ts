import { TRPCError } from "@trpc/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { auditLogs, companies, companySubscriptions, saasPaymentIntents, subscriptionPlans } from "../../drizzle/schema";
import { getDb } from "../db";
import { exportCompanyData, previewCompanyDeletion } from "../backups";
import { getYengaPaySandboxConfig, isYengaPaySandboxPayInEnabled } from "../yengaPayConfig";
import { protectedProcedure, router } from "../_core/trpc";
import { FOUNDER_SLOTS } from "@shared/plans";
import { getCompanyQuotaState } from "../subscriptionQuotas";
import { PLAN_USERS_DEACTIVATED, syncPlanModules } from "../subscriptionPlan";
import { openSales } from "./customerCredit";

const MIN_YENGAPAY_AMOUNT_CENTS = 100;
const checkoutInput = z.object({
  planId: z.number().int().positive(),
  requestKey: z.string().uuid(),
  interval: z.enum(["monthly", "annual"]).default("monthly"),
});

/** Prix à payer pour une offre et une périodicité ; le prix Fondateur reste acquis à vie une fois obtenu. */
export function checkoutPrice(plan: { priceCents: number; annualPriceXof: number; founderPriceXof: number; founderAnnualPriceXof: number }, interval: "monthly" | "annual", founderEligible: boolean) {
  const regular = interval === "annual" ? plan.annualPriceXof : plan.priceCents;
  const founder = interval === "annual" ? plan.founderAnnualPriceXof : plan.founderPriceXof;
  if (founderEligible && founder > 0) return { amount: founder, founder: true };
  return { amount: regular, founder: false };
}

async function founderState(db: any, companyId: number) {
  const [taken, own] = await Promise.all([
    db.select({ total: sql<number>`count(*)` }).from(companySubscriptions).where(eq(companySubscriptions.founder, true)),
    db.select({ founder: companySubscriptions.founder }).from(companySubscriptions).where(eq(companySubscriptions.companyId, companyId)).limit(1),
  ]);
  const slotsLeft = Math.max(0, FOUNDER_SLOTS - Number(taken[0]?.total ?? 0));
  const isFounder = Boolean(own[0]?.founder);
  return { isFounder, eligible: isFounder || slotsLeft > 0 };
}

const yengaPayCreateResponse = z.object({
  id: z.string().trim().min(1).max(180),
  status: z.string().trim().min(1).max(80),
  checkoutPageUrlWithPaymentToken: z.string().url().max(1600),
});

function assertYengaPayCheckoutUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".yengapay.com")) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Le paiement est temporairement indisponible. Réessayez plus tard." });
  }
  return url.toString();
}

async function dbOrThrow() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Le service d’abonnement est temporairement indisponible." });
  return db;
}

async function requireCompanyOwner(db: any, companyId: number, userId: number) {
  const company = (await db.select({ ownerUserId: companies.ownerUserId }).from(companies).where(eq(companies.id, companyId)).limit(1))[0];
  if (!company || company.ownerUserId !== userId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Seul le propriétaire de l’entreprise peut gérer l’abonnement." });
  }
}

function publicIntent(intent: any) {
  return {
    id: intent.id,
    planId: intent.planId,
    amountCents: intent.amountCents,
    currency: intent.currency,
    billingInterval: intent.billingInterval,
    status: intent.status,
    checkoutUrl: intent.checkoutUrl ?? null,
    createdAt: intent.createdAt,
    confirmedAt: intent.confirmedAt ?? null,
  };
}

export const subscriptionBillingRouter = router({
  /** Offre appliquée, pour tous les utilisateurs (bandeau, modules verrouillés, mention sur les tickets). */
  status: protectedProcedure.query(async ({ ctx }) => {
    const db = await dbOrThrow();
    const plan = await syncPlanModules(db, ctx.user.companyId);
    if (!plan) return null;
    let usage: { users: number; products: number; warehouses: number; creditCustomers: number } | null = null;
    if (ctx.user.role === "admin" && ctx.user.companyId !== null) {
      const quota = await getCompanyQuotaState(db, ctx.user.companyId);
      const debtors = new Set((await openSales(db, ctx.user.companyId)).map(item => item.customerId));
      usage = { ...quota.usage, creditCustomers: debtors.size };
    }
    const deactivation = ctx.user.role === "admin" && plan.state !== "trial" ? (await db.select({ detail: auditLogs.detail, createdAt: auditLogs.createdAt }).from(auditLogs).where(and(eq(auditLogs.companyId, ctx.user.companyId!), eq(auditLogs.action, PLAN_USERS_DEACTIVATED))).orderBy(desc(auditLogs.createdAt)).limit(1))[0] ?? null : null;
    const recentDeactivation = deactivation && Date.now() - new Date(deactivation.createdAt).getTime() < 60 * 86_400_000 ? deactivation : null;
    return { state: plan.state, code: plan.code, name: plan.name, limits: plan.limits, modules: plan.modules, branding: plan.branding, trialEndsAt: plan.trialEndsAt, periodEndsAt: plan.periodEndsAt, graceEndsAt: plan.graceEndsAt, founder: plan.founder, billingInterval: plan.billingInterval, usage, recentDeactivation };
  }),

  current: protectedProcedure.query(async ({ ctx }) => {
    const db = await dbOrThrow();
    await requireCompanyOwner(db, ctx.user.companyId, ctx.user.id);
    const [subscription, plans, intents] = await Promise.all([
      db.select().from(companySubscriptions).where(eq(companySubscriptions.companyId, ctx.user.companyId)).limit(1),
      db.select({ id: subscriptionPlans.id, code: subscriptionPlans.code, name: subscriptionPlans.name, description: subscriptionPlans.description, priceCents: subscriptionPlans.priceCents, currency: subscriptionPlans.currency, billingInterval: subscriptionPlans.billingInterval, trialDays: subscriptionPlans.trialDays, annualPriceXof: subscriptionPlans.annualPriceXof, founderPriceXof: subscriptionPlans.founderPriceXof, founderAnnualPriceXof: subscriptionPlans.founderAnnualPriceXof, limitsJson: subscriptionPlans.limitsJson, modulesJson: subscriptionPlans.modulesJson }).from(subscriptionPlans).where(eq(subscriptionPlans.active, true)).orderBy(subscriptionPlans.sortOrder, subscriptionPlans.name),
      db.select().from(saasPaymentIntents).where(eq(saasPaymentIntents.companyId, ctx.user.companyId)).orderBy(desc(saasPaymentIntents.createdAt)).limit(8),
    ]);
    const founder = await founderState(db, ctx.user.companyId);
    return {
      subscription: subscription[0] ?? null,
      founder: { isFounder: founder.isFounder, eligible: founder.eligible },
      plans,
      intents: intents.map(publicIntent),
      checkoutEnabled: isYengaPaySandboxPayInEnabled(),
    };
  }),

  exportTenantData: protectedProcedure.mutation(async ({ ctx }) => {
    const db = await dbOrThrow();
    await requireCompanyOwner(db, ctx.user.companyId, ctx.user.id);
    return exportCompanyData(ctx.user.companyId);
  }),

  previewTenantDeletion: protectedProcedure.mutation(async ({ ctx }) => {
    const db = await dbOrThrow();
    await requireCompanyOwner(db, ctx.user.companyId, ctx.user.id);
    return previewCompanyDeletion(ctx.user.companyId);
  }),

  createCheckout: protectedProcedure.input(checkoutInput).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    await requireCompanyOwner(db, ctx.user.companyId, ctx.user.id);
    if (!isYengaPaySandboxPayInEnabled()) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Le paiement en ligne n’est pas encore disponible." });
    }

    const existing = (await db.select().from(saasPaymentIntents).where(and(eq(saasPaymentIntents.companyId, ctx.user.companyId), eq(saasPaymentIntents.requestKey, input.requestKey))).limit(1))[0];
    if (existing) return { ...publicIntent(existing), reused: true };

    const plan = (await db.select().from(subscriptionPlans).where(and(eq(subscriptionPlans.id, input.planId), eq(subscriptionPlans.active, true))).limit(1))[0];
    if (!plan || plan.billingInterval !== "monthly" || plan.currency !== "XOF") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Cette offre ne peut pas être payée en ligne." });
    }
    const founder = await founderState(db, ctx.user.companyId);
    const price = checkoutPrice(plan, input.interval, founder.eligible);
    if (price.amount < MIN_YENGAPAY_AMOUNT_CENTS) {
      throw new TRPCError({ code: "BAD_REQUEST", message: input.interval === "annual" ? "Cette offre n’est pas proposée à l’année." : "Cette offre est gratuite : aucun paiement n’est nécessaire." });
    }
    const periodLabel = input.interval === "annual" ? "1 an" : "1 mois";

    const reference = `SP-${ctx.user.companyId}-${randomUUID()}`;
    let intentId: number;
    try {
      const insert = await db.insert(saasPaymentIntents).values({
        companyId: ctx.user.companyId,
        planId: plan.id,
        createdByUserId: ctx.user.id,
        requestKey: input.requestKey,
        reference,
        amountCents: price.amount,
        currency: plan.currency,
        billingInterval: input.interval,
        provider: "yengapay",
        status: "created",
      });
      intentId = Number(insert[0].insertId);
    } catch {
      const concurrent = (await db.select().from(saasPaymentIntents).where(and(eq(saasPaymentIntents.companyId, ctx.user.companyId), eq(saasPaymentIntents.requestKey, input.requestKey))).limit(1))[0];
      if (concurrent) return { ...publicIntent(concurrent), reused: true };
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "La demande de paiement n’a pas pu être préparée. Réessayez." });
    }

    const config = getYengaPaySandboxConfig();
    let providerResponse: z.infer<typeof yengaPayCreateResponse>;
    try {
      const response = await fetch(config.paymentIntentUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": config.apiKey },
        body: JSON.stringify({
          paymentAmount: price.amount,
          reference,
          apiEnv: "test",
          articles: [{ title: `${plan.name} · ${periodLabel}${price.founder ? " (prix Fondateur)" : ""}`, description: plan.description ?? `Abonnement ${plan.name}`, price: price.amount }],
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(`YengaPay HTTP ${response.status}`);
      providerResponse = yengaPayCreateResponse.parse(payload);
    } catch (error) {
      await db.update(saasPaymentIntents).set({ status: "failed" }).where(eq(saasPaymentIntents.id, intentId));
      console.warn("[YengaPay] création PayIn SANDBOX indisponible", { companyId: ctx.user.companyId, intentId, reason: error instanceof Error ? error.message : "unknown" });
      throw new TRPCError({ code: "BAD_GATEWAY", message: "Le paiement est temporairement indisponible. Réessayez plus tard." });
    }

    const checkoutUrl = assertYengaPayCheckoutUrl(providerResponse.checkoutPageUrlWithPaymentToken);
    await db.transaction(async (tx: any) => {
      await tx.update(saasPaymentIntents).set({ status: "pending", providerIntentId: providerResponse.id, providerStatus: providerResponse.status, checkoutUrl }).where(and(eq(saasPaymentIntents.id, intentId), eq(saasPaymentIntents.status, "created")));
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Checkout abonnement préparé", entityType: "Abonnement SaaS", entityId: String(intentId), detail: `Intent YengaPay SANDBOX créé pour ${plan.name}, ${plan.priceCents} ${plan.currency}.` });
    });
    return { id: intentId, planId: plan.id, amountCents: price.amount, currency: plan.currency, billingInterval: input.interval, status: "pending" as const, checkoutUrl, createdAt: new Date(), confirmedAt: null, reused: false };
  }),
});
