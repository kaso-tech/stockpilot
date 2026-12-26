import { createHash, randomBytes } from "node:crypto";
import { assertModuleAllowed } from "../subscriptionPlan";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, isNull, like, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, customerOrders, customerPortalLinks, customerPortalRequests, customers, products, saleSettings, sales, users } from "../../drizzle/schema";
import { overdueDays } from "@shared/customerCredit";
import { can } from "@shared/permissions";
import { promotionLabel } from "@shared/promotions";
import { quantityError, roundQty } from "@shared/quantity";
import { effectiveCustomerType, priceForCustomer } from "../commerceRules";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { moneyLabel } from "../moneyLabel";
import { consumeRateLimit } from "../rateLimit";
import { adminProcedure, permissionProcedure, protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { customerPriceMap, openSales } from "./customerCredit";
import { customerOrdersRouter, ordersEnabled } from "./customerOrders";
import { promoSettings, runningPromotions } from "./promotions";

type Tx = any;
const TOKEN = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const today = () => new Date().toISOString().slice(0, 10);
export const hashPortalToken = (token: string) => createHash("sha256").update(token).digest("hex");
const INVALID = "Ce lien n’est plus valable. Demandez un nouveau lien à votre fournisseur.";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

export async function portalEnabled(db: Tx, companyId: number | null) {
  const row = (await db.select({ enabled: saleSettings.customerPortalEnabled }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  return Boolean(row?.enabled);
}

async function assertEnabled(db: Tx, companyId: number | null) {
  if (!(await portalEnabled(db, companyId))) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Le portail client n’est pas activé (Paramètres › Modules)." });
}

/** Lien public → entreprise et client. Lien inconnu, désactivé, client supprimé ou module coupé : même réponse, sans détail. */
async function resolveLink(db: Tx, token: string, ip: string) {
  if (!consumeRateLimit(`portal:ip:${ip}`, 120, 60_000)) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Trop de requêtes. Réessayez dans une minute." });
  const link = (await db.select().from(customerPortalLinks).where(and(eq(customerPortalLinks.tokenHash, hashPortalToken(token)), isNull(customerPortalLinks.revokedAt))).limit(1))[0];
  if (!link || !(await portalEnabled(db, link.companyId))) throw new TRPCError({ code: "NOT_FOUND", message: INVALID });
  const customer = (await db.select().from(customers).where(and(eq(customers.id, link.customerId), eq(customers.companyId, link.companyId))).limit(1))[0];
  if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: INVALID });
  return { link, customer, companyId: link.companyId as number };
}

/** Prix indicatif pour ce client : tarif négocié, sinon prix de gros ou de détail selon son type. */
async function customerPrices(db: Tx, companyId: number, customer: { id: number; type: any }, rows: Array<{ id: number; retailPriceCents: number; wholesalePriceCents: number }>) {
  const negotiated = await customerPriceMap(db, companyId, customer.id, rows.map(row => row.id));
  const type = effectiveCustomerType(customer.type, true);
  return new Map(rows.map(row => [row.id, negotiated.get(row.id) ?? priceForCustomer(type, row.retailPriceCents, row.wholesalePriceCents)]));
}

const productColumns = { id: products.id, name: products.name, reference: products.reference, unit: products.unit, category: products.category, retailPriceCents: products.retailPriceCents, wholesalePriceCents: products.wholesalePriceCents, imageThumbUrl: products.imageThumbUrl, decimalQuantities: products.decimalQuantities };

export const customerPortalRouter = router({
  settings: protectedProcedure.query(async ({ ctx }) => ({ enabled: await portalEnabled(await requireDb(), ctx.user.companyId) })),
  saveSettings: adminProcedure.input(z.object({ enabled: z.boolean() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.enabled) await assertModuleAllowed(db, ctx.user.companyId, "portal");
    const row = (await db.select({ id: saleSettings.id }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
    if (row) await db.update(saleSettings).set({ customerPortalEnabled: input.enabled }).where(eq(saleSettings.id, row.id));
    else await db.insert(saleSettings).values({ companyId: ctx.user.companyId!, customerPortalEnabled: input.enabled });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Modification", entityType: "Paramètres", entityId: null, detail: `Portail client ${input.enabled ? "activé" : "désactivé"}` });
    return { enabled: input.enabled };
  }),

  /** Lien actif du client (sans le jeton, qui n’est montré qu’à sa création). */
  link: permissionProcedure("customers.view").input(z.object({ customerId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const row = (await db.select({ id: customerPortalLinks.id, createdAt: customerPortalLinks.createdAt, lastSeenAt: customerPortalLinks.lastSeenAt, viewCount: customerPortalLinks.viewCount, createdBy: users.name }).from(customerPortalLinks).leftJoin(users, eq(users.id, customerPortalLinks.createdByUserId))
      .where(and(companyScope(customerPortalLinks.companyId, ctx.user.companyId), eq(customerPortalLinks.customerId, input.customerId), isNull(customerPortalLinks.revokedAt))).orderBy(desc(customerPortalLinks.id)).limit(1))[0];
    return { enabled: await portalEnabled(db, ctx.user.companyId), link: row ?? null };
  }),

  /** Crée un nouveau lien (l’ancien cesse aussitôt de fonctionner). */
  createLink: permissionProcedure("customers.manage").input(z.object({ customerId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    await assertEnabled(db, ctx.user.companyId);
    const customer = (await db.select({ id: customers.id, name: customers.name, phone: customers.phone }).from(customers).where(and(eq(customers.id, input.customerId), companyScope(customers.companyId, ctx.user.companyId))).limit(1))[0];
    if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
    const token = randomBytes(32).toString("base64url");
    await db.transaction(async (tx: Tx) => {
      await tx.update(customerPortalLinks).set({ revokedAt: new Date() }).where(and(eq(customerPortalLinks.companyId, ctx.user.companyId!), eq(customerPortalLinks.customerId, customer.id), isNull(customerPortalLinks.revokedAt)));
      await tx.insert(customerPortalLinks).values({ companyId: ctx.user.companyId!, customerId: customer.id, tokenHash: hashPortalToken(token), createdByUserId: ctx.user.id });
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Création", entityType: "Portail client", entityId: String(customer.id), detail: `Lien du portail créé pour ${customer.name}` });
    });
    // Chemin seulement : l’adresse complète est celle de l’application ouverte par l’équipe.
    return { path: `/portail/${token}`, customerName: customer.name, phone: customer.phone };
  }),

  revokeLink: permissionProcedure("customers.manage").input(z.object({ customerId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    await db.update(customerPortalLinks).set({ revokedAt: new Date() }).where(and(companyScope(customerPortalLinks.companyId, ctx.user.companyId), eq(customerPortalLinks.customerId, input.customerId), isNull(customerPortalLinks.revokedAt)));
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Suppression", entityType: "Portail client", entityId: String(input.customerId), detail: "Lien du portail désactivé" });
    return { revoked: true };
  }),

  /** Demandes de commande reçues par le portail. */
  requests: protectedProcedure.input(z.object({ status: z.enum(["new", "handled"]).default("new") }).optional()).query(async ({ ctx, input }) => {
    if (!can(ctx.user.role, "sales.create", ctx.user.permissions)) return [];
    const db = await requireDb();
    const handled = input?.status === "handled";
    return db.select({ id: customerPortalRequests.id, customerId: customerPortalRequests.customerId, customerName: customers.name, customerPhone: customers.phone, items: customerPortalRequests.items, note: customerPortalRequests.note, totalCents: customerPortalRequests.totalCents, status: customerPortalRequests.status, customerOrderId: customerPortalRequests.customerOrderId, declineReason: customerPortalRequests.declineReason, createdAt: customerPortalRequests.createdAt, handledAt: customerPortalRequests.handledAt })
      .from(customerPortalRequests).innerJoin(customers, eq(customers.id, customerPortalRequests.customerId))
      .where(and(companyScope(customerPortalRequests.companyId, ctx.user.companyId), handled ? ne(customerPortalRequests.status, "new") : eq(customerPortalRequests.status, "new"))).orderBy(desc(customerPortalRequests.createdAt)).limit(handled ? 30 : 100);
  }),

  /** Accepter : la demande devient une commande client (prix recalculés selon les règles habituelles). */
  acceptRequest: permissionProcedure("sales.create").input(z.object({ id: z.number().int().positive(), warehouseId: z.number().int().positive(), expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const request = (await db.select().from(customerPortalRequests).where(and(eq(customerPortalRequests.id, input.id), companyScope(customerPortalRequests.companyId, ctx.user.companyId))).limit(1))[0];
    if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "Demande introuvable." });
    if (request.status !== "new") throw new TRPCError({ code: "CONFLICT", message: "Cette demande a déjà été traitée." });
    const order = await customerOrdersRouter.createCaller(ctx as any).create({ customerId: request.customerId, warehouseId: input.warehouseId, expectedDate: input.expectedDate ?? null, note: request.note ? `Portail client : ${request.note}` : "Demande du portail client", items: request.items.map((item: { productId: number; quantity: number }) => ({ productId: item.productId, quantity: item.quantity })), operationId: `portal-request-${request.id}` });
    await db.update(customerPortalRequests).set({ status: "accepted", customerOrderId: order.id, handledByUserId: ctx.user.id, handledAt: new Date() }).where(and(eq(customerPortalRequests.id, request.id), eq(customerPortalRequests.status, "new")));
    return { orderId: order.id, orderNumber: order.orderNumber };
  }),

  declineRequest: permissionProcedure("sales.create").input(z.object({ id: z.number().int().positive(), reason: z.string().trim().min(2).max(300) })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const result = await db.update(customerPortalRequests).set({ status: "declined", declineReason: input.reason, handledByUserId: ctx.user.id, handledAt: new Date() }).where(and(eq(customerPortalRequests.id, input.id), companyScope(customerPortalRequests.companyId, ctx.user.companyId), eq(customerPortalRequests.status, "new")));
    if (!(result as any)[0]?.affectedRows) throw new TRPCError({ code: "CONFLICT", message: "Cette demande a déjà été traitée." });
    return { declined: true };
  }),

  // ——— Pages publiques (sans connexion) : accessibles seulement avec le jeton du lien. ———

  view: publicProcedure.input(z.object({ token: TOKEN })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const { link, customer, companyId } = await resolveLink(db, input.token, ctx.req?.ip || "unknown");
    await db.update(customerPortalLinks).set({ viewCount: sql`${customerPortalLinks.viewCount} + 1`, lastSeenAt: new Date() }).where(eq(customerPortalLinks.id, link.id));
    const settings = (await db.select().from(saleSettings).where(eq(saleSettings.companyId, companyId)).limit(1))[0];
    const day = today();
    const open = await openSales(db, companyId, [customer.id]);
    const owed = new Map(open.map(item => [item.saleId, item]));
    const invoices = await db.select({ id: sales.id, invoiceNumber: sales.invoiceNumber, createdAt: sales.createdAt, totalCents: sales.totalCents, returnedCents: sales.returnedCents, dueDate: sales.dueDate, status: sales.status })
      .from(sales).where(and(eq(sales.companyId, companyId), eq(sales.customerId, customer.id), ne(sales.channel, "quote"), inArray(sales.status, ["partial", "paid"]))).orderBy(desc(sales.createdAt)).limit(30);
    const promo = await promoSettings(db, companyId);
    const withOrders = await ordersEnabled(db, companyId);
    const orders = withOrders ? await db.select({ orderNumber: customerOrders.orderNumber, status: customerOrders.status, expectedDate: customerOrders.expectedDate, totalCents: customerOrders.totalCents, createdAt: customerOrders.createdAt }).from(customerOrders).where(and(eq(customerOrders.companyId, companyId), eq(customerOrders.customerId, customer.id))).orderBy(desc(customerOrders.createdAt)).limit(10) : [];
    const requests = withOrders ? await db.select({ id: customerPortalRequests.id, totalCents: customerPortalRequests.totalCents, status: customerPortalRequests.status, declineReason: customerPortalRequests.declineReason, createdAt: customerPortalRequests.createdAt, itemCount: sql<number>`json_length(${customerPortalRequests.items})` }).from(customerPortalRequests).where(and(eq(customerPortalRequests.companyId, companyId), eq(customerPortalRequests.customerId, customer.id))).orderBy(desc(customerPortalRequests.createdAt)).limit(10) : [];
    const outstandingCents = open.reduce((sum, item) => sum + item.owedCents, 0);
    return {
      company: { name: settings?.companyName ?? "", logoUrl: settings?.companyLogoUrl ?? null, phone: settings?.companyPhone ?? null, email: settings?.companyEmail ?? null, address: settings?.companyAddress ?? null },
      customer: { name: customer.name },
      today: day,
      balance: { outstandingCents, overdueCents: open.filter(item => overdueDays(item.dueDate, day) > 0).reduce((sum, item) => sum + item.owedCents, 0), openCount: open.length },
      invoices: invoices.map((row: any) => { const due = owed.get(row.id); return { invoiceNumber: row.invoiceNumber, createdAt: row.createdAt, totalCents: row.totalCents - (row.returnedCents ?? 0), owedCents: due?.owedCents ?? 0, dueDate: due ? row.dueDate : null, overdue: due ? overdueDays(row.dueDate, day) > 0 : false }; }),
      loyalty: promo.loyalty.enabled ? { points: customer.loyaltyPoints, valueCents: customer.loyaltyPoints * promo.loyalty.pointValueCents, minRedeemPoints: promo.loyalty.minRedeemPoints, earnPerCents: promo.loyalty.earnPerCents } : null,
      promotions: (await runningPromotions(db, companyId)).filter(rule => rule.customerType === "all" || rule.customerType === effectiveCustomerType(customer.type, true)).map(rule => ({ name: rule.name, label: promotionLabel(rule), endDate: rule.endDate })),
      ordering: withOrders,
      orders, requests,
    };
  }),

  catalog: publicProcedure.input(z.object({ token: TOKEN, search: z.string().trim().max(80).default("") })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const { customer, companyId } = await resolveLink(db, input.token, ctx.req?.ip || "unknown");
    if (!(await ordersEnabled(db, companyId))) return [];
    const term = `%${input.search.replace(/[%_]/g, "")}%`;
    const rows = await db.select(productColumns).from(products).where(and(eq(products.companyId, companyId), ne(products.productType, "service"), input.search ? or(like(products.name, term), like(products.reference, term), like(products.category, term)) : undefined)).orderBy(products.name).limit(40);
    const prices = await customerPrices(db, companyId, customer, rows);
    return rows.map((row: any) => ({ id: row.id, name: row.name, reference: row.reference, unit: row.unit, category: row.category, imageThumbUrl: row.imageThumbUrl, decimalQuantities: Boolean(row.decimalQuantities), unitPriceCents: prices.get(row.id) ?? row.retailPriceCents }));
  }),

  submitRequest: publicProcedure.input(z.object({ token: TOKEN, note: z.string().trim().max(1000).optional(), items: z.array(z.object({ productId: z.number().int().positive(), quantity: z.number().positive().max(1_000_000) })).min(1).max(50) })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const { link, customer, companyId } = await resolveLink(db, input.token, ctx.req?.ip || "unknown");
    if (!(await ordersEnabled(db, companyId))) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La prise de commande en ligne n’est pas ouverte." });
    if (!consumeRateLimit(`portal:request:${link.id}`, 5, 60 * 60_000)) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Vous avez déjà envoyé plusieurs demandes : patientez avant d’en envoyer une nouvelle." });
    const ids = Array.from(new Set(input.items.map(item => item.productId)));
    if (ids.length !== input.items.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Un produit figure deux fois." });
    const rows = await db.select({ ...productColumns, productType: products.productType }).from(products).where(and(eq(products.companyId, companyId), inArray(products.id, ids)));
    if (rows.length !== ids.length || rows.some((row: any) => row.productType === "service")) throw new TRPCError({ code: "BAD_REQUEST", message: "Un produit n’est plus disponible." });
    const prices = await customerPrices(db, companyId, customer, rows);
    const items = input.items.map(item => {
      const product = rows.find((row: any) => row.id === item.productId)!;
      const invalid = quantityError(product as any, item.quantity);
      if (invalid) throw new TRPCError({ code: "BAD_REQUEST", message: `${product.name} : ${invalid}` });
      return { productId: product.id, productName: product.name, unit: product.unit ?? null, quantity: roundQty(item.quantity), unitPriceCents: prices.get(product.id) ?? product.retailPriceCents };
    });
    const totalCents = items.reduce((sum, item) => sum + Math.round(item.unitPriceCents * item.quantity), 0);
    const [inserted] = await db.insert(customerPortalRequests).values({ companyId, customerId: customer.id, linkId: link.id, items, note: input.note || null, totalCents });
    return { id: Number((inserted as any).insertId), totalCents };
  }),
});
