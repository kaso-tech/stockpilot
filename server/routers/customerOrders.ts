import { randomUUID } from "node:crypto";
import { assertModuleAllowed } from "../subscriptionPlan";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, customerOrderItems, customerOrders, customers, productPriceTiers, products, saleItems, saleSettings, sales, users, warehouseStocks, warehouses } from "../../drizzle/schema";
import { lineProgress, orderNumber, orderState, type DeliveryLine } from "@shared/customerOrders";
import { can } from "@shared/permissions";
import { quantityError, quantitySchema, roundQty } from "@shared/quantity";
import { MAX_QUANTITY } from "../numericLimits";
import { effectiveCustomerType, priceForCustomer, priceForQuantityTier } from "../commerceRules";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { moneyLabel } from "../moneyLabel";
import { assertSellerWarehouseAccess } from "../sellerWarehouseAccess";
import { assertSellerUnitPrice } from "../sellerPriceRules";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";
import { customerPriceMap } from "./customerCredit";

type Tx = any;
type Actor = { id: number; companyId: number | null; role?: string | null; permissions?: readonly string[] | null };
const MAX_CENTS = 2_000_000_000;

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

export async function ordersEnabled(db: Tx, companyId: number | null) {
  const row = (await db.select({ enabled: saleSettings.customerOrdersEnabled }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  return Boolean(row?.enabled);
}

/** Prendre des commandes : ceux qui vendent, et l'agent commercial (sur le terrain). */
function canTakeOrders(actor: Actor) { return actor.role === "agent" || can(actor.role, "sales.create", actor.permissions); }
function canViewOrders(actor: Actor) { return actor.role === "agent" || can(actor.role, "sales.view", actor.permissions) || can(actor.role, "sales.create", actor.permissions); }
/** L'agent commercial ne voit et ne modifie que ses propres commandes. */
const ownOnly = (actor: Actor) => actor.role === "agent";

function assertAllowed(allowed: boolean) {
  if (!allowed) throw new TRPCError({ code: "FORBIDDEN", message: "Cette action n’est pas autorisée pour votre rôle." });
}

async function assertEnabled(db: Tx, actor: Actor) {
  if (!(await ordersEnabled(db, actor.companyId))) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Les commandes clients ne sont pas activées (Paramètres → Types de produits)." });
}

/** Livraisons (lignes de factures) des lignes de commande. */
export async function deliveryLines(db: Tx, orderItemIds: number[]): Promise<DeliveryLine[]> {
  if (!orderItemIds.length) return [];
  const rows = await db.select({ orderItemId: saleItems.customerOrderItemId, quantity: saleItems.quantity, returnedQuantity: saleItems.returnedQuantity, saleStatus: sales.status, refundedAt: sales.refundedAt })
    .from(saleItems).innerJoin(sales, eq(sales.id, saleItems.saleId)).where(inArray(saleItems.customerOrderItemId, orderItemIds));
  return rows.map((row: any) => ({ orderItemId: row.orderItemId, quantity: Number(row.quantity), returnedQuantity: Number(row.returnedQuantity ?? 0), saleStatus: row.saleStatus, refunded: Boolean(row.refundedAt) }));
}

async function loadOrder(db: Tx, actor: Actor, id: number, forUpdate = false) {
  const query = db.select().from(customerOrders).where(and(eq(customerOrders.id, id), companyScope(customerOrders.companyId, actor.companyId))).limit(1);
  const order = (await (forUpdate ? query.for("update") : query))[0];
  if (!order || (ownOnly(actor) && order.createdByUserId !== actor.id)) throw new TRPCError({ code: "NOT_FOUND", message: "Commande introuvable." });
  return order;
}

async function progressOf(db: Tx, orderItems: Array<{ id: number; quantity: number }>) {
  const deliveries = await deliveryLines(db, orderItems.map(item => item.id));
  return new Map(orderItems.map(item => [item.id, lineProgress(Number(item.quantity), deliveries.filter(line => line.orderItemId === item.id))]));
}

const lineInput = z.object({ id: z.number().int().positive().optional(), productId: z.number().int().positive(), quantity: quantitySchema({ max: MAX_QUANTITY }), unitPriceCents: z.number().int().positive().max(MAX_CENTS).nullable().optional() });
const orderInput = z.object({
  customerId: z.number().int().positive(),
  warehouseId: z.number().int().positive(),
  expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  deliveryAddress: z.string().trim().max(1500).nullable().optional(),
  note: z.string().trim().max(1000).nullable().optional(),
  items: z.array(lineInput).min(1).max(200),
});

/** Prix des lignes : tarif du client (négocié, gros ou détail, paliers), ou prix saisi dans les limites du vendeur. */
async function priceLines(tx: Tx, actor: Actor, input: z.infer<typeof orderInput>) {
  const customer = (await tx.select().from(customers).where(and(eq(customers.id, input.customerId), companyScope(customers.companyId, actor.companyId))).limit(1))[0];
  if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
  const warehouse = await assertSellerWarehouseAccess(tx, actor as never, input.warehouseId, { requireActive: true, permission: actor.role === "agent" ? "view_stock" : "sell" });
  const productIds = Array.from(new Set(input.items.map(item => item.productId)));
  if (productIds.length !== input.items.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Un produit figure deux fois : regroupez les quantités sur une seule ligne." });
  const productRows = await tx.select().from(products).where(and(inArray(products.id, productIds), companyScope(products.companyId, actor.companyId)));
  if (productRows.length !== productIds.length) throw new TRPCError({ code: "NOT_FOUND", message: "Un produit est introuvable." });
  const tiers = await tx.select().from(productPriceTiers).where(inArray(productPriceTiers.productId, productIds));
  const negotiated = await customerPriceMap(tx, actor.companyId, customer.id, productIds);
  const settings = (await tx.select().from(saleSettings).where(companyScope(saleSettings.companyId, actor.companyId)).limit(1))[0];
  const restricted = actor.role === "seller" || actor.role === "custom" || actor.role === "agent";
  const pricingType = effectiveCustomerType(customer.type, warehouse.wholesaleEnabled);
  const lines = input.items.map((item, position) => {
    const product = productRows.find((row: any) => row.id === item.productId)!;
    const invalid = quantityError(product, item.quantity);
    if (invalid) throw new TRPCError({ code: "BAD_REQUEST", message: invalid });
    const special = negotiated.get(product.id);
    const tariffCents = special ?? priceForQuantityTier(priceForCustomer(pricingType, product.retailPriceCents, product.wholesalePriceCents), item.quantity, tiers.filter((tier: any) => tier.productId === product.id && tier.customerType === (pricingType === "wholesale" ? "wholesale" : "retail")));
    const unitPriceCents = item.unitPriceCents ?? tariffCents;
    if (restricted && unitPriceCents !== tariffCents) {
      try { assertSellerUnitPrice(settings ?? { sellerCanOverridePrice: false, sellerCanSellBelowPrice: false, sellerMaxDiscountPercent: 0 }, tariffCents, unitPriceCents); }
      catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: `${product.name} : ${error instanceof Error ? error.message : "prix non autorisé."}` }); }
    }
    return { id: item.id, productId: product.id, productName: product.name, unit: product.unit ?? null, quantity: roundQty(item.quantity), unitPriceCents, position };
  });
  const totalCents = lines.reduce((sum, line) => sum + Math.round(line.unitPriceCents * line.quantity), 0);
  if (totalCents > MAX_CENTS) throw new TRPCError({ code: "BAD_REQUEST", message: "Montant de commande trop élevé." });
  return { customer, warehouse, lines, totalCents };
}

