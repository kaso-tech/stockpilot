import { TRPCError } from "@trpc/server";
import { assertModuleAllowed } from "../subscriptionPlan";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, customers, loyaltyLedger, promotions, saleItems, saleSettings, sales } from "../../drizzle/schema";
import { can } from "@shared/permissions";
import { earnedPoints, promotionRunning, type LoyaltyRules, type PromotionRule } from "@shared/promotions";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { adminProcedure, permissionProcedure, protectedProcedure, router } from "../_core/trpc";

type Tx = any;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const today = () => new Date().toISOString().slice(0, 10);

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

export async function promoSettings(db: Tx, companyId: number | null) {
  const row = (await db.select({ promotionsEnabled: saleSettings.promotionsEnabled, loyaltyEnabled: saleSettings.loyaltyEnabled, earnPerCents: saleSettings.loyaltyEarnPerCents, pointValueCents: saleSettings.loyaltyPointValueCents, minRedeemPoints: saleSettings.loyaltyMinRedeemPoints }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  const loyalty: LoyaltyRules = { enabled: Boolean(row?.loyaltyEnabled), earnPerCents: Number(row?.earnPerCents ?? 100000), pointValueCents: Number(row?.pointValueCents ?? 1000), minRedeemPoints: Number(row?.minRedeemPoints ?? 100) };
  return { promotionsEnabled: Boolean(row?.promotionsEnabled), loyalty };
}

const toRule = (row: any): PromotionRule => {
  let productIds: number[] = [];
  try { productIds = row.productIdsJson ? (JSON.parse(row.productIdsJson) as unknown[]).map(Number).filter(Number.isInteger) : []; } catch { productIds = []; }
  return { id: row.id, name: row.name, kind: row.kind, value: row.value, minQuantity: Number(row.minQuantity ?? 0), buyQuantity: row.buyQuantity, freeQuantity: row.freeQuantity, scope: row.scope, category: row.category, productIds, channel: row.channel, customerType: row.customerType, startDate: row.startDate, endDate: row.endDate, active: row.active };
};

/** Promotions en cours (vide si le module est désactivé). */
export async function runningPromotions(db: Tx, companyId: number | null): Promise<PromotionRule[]> {
  const settings = await promoSettings(db, companyId);
  if (!settings.promotionsEnabled) return [];
  const rows = await db.select().from(promotions).where(and(companyScope(promotions.companyId, companyId), eq(promotions.active, true)));
  return rows.map(toRule).filter((rule: PromotionRule) => promotionRunning(rule, today()));
}

async function applyPoints(tx: Tx, companyId: number, customerId: number, saleId: number | null, kind: "earn" | "reverse_earn" | "redeem" | "refund_redeem" | "adjust", points: number, userId: number | null, note: string | null, requirePositiveBalance = false) {
  if (!points) return;
  const customer = (await tx.select({ points: customers.loyaltyPoints }).from(customers).where(and(eq(customers.id, customerId), companyScope(customers.companyId, companyId))).limit(1).for("update"))[0];
  if (!customer) return;
  const balance = customer.points + points;
  if (requirePositiveBalance && balance < 0) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Le client n’a plus que ${customer.points} point(s) : retirez les points de la vente ou recréez-la.` });
  await tx.update(customers).set({ loyaltyPoints: balance }).where(eq(customers.id, customerId));
  await tx.insert(loyaltyLedger).values({ companyId, customerId, saleId, kind, points, balanceAfter: balance, note, createdByUserId: userId });
}

/**
 * Met les points d'une vente en accord avec son état : points utilisés déduits au premier encaissement,
 * rendus si la vente est annulée ; points gagnés quand elle est entièrement payée, repris à proportion des retours.
 * Appelée après chaque encaissement, règlement, retour ou remboursement ; sans effet si rien n'a changé.
 */
export async function syncLoyalty(tx: Tx, companyId: number | null, saleId: number, userId: number | null) {
  if (companyId == null) return;
  const sale = (await tx.select({ id: sales.id, customerId: sales.customerId, status: sales.status, channel: sales.channel, totalCents: sales.totalCents, returnedCents: sales.returnedCents, redeemed: sales.loyaltyPointsRedeemed, invoiceNumber: sales.invoiceNumber }).from(sales).where(and(eq(sales.id, saleId), companyScope(sales.companyId, companyId))).limit(1))[0];
  if (!sale?.customerId || sale.channel === "quote") return;
  const ledger = await tx.select({ kind: loyaltyLedger.kind, points: loyaltyLedger.points }).from(loyaltyLedger).where(and(eq(loyaltyLedger.saleId, sale.id), companyScope(loyaltyLedger.companyId, companyId)));
  const sum = (...kinds: string[]) => ledger.filter((row: any) => kinds.includes(row.kind)).reduce((total: number, row: any) => total + row.points, 0);
  const collected = sale.status === "partial" || sale.status === "paid";
  // Points utilisés en remise.
  const redeemedNet = -sum("redeem", "refund_redeem");
  if (sale.redeemed > 0 && collected && !ledger.some((row: any) => row.kind === "redeem")) await applyPoints(tx, companyId, sale.customerId, sale.id, "redeem", -sale.redeemed, userId, `Utilisés sur ${sale.invoiceNumber}`, true);
  else if (sale.status === "void" && redeemedNet > 0) await applyPoints(tx, companyId, sale.customerId, sale.id, "refund_redeem", redeemedNet, userId, `Rendus : ${sale.invoiceNumber} annulée`);
  // Points gagnés.
  const earned = sum("earn", "reverse_earn");
  const settings = await promoSettings(tx, companyId);
  // Payée : points selon le montant net des retours (si la fidélité a été coupée depuis, seuls les points déjà gagnés sont ajustés).
  let entitled = earned;
  if (sale.status === "void") entitled = 0;
  else if (sale.status === "paid" && (settings.loyalty.enabled || earned > 0)) entitled = earnedPoints(settings.loyalty, sale.totalCents - (sale.returnedCents ?? 0));
  const diff = entitled - earned;
  if (diff > 0) await applyPoints(tx, companyId, sale.customerId, sale.id, "earn", diff, userId, `Gagnés sur ${sale.invoiceNumber}`);
  else if (diff < 0) await applyPoints(tx, companyId, sale.customerId, sale.id, "reverse_earn", diff, userId, sale.status === "void" ? `Repris : ${sale.invoiceNumber} annulée` : `Repris : retour sur ${sale.invoiceNumber}`);
}

const promotionInput = z.object({
  name: z.string().trim().min(2, "Donnez un nom à la promotion.").max(120),
  kind: z.enum(["percent", "amount", "bundle"]),
  value: z.number().int().min(0).max(2_000_000_000),
  minQuantity: z.number().min(0).max(1_000_000).default(0),
  buyQuantity: z.number().int().min(1).max(10_000).nullable().optional(),
  freeQuantity: z.number().int().min(1).max(10_000).nullable().optional(),
  scope: z.enum(["all", "category", "products"]),
  category: z.string().trim().max(100).nullable().optional(),
  productIds: z.array(z.number().int().positive()).max(500).default([]),
  channel: z.enum(["all", "pos", "invoice"]).default("all"),
  customerType: z.enum(["all", "ordinary", "wholesale"]).default("all"),
  startDate: day,
  endDate: day.nullable(),
  active: z.boolean().default(true),
});

function validate(input: z.infer<typeof promotionInput>) {
  if (input.endDate && input.endDate < input.startDate) throw new TRPCError({ code: "BAD_REQUEST", message: "La date de fin doit suivre la date de début." });
  if (input.kind === "percent" && (input.value <= 0 || input.value > 10_000)) throw new TRPCError({ code: "BAD_REQUEST", message: "Le pourcentage doit être compris entre 0 et 100 %." });
  if (input.kind === "amount" && input.value <= 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Indiquez le montant de la remise par unité." });
  if (input.kind === "bundle" && (!input.buyQuantity || !input.freeQuantity)) throw new TRPCError({ code: "BAD_REQUEST", message: "Indiquez la quantité achetée et la quantité offerte." });
  if (input.scope === "category" && !input.category?.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: "Choisissez la catégorie concernée." });
  if (input.scope === "products" && !input.productIds.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Choisissez au moins un produit." });
  return { name: input.name, kind: input.kind, value: input.kind === "bundle" ? 0 : input.value, minQuantity: input.kind === "bundle" ? 0 : input.minQuantity, buyQuantity: input.kind === "bundle" ? input.buyQuantity! : null, freeQuantity: input.kind === "bundle" ? input.freeQuantity! : null, scope: input.scope, category: input.scope === "category" ? input.category!.trim() : null, productIdsJson: input.scope === "products" ? JSON.stringify(Array.from(new Set(input.productIds))) : null, channel: input.channel, customerType: input.customerType, startDate: input.startDate, endDate: input.endDate, active: input.active };
}

/** Promotions et points : décisions commerciales réservées à l’administrateur et au gérant (un vendeur contournerait ses limites de remise). */
const canManageLoyalty = (role: string | null | undefined, permissions?: readonly string[] | null) => role === "admin" || role === "manager" || (role === "custom" && can(role, "catalog.price", permissions));

function assertManager(user: { role: string | null | undefined; permissions?: readonly string[] | null }) {
  if (!canManageLoyalty(user.role, user.permissions)) throw new TRPCError({ code: "FORBIDDEN", message: "Seuls l’administrateur et le gérant gèrent les promotions." });
}

export const promotionsRouter = router({
  settings: protectedProcedure.query(async ({ ctx }) => promoSettings(await requireDb(), ctx.user.companyId)),
  saveSettings: adminProcedure.input(z.object({ promotionsEnabled: z.boolean(), loyaltyEnabled: z.boolean(), earnPerCents: z.number().int().min(100).max(1_000_000_000), pointValueCents: z.number().int().min(1).max(100_000_000), minRedeemPoints: z.number().int().min(0).max(10_000_000) })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.promotionsEnabled) await assertModuleAllowed(db, ctx.user.companyId, "promotions");
    if (input.loyaltyEnabled) await assertModuleAllowed(db, ctx.user.companyId, "loyalty");
    const values = { promotionsEnabled: input.promotionsEnabled, loyaltyEnabled: input.loyaltyEnabled, loyaltyEarnPerCents: input.earnPerCents, loyaltyPointValueCents: input.pointValueCents, loyaltyMinRedeemPoints: input.minRedeemPoints, updatedByUserId: ctx.user.id };
    const row = (await db.select({ id: saleSettings.id }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
    if (row) await db.update(saleSettings).set(values).where(eq(saleSettings.id, row.id));
    else await db.insert(saleSettings).values({ companyId: ctx.user.companyId!, ...values });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Modification", entityType: "Paramètres", entityId: null, detail: `Promotions ${input.promotionsEnabled ? "activées" : "désactivées"}, fidélité ${input.loyaltyEnabled ? "activée" : "désactivée"}` });
    return input;
  }),

  /** Promotions en cours, pour afficher en caisse et sur la facture ce que le serveur appliquera. */
  running: protectedProcedure.query(async ({ ctx }) => runningPromotions(await requireDb(), ctx.user.companyId)),

  list: permissionProcedure("sales.view").query(async ({ ctx }) => {
    const db = await requireDb();
    const rows = await db.select().from(promotions).where(companyScope(promotions.companyId, ctx.user.companyId)).orderBy(desc(promotions.id));
    const ids = rows.map((row: any) => row.id);
    const usage = ids.length ? await db.select({ promotionId: saleItems.promotionId, lines: sql<number>`count(*)`, sales: sql<number>`count(distinct ${saleItems.saleId})`, discountCents: sql<number>`coalesce(sum(${saleItems.discountCents}), 0)`, revenueCents: sql<number>`coalesce(sum(${saleItems.lineTotalCents}), 0)` })
      .from(saleItems).innerJoin(sales, eq(sales.id, saleItems.saleId)).where(and(inArray(saleItems.promotionId, ids), inArray(sales.status, ["partial", "paid"]))).groupBy(saleItems.promotionId) : [];
    return { canManage: canManageLoyalty(ctx.user.role, ctx.user.permissions), today: today(), promotions: rows.map((row: any) => { const used = usage.find((item: any) => item.promotionId === row.id); return { ...toRule(row), createdAt: row.createdAt, sales: Number(used?.sales ?? 0), discountCents: Number(used?.discountCents ?? 0), revenueCents: Number(used?.revenueCents ?? 0) }; }) };
  }),

  save: permissionProcedure("catalog.price").input(promotionInput.extend({ id: z.number().int().positive().optional() })).mutation(async ({ ctx, input }) => {
    assertManager(ctx.user);
    const db = await requireDb();
    const values = validate(input);
    if (input.id) {
      const result = await db.update(promotions).set(values).where(and(eq(promotions.id, input.id), companyScope(promotions.companyId, ctx.user.companyId)));
      if (!(result as any)[0]?.affectedRows && !(result as any).affectedRows) throw new TRPCError({ code: "NOT_FOUND", message: "Promotion introuvable." });
    } else await db.insert(promotions).values({ companyId: ctx.user.companyId!, ...values, createdByUserId: ctx.user.id });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: input.id ? "Modification" : "Création", entityType: "Promotion", entityId: input.id ? String(input.id) : null, detail: `${values.name} du ${values.startDate}${values.endDate ? ` au ${values.endDate}` : ""}` });
    return { success: true };
  }),

  setActive: permissionProcedure("catalog.price").input(z.object({ id: z.number().int().positive(), active: z.boolean() })).mutation(async ({ ctx, input }) => {
    assertManager(ctx.user);
    const db = await requireDb();
    await db.update(promotions).set({ active: input.active }).where(and(eq(promotions.id, input.id), companyScope(promotions.companyId, ctx.user.companyId)));
    return { success: true };
  }),

  /** Suppression d'une promotion jamais utilisée ; sinon elle est arrêtée (les ventes passées la gardent). */
  remove: permissionProcedure("catalog.price").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    assertManager(ctx.user);
    const db = await requireDb();
    const used = (await db.select({ id: saleItems.id }).from(saleItems).where(eq(saleItems.promotionId, input.id)).limit(1))[0];
    if (used) { await db.update(promotions).set({ active: false }).where(and(eq(promotions.id, input.id), companyScope(promotions.companyId, ctx.user.companyId))); return { outcome: "stopped" as const }; }
    await db.delete(promotions).where(and(eq(promotions.id, input.id), companyScope(promotions.companyId, ctx.user.companyId)));
    return { outcome: "deleted" as const };
  }),

  /** Solde et historique des points d'un client. */
  customerPoints: permissionProcedure("customers.view").input(z.object({ customerId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const settings = await promoSettings(db, ctx.user.companyId);
    const customer = (await db.select({ id: customers.id, points: customers.loyaltyPoints }).from(customers).where(and(eq(customers.id, input.customerId), companyScope(customers.companyId, ctx.user.companyId))).limit(1))[0];
    if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
    const history = await db.select({ id: loyaltyLedger.id, kind: loyaltyLedger.kind, points: loyaltyLedger.points, balanceAfter: loyaltyLedger.balanceAfter, note: loyaltyLedger.note, saleId: loyaltyLedger.saleId, createdAt: loyaltyLedger.createdAt }).from(loyaltyLedger).where(and(eq(loyaltyLedger.customerId, customer.id), companyScope(loyaltyLedger.companyId, ctx.user.companyId))).orderBy(desc(loyaltyLedger.id)).limit(50);
    return { enabled: settings.loyalty.enabled, rules: settings.loyalty, points: customer.points, valueCents: customer.points * settings.loyalty.pointValueCents, history, canAdjust: canManageLoyalty(ctx.user.role, ctx.user.permissions) };
  }),

  adjustPoints: permissionProcedure("customers.manage").input(z.object({ customerId: z.number().int().positive(), points: z.number().int().min(-10_000_000).max(10_000_000).refine(value => value !== 0, "Indiquez un nombre de points."), note: z.string().trim().min(3).max(300) })).mutation(async ({ ctx, input }) => {
    if (!canManageLoyalty(ctx.user.role, ctx.user.permissions)) throw new TRPCError({ code: "FORBIDDEN", message: "Seuls l’administrateur et le gérant corrigent les points." });
    const db = await requireDb();
    return db.transaction(async (tx: Tx) => {
      await applyPoints(tx, ctx.user.companyId!, input.customerId, null, "adjust", input.points, ctx.user.id, input.note, true);
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Correction de points", entityType: "Client", entityId: String(input.customerId), detail: `${input.points > 0 ? "+" : ""}${input.points} point(s) : ${input.note}` });
      return { success: true };
    });
  }),

  /** Meilleurs clients fidèles. */
  topCustomers: permissionProcedure("customers.view").query(async ({ ctx }) => {
    const db = await requireDb();
    return db.select({ id: customers.id, name: customers.name, phone: customers.phone, points: customers.loyaltyPoints }).from(customers).where(and(companyScope(customers.companyId, ctx.user.companyId), sql`${customers.loyaltyPoints} <> 0`)).orderBy(desc(customers.loyaltyPoints)).limit(50);
  }),
});