export const customerOrdersRouter = router({
  settings: protectedProcedure.query(async ({ ctx }) => ({ enabled: await ordersEnabled(await requireDb(), ctx.user.companyId) })),
  saveSettings: adminProcedure.input(z.object({ enabled: z.boolean() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.enabled) await assertModuleAllowed(db, ctx.user.companyId, "orders");
    const row = (await db.select({ id: saleSettings.id }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
    if (row) await db.update(saleSettings).set({ customerOrdersEnabled: input.enabled, updatedByUserId: ctx.user.id }).where(eq(saleSettings.id, row.id));
    else await db.insert(saleSettings).values({ companyId: ctx.user.companyId!, customerOrdersEnabled: input.enabled, updatedByUserId: ctx.user.id });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Modification", entityType: "Paramètres", entityId: null, detail: `Commandes clients ${input.enabled ? "activées" : "désactivées"}` });
    return input;
  }),

  list: protectedProcedure.input(z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), customerId: z.number().int().positive().optional() }).optional()).query(async ({ ctx, input }) => {
    assertAllowed(canViewOrders(ctx.user as Actor));
    const db = await requireDb();
    const filters = [companyScope(customerOrders.companyId, ctx.user.companyId)];
    if (input?.from) filters.push(gte(customerOrders.createdAt, new Date(`${input.from}T00:00:00`)));
    if (input?.to) filters.push(lte(customerOrders.createdAt, new Date(`${input.to}T23:59:59`)));
    if (input?.customerId) filters.push(eq(customerOrders.customerId, input.customerId));
    if (ownOnly(ctx.user as Actor)) filters.push(eq(customerOrders.createdByUserId, ctx.user.id));
    const orders = await db.select({ order: customerOrders, customerName: customers.name, warehouseName: warehouses.name, userName: users.name }).from(customerOrders)
      .leftJoin(customers, eq(customers.id, customerOrders.customerId)).leftJoin(warehouses, eq(warehouses.id, customerOrders.warehouseId)).leftJoin(users, eq(users.id, customerOrders.createdByUserId))
      .where(and(...filters)).orderBy(desc(customerOrders.createdAt)).limit(500);
    const items = orders.length ? await db.select().from(customerOrderItems).where(inArray(customerOrderItems.orderId, orders.map((row: any) => row.order.id))) : [];
    const progress = await progressOf(db, items);
    return orders.map(({ order, customerName, warehouseName, userName }: any) => {
      const lines = items.filter((item: any) => item.orderId === order.id).map((item: any) => progress.get(item.id)!);
      const ordered = lines.reduce((sum: number, line: any) => sum + line.ordered, 0);
      const delivered = lines.reduce((sum: number, line: any) => sum + Math.min(line.ordered, line.delivered), 0);
      return { ...order, customerName, warehouseName, userName, state: orderState(order.status, lines), lineCount: lines.length, deliveredPercent: ordered ? Math.round((delivered / ordered) * 100) : 0, preparing: lines.some((line: any) => line.preparing > 0) };
    });
  }),

  get: protectedProcedure.input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
    assertAllowed(canViewOrders(ctx.user as Actor));
    const db = await requireDb();
    const order = await loadOrder(db, ctx.user as Actor, input.id);
    const customer = (await db.select({ id: customers.id, name: customers.name, phone: customers.phone, address: customers.address, type: customers.type }).from(customers).where(eq(customers.id, order.customerId)).limit(1))[0];
    const warehouse = (await db.select({ id: warehouses.id, name: warehouses.name }).from(warehouses).where(eq(warehouses.id, order.warehouseId)).limit(1))[0];
    const author = (await db.select({ name: users.name }).from(users).where(eq(users.id, order.createdByUserId)).limit(1))[0];
    const items = await db.select().from(customerOrderItems).where(eq(customerOrderItems.orderId, order.id)).orderBy(customerOrderItems.position, customerOrderItems.id);
    const progress = await progressOf(db, items);
    const productIds = items.map((item: any) => item.productId);
    const stockRows = productIds.length ? await db.select({ productId: warehouseStocks.productId, quantity: warehouseStocks.quantity }).from(warehouseStocks).where(and(eq(warehouseStocks.warehouseId, order.warehouseId), inArray(warehouseStocks.productId, productIds))) : [];
    const productRows = productIds.length ? await db.select({ id: products.id, productType: products.productType, soldByRecipe: products.soldByRecipe, decimalQuantities: products.decimalQuantities, reference: products.reference }).from(products).where(inArray(products.id, productIds)) : [];
    const deliveries = await db.select({ id: sales.id, invoiceNumber: sales.invoiceNumber, deliveryNoteNumber: sales.deliveryNoteNumber, status: sales.status, totalCents: sales.totalCents, amountPaidCents: sales.amountPaidCents, returnedCents: sales.returnedCents, refundedAt: sales.refundedAt, createdAt: sales.createdAt, salesAgentId: sales.salesAgentId, cashierId: sales.cashierId })
      .from(sales).where(and(eq(sales.customerOrderId, order.id), companyScope(sales.companyId, ctx.user.companyId))).orderBy(desc(sales.createdAt));
    const lines = items.map((item: any) => {
      const product = productRows.find((row: any) => row.id === item.productId);
      const stockless = product?.productType === "service" || Boolean(product?.soldByRecipe);
      return { ...item, quantity: Number(item.quantity), reference: product?.reference ?? "", decimalQuantities: Boolean(product?.decimalQuantities), stockless, ...progress.get(item.id)!, stock: stockless ? null : Number(stockRows.find((row: any) => row.productId === item.productId)?.quantity ?? 0) };
    });
    const user = ctx.user as Actor;
    return { order: { ...order, state: orderState(order.status, lines) }, customer, warehouse, authorName: author?.name ?? null, lines, deliveries, canDeliver: can(user.role, "sales.create", user.permissions) && order.status === "open", canEdit: canTakeOrders(user) && order.status === "open" };
  }),

  create: protectedProcedure.input(orderInput.extend({ operationId: z.string().trim().min(8).max(80) })).mutation(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    assertAllowed(canTakeOrders(actor));
    const db = await requireDb();
    await assertEnabled(db, actor);
    const replay = (await db.select({ id: customerOrders.id, orderNumber: customerOrders.orderNumber }).from(customerOrders).where(and(companyScope(customerOrders.companyId, ctx.user.companyId), eq(customerOrders.operationId, input.operationId))).limit(1))[0];
    if (replay) return { ...replay, replayed: true };
    return db.transaction(async (tx: Tx) => {
      const { customer, lines, totalCents } = await priceLines(tx, actor, input);
      const [inserted] = await tx.insert(customerOrders).values({ companyId: ctx.user.companyId!, orderNumber: `tmp-${randomUUID().slice(0, 30)}`, customerId: customer.id, warehouseId: input.warehouseId, expectedDate: input.expectedDate ?? null, deliveryAddress: input.deliveryAddress || customer.address || null, note: input.note || null, totalCents, operationId: input.operationId, createdByUserId: ctx.user.id });
      const id = Number((inserted as { insertId: number }).insertId);
      const number = orderNumber(new Date(), id);
      await tx.update(customerOrders).set({ orderNumber: number }).where(eq(customerOrders.id, id));
      await tx.insert(customerOrderItems).values(lines.map(({ id: _ignored, ...line }) => ({ ...line, orderId: id })));
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Création", entityType: "Commande client", entityId: String(id), detail: `${number} · ${customer.name} : ${lines.length} article(s), ${moneyLabel(totalCents)}` });
      return { id, orderNumber: number, replayed: false };
    });
  }),

  /** Modifier une commande en cours : une quantité ne descend pas sous ce qui est livré ou en préparation. */
  update: protectedProcedure.input(orderInput.extend({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    assertAllowed(canTakeOrders(actor));
    const db = await requireDb();
    return db.transaction(async (tx: Tx) => {
      const order = await loadOrder(tx, actor, input.id, true);
      if (order.status !== "open") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette commande n’est plus en cours." });
      if (input.customerId !== order.customerId) throw new TRPCError({ code: "BAD_REQUEST", message: "Le client d’une commande ne change pas : annulez-la et créez-en une autre." });
      const existing = await tx.select().from(customerOrderItems).where(eq(customerOrderItems.orderId, order.id));
      const progress = await progressOf(tx, existing);
      const engaged = (id: number) => { const line = progress.get(id); return line ? roundQty(line.delivered + line.preparing) : 0; };
      if (input.warehouseId !== order.warehouseId && existing.some((item: any) => engaged(item.id) > 0)) throw new TRPCError({ code: "BAD_REQUEST", message: "L’entrepôt ne change plus après une première livraison." });
      for (const item of input.items) if (item.id && !existing.some((row: any) => row.id === item.id)) throw new TRPCError({ code: "BAD_REQUEST", message: "Une ligne de la commande est introuvable. Actualisez." });
      const { lines, totalCents } = await priceLines(tx, actor, input);
      for (const row of existing) {
        const next = lines.find(line => line.id === row.id);
        const used = engaged(row.id);
        if (!next && used > 0) throw new TRPCError({ code: "BAD_REQUEST", message: `${row.productName} est déjà livré ou en préparation : la ligne ne peut pas être retirée.` });
        if (next && next.productId !== row.productId) throw new TRPCError({ code: "BAD_REQUEST", message: "Le produit d’une ligne ne change pas : retirez-la et ajoutez-en une autre." });
        if (next && next.quantity < used) throw new TRPCError({ code: "BAD_REQUEST", message: `${row.productName} : ${used} déjà livré(s) ou en préparation, la quantité ne peut pas descendre en dessous.` });
      }
      for (const row of existing) if (!lines.some(line => line.id === row.id)) await tx.delete(customerOrderItems).where(eq(customerOrderItems.id, row.id));
      for (const { id, ...line } of lines) {
        if (id) await tx.update(customerOrderItems).set(line).where(eq(customerOrderItems.id, id));
        else await tx.insert(customerOrderItems).values({ ...line, orderId: order.id });
      }
      await tx.update(customerOrders).set({ warehouseId: input.warehouseId, expectedDate: input.expectedDate ?? null, deliveryAddress: input.deliveryAddress || null, note: input.note || null, totalCents }).where(eq(customerOrders.id, order.id));
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Modification", entityType: "Commande client", entityId: String(order.id), detail: `${order.orderNumber} : ${lines.length} article(s), ${moneyLabel(totalCents)}` });
      return { success: true };
    });
  }),

  /** Solder (le reste ne sera pas livré) ou annuler (rien n'a été livré). */
  close: protectedProcedure.input(z.object({ id: z.number().int().positive(), reason: z.string().trim().max(300).nullable().optional() })).mutation(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    assertAllowed(canTakeOrders(actor));
    const db = await requireDb();
    return db.transaction(async (tx: Tx) => {
      const order = await loadOrder(tx, actor, input.id, true);
      if (order.status !== "open") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette commande n’est plus en cours." });
      const items = await tx.select().from(customerOrderItems).where(eq(customerOrderItems.orderId, order.id));
      const progress = Array.from((await progressOf(tx, items)).values());
      if (progress.some(line => line.preparing > 0)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Une livraison est en préparation : encaissez-la ou annulez sa facture d’abord." });
      const delivered = progress.some(line => line.delivered > 0);
      const status = delivered ? "closed" as const : "cancelled" as const;
      await tx.update(customerOrders).set({ status, closedReason: input.reason || null, closedAt: new Date() }).where(eq(customerOrders.id, order.id));
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: delivered ? "Commande soldée" : "Annulation", entityType: "Commande client", entityId: String(order.id), detail: `${order.orderNumber}${input.reason ? ` : ${input.reason}` : ""}` });
      return { status };
    });
  }),
  reopen: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    assertAllowed(canTakeOrders(actor));
    const db = await requireDb();
    const order = await loadOrder(db, actor, input.id);
    if (order.status !== "closed") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Seule une commande soldée peut être reprise." });
    await db.update(customerOrders).set({ status: "open", closedReason: null, closedAt: null }).where(eq(customerOrders.id, order.id));
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Reprise", entityType: "Commande client", entityId: String(order.id), detail: `${order.orderNumber} reprise` });
    return { success: true };
  }),

  /** Quantités en commande non livrées, par produit (pour l'entrepôt donné ou tous). */
  reserved: protectedProcedure.input(z.object({ warehouseId: z.number().int().positive().optional() }).optional()).query(async ({ ctx, input }) => {
    const db = await requireDb();
    if (!(await ordersEnabled(db, ctx.user.companyId))) return [];
    const items = await db.select({ id: customerOrderItems.id, productId: customerOrderItems.productId, quantity: customerOrderItems.quantity }).from(customerOrderItems).innerJoin(customerOrders, eq(customerOrders.id, customerOrderItems.orderId))
      .where(and(companyScope(customerOrders.companyId, ctx.user.companyId), eq(customerOrders.status, "open"), input?.warehouseId ? eq(customerOrders.warehouseId, input.warehouseId) : sql`1=1`));
    const progress = await progressOf(db, items);
    const totals = new Map<number, number>();
    for (const item of items) totals.set(item.productId, roundQty((totals.get(item.productId) ?? 0) + progress.get(item.id)!.remaining + progress.get(item.id)!.preparing));
    return Array.from(totals.entries()).filter(([, quantity]) => quantity > 0).map(([productId, quantity]) => ({ productId, quantity }));
  }),
});

/**
 * Facture d'une livraison : les lignes doivent appartenir à une commande en cours du même client et du même
 * entrepôt, sans dépasser le reste à livrer. Elles prennent le prix convenu à la commande.
 */
export async function orderLinesForDelivery(tx: Tx, actor: Actor, input: { customerOrderId: number; customerId: number | null; warehouseId: number; items: Array<{ productId: number; quantity: number; customerOrderItemId?: number | null; packagingId?: number | null; manualUnitPriceCents?: number | null }> }) {
  const order = await loadOrder(tx, actor, input.customerOrderId, true);
  if (order.status !== "open") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `La commande ${order.orderNumber} n’est plus en cours.` });
  if (order.customerId !== input.customerId || order.warehouseId !== input.warehouseId) throw new TRPCError({ code: "BAD_REQUEST", message: "La livraison doit être faite pour le client et depuis l’entrepôt de la commande." });
  const orderItems = await tx.select().from(customerOrderItems).where(eq(customerOrderItems.orderId, order.id));
  const progress = await progressOf(tx, orderItems);
  const lines = new Map<number, { unitPriceCents: number }>();
  const requested = new Map<number, number>();
  for (const item of input.items) {
    const line = orderItems.find((row: any) => row.id === item.customerOrderItemId);
    if (!line || line.productId !== item.productId) throw new TRPCError({ code: "BAD_REQUEST", message: "Chaque ligne livrée doit venir de la commande." });
    if (item.packagingId || item.manualUnitPriceCents) throw new TRPCError({ code: "BAD_REQUEST", message: "Une ligne de commande se livre à l’unité, au prix convenu." });
    requested.set(line.id, roundQty((requested.get(line.id) ?? 0) + item.quantity));
    lines.set(line.id, { unitPriceCents: line.unitPriceCents });
  }
  for (const [id, quantity] of Array.from(requested.entries())) {
    const line = orderItems.find((row: any) => row.id === id)!;
    const remaining = progress.get(id)!.remaining;
    if (quantity > remaining) throw new TRPCError({ code: "BAD_REQUEST", message: `${line.productName} : il reste ${remaining} à livrer sur la commande.` });
  }
  return { order, lines };
}
