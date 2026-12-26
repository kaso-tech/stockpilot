import { TRPCError } from "@trpc/server";
import { assertModuleAllowed } from "../subscriptionPlan";
import { and, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, containerMovements, customers, products, returnableContainers, saleSettings, sales, suppliers, users, warehouses } from "../../drizzle/schema";
import {
  CONTAINER_PAYMENT_METHODS, MAX_CONTAINER_QUANTITY, containerBalances, containersForLines, saleContainerStatus,
  type ContainerMovementKind, type ContainerPartyType,
} from "@shared/containers";
import { can, type Permission } from "@shared/permissions";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { moneyLabel } from "../moneyLabel";
import { assertSellerWarehouseAccess } from "../sellerWarehouseAccess";
import { adminProcedure, permissionProcedure, protectedProcedure, router } from "../_core/trpc";

type Tx = any;
type Actor = { id: number; companyId: number | null; role?: string | null; permissions?: readonly string[] | null };
type NewMovement = typeof containerMovements.$inferInsert;
const MAX_CENTS = 2_000_000_000;

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

export async function containersEnabled(db: Tx, companyId: number | null) {
  const row = (await db.select({ enabled: saleSettings.returnableContainersEnabled }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  return Boolean(row?.enabled);
}

function requirePermission(actor: Actor, permission: Permission) {
  if (!can(actor.role, permission, actor.permissions)) throw new TRPCError({ code: "FORBIDDEN", message: "Action non autorisée pour votre rôle." });
}

type ProductContainer = { id: number; containerId?: number | null; containerQuantity?: number | null };

/** Lignes (produit, quantité) → emballages par type, pour les produits qui en ont un. */
function linesToContainers(lines: Array<{ productId: number; quantity: number }>, productRows: ProductContainer[]) {
  return containersForLines(lines.map(line => { const product = productRows.find(row => row.id === line.productId); return { quantity: line.quantity, containerId: product?.containerId ?? null, containerQuantity: product?.containerQuantity ?? 1 }; }));
}

async function insertMovements(tx: Tx, companyId: number | null, rows: NewMovement[]) {
  if (!rows.length || companyId == null) return;
  await tx.insert(containerMovements).values(rows);
}

/** Vente encaissée (sortie de stock) : les emballages partent chez le client, ou au comptoir sans client. */
export async function recordSaleContainers(tx: Tx, actor: Actor, input: { saleId: number; customerId: number | null; warehouseId: number | null; items: Array<{ productId: number; quantity: number }>; productRows: ProductContainer[] }) {
  const byContainer = linesToContainers(input.items, input.productRows);
  if (!byContainer.size || !(await containersEnabled(tx, actor.companyId))) return;
  await insertMovements(tx, actor.companyId, Array.from(byContainer.entries()).map(([containerId, quantity]) => ({
    companyId: actor.companyId!, containerId, warehouseId: input.warehouseId, partyType: input.customerId ? "customer" : "counter", customerId: input.customerId, kind: "sale", balanceDelta: quantity, saleId: input.saleId, createdByUserId: actor.id,
  })));
}

/** Marchandise rapportée : ses emballages reviennent avec elle. */
export async function recordSaleReturnContainers(tx: Tx, actor: Actor, input: { saleId: number; saleReturnId: number; customerId: number | null; warehouseId: number | null; lines: Array<{ productId: number; quantity: number }> }) {
  if (!(await containersEnabled(tx, actor.companyId))) return;
  const productRows = await tx.select({ id: products.id, containerId: products.containerId, containerQuantity: products.containerQuantity }).from(products).where(and(inArray(products.id, input.lines.map(line => line.productId)), companyScope(products.companyId, actor.companyId)));
  const byContainer = linesToContainers(input.lines, productRows);
  await insertMovements(tx, actor.companyId, Array.from(byContainer.entries()).map(([containerId, quantity]) => ({
    companyId: actor.companyId!, containerId, warehouseId: input.warehouseId, partyType: input.customerId ? "customer" : "counter", customerId: input.customerId, kind: "sale_return", balanceDelta: -quantity, saleId: input.saleId, saleReturnId: input.saleReturnId, createdByUserId: actor.id,
  })));
}

/** Réception fournisseur : l'entreprise détient désormais des emballages du fournisseur. */
export async function recordPurchaseContainers(tx: Tx, actor: Actor, input: { purchaseOrderId: number; supplierId: number; warehouseId: number; lines: Array<{ productId: number; quantity: number }>; productRows: ProductContainer[] }) {
  const byContainer = linesToContainers(input.lines, input.productRows);
  if (!byContainer.size || !(await containersEnabled(tx, actor.companyId))) return;
  await insertMovements(tx, actor.companyId, Array.from(byContainer.entries()).map(([containerId, quantity]) => ({
    companyId: actor.companyId!, containerId, warehouseId: input.warehouseId, partyType: "supplier", supplierId: input.supplierId, kind: "purchase", balanceDelta: -quantity, purchaseOrderId: input.purchaseOrderId, createdByUserId: actor.id,
  })));
}

/** Consignes encaissées ou remboursées (hors soldes d'ouverture) : pour la caisse et la trésorerie. */
export async function containerCashMovements(db: Tx, companyId: number | null, filter: { since?: Date; from?: Date; to?: Date; warehouseId?: number }) {
  return db.select({ method: containerMovements.method, depositCents: containerMovements.depositCents, createdAt: containerMovements.createdAt, warehouseId: containerMovements.warehouseId }).from(containerMovements)
    .where(and(companyScope(containerMovements.companyId, companyId), isNotNull(containerMovements.method), sql`${containerMovements.depositCents} <> 0`,
      ...(filter.since ? [gte(containerMovements.createdAt, filter.since)] : []), ...(filter.from ? [gte(containerMovements.createdAt, filter.from)] : []), ...(filter.to ? [lte(containerMovements.createdAt, filter.to)] : []),
      ...(filter.warehouseId ? [eq(containerMovements.warehouseId, filter.warehouseId)] : [])));
}

async function loadContainers(db: Tx, companyId: number | null): Promise<Array<typeof returnableContainers.$inferSelect>> {
  return db.select().from(returnableContainers).where(companyScope(returnableContainers.companyId, companyId)).orderBy(returnableContainers.name);
}

type PartyKey = { partyType: ContainerPartyType; customerId?: number | null; supplierId?: number | null };
function partyFilter(party: PartyKey) {
  if (party.partyType === "customer") return and(eq(containerMovements.partyType, "customer"), eq(containerMovements.customerId, party.customerId!));
  if (party.partyType === "supplier") return and(eq(containerMovements.partyType, "supplier"), eq(containerMovements.supplierId, party.supplierId!));
  return eq(containerMovements.partyType, party.partyType);
}

async function partyMovements(db: Tx, companyId: number | null, party: PartyKey): Promise<Array<typeof containerMovements.$inferSelect>> {
  return db.select().from(containerMovements).where(and(companyScope(containerMovements.companyId, companyId), partyFilter(party)));
}

async function emptyStock(db: Tx, companyId: number | null, warehouseId: number, containerId: number) {
  const row = (await db.select({ total: sql<number>`coalesce(sum(${containerMovements.emptyStockDelta}), 0)` }).from(containerMovements).where(and(companyScope(containerMovements.companyId, companyId), eq(containerMovements.warehouseId, warehouseId), eq(containerMovements.containerId, containerId))))[0];
  return Number(row?.total ?? 0);
}

const count = z.number().int().min(0).max(MAX_CONTAINER_QUANTITY);
const signedCents = z.number().int().min(-MAX_CENTS).max(MAX_CENTS);
const operationInput = z.object({
  operationId: z.string().trim().min(8).max(80),
  operation: z.enum(["customer", "supplier", "adjustment", "opening"]),
  partyType: z.enum(["customer", "counter", "supplier", "internal"]),
  customerId: z.number().int().positive().nullable().optional(),
  supplierId: z.number().int().positive().nullable().optional(),
  warehouseId: z.number().int().positive(),
  saleId: z.number().int().positive().nullable().optional(),
  method: z.enum(CONTAINER_PAYMENT_METHODS).nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
  lines: z.array(z.object({
    containerId: z.number().int().positive(),
    /** Vides rendus (par le client, ou au fournisseur). */
    returned: count.default(0),
    /** Emballages perdus ou cassés par le client. */
    lost: count.default(0),
    /** Consigne : + reçue par l'entreprise, − versée ou remboursée par elle. */
    depositCents: signedCents.default(0),
    /** Ajustement : écart du stock de vides ; solde d'ouverture : emballages en compte. */
    quantity: z.number().int().min(-MAX_CONTAINER_QUANTITY).max(MAX_CONTAINER_QUANTITY).default(0),
  })).min(1).max(30),
});

export const containersRouter = router({
  settings: protectedProcedure.query(async ({ ctx }) => ({ enabled: await containersEnabled(await requireDb(), ctx.user.companyId) })),
  saveSettings: adminProcedure.input(z.object({ enabled: z.boolean() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.enabled) await assertModuleAllowed(db, ctx.user.companyId, "containers");
    const row = (await db.select({ id: saleSettings.id }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
    if (row) await db.update(saleSettings).set({ returnableContainersEnabled: input.enabled, updatedByUserId: ctx.user.id }).where(eq(saleSettings.id, row.id));
    else await db.insert(saleSettings).values({ companyId: ctx.user.companyId!, returnableContainersEnabled: input.enabled, updatedByUserId: ctx.user.id });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Modification", entityType: "Paramètres", entityId: null, detail: `Emballages consignés ${input.enabled ? "activés" : "désactivés"}` });
    return { enabled: input.enabled };
  }),

  /** Types d'emballages, avec le nombre de produits rattachés. */
  list: protectedProcedure.query(async ({ ctx }) => {
    const db = await requireDb();
    const [rows, usage] = await Promise.all([
      loadContainers(db, ctx.user.companyId),
      db.select({ containerId: products.containerId, total: sql<number>`count(*)` }).from(products).where(and(companyScope(products.companyId, ctx.user.companyId), isNotNull(products.containerId))).groupBy(products.containerId),
    ]);
    return rows.map(row => ({ ...row, productCount: Number(usage.find(item => item.containerId === row.id)?.total ?? 0) }));
  }),
  saveType: permissionProcedure("catalog.manage").input(z.object({ id: z.number().int().positive().optional(), name: z.string().trim().min(2).max(120), depositCents: z.number().int().min(0).max(MAX_CENTS), active: z.boolean().default(true) })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const duplicate = (await db.select({ id: returnableContainers.id }).from(returnableContainers).where(and(companyScope(returnableContainers.companyId, ctx.user.companyId), eq(returnableContainers.name, input.name))).limit(1))[0];
    if (duplicate && duplicate.id !== input.id) throw new TRPCError({ code: "CONFLICT", message: "Un emballage porte déjà ce nom." });
    let id = input.id;
    if (id) {
      const existing = (await db.select({ id: returnableContainers.id }).from(returnableContainers).where(and(eq(returnableContainers.id, id), companyScope(returnableContainers.companyId, ctx.user.companyId))).limit(1))[0];
      if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Emballage introuvable." });
      await db.update(returnableContainers).set({ name: input.name, depositCents: input.depositCents, active: input.active }).where(eq(returnableContainers.id, id));
    } else {
      const result = await db.insert(returnableContainers).values({ companyId: ctx.user.companyId!, name: input.name, depositCents: input.depositCents, active: input.active });
      id = Number(result[0].insertId);
    }
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: input.id ? "Emballage modifié" : "Emballage ajouté", entityType: "Emballage consigné", entityId: String(id), detail: `${input.name} · consigne ${moneyLabel(input.depositCents)}` });
    return { id };
  }),
  /** Supprime un emballage jamais utilisé ; sinon le désactive (l'historique reste lisible). */
  removeType: permissionProcedure("catalog.manage").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const existing = (await db.select().from(returnableContainers).where(and(eq(returnableContainers.id, input.id), companyScope(returnableContainers.companyId, ctx.user.companyId))).limit(1))[0];
    if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Emballage introuvable." });
    const used = (await db.select({ id: containerMovements.id }).from(containerMovements).where(and(companyScope(containerMovements.companyId, ctx.user.companyId), eq(containerMovements.containerId, input.id))).limit(1))[0];
    await db.update(products).set({ containerId: null }).where(and(companyScope(products.companyId, ctx.user.companyId), eq(products.containerId, input.id)));
    if (used) await db.update(returnableContainers).set({ active: false }).where(eq(returnableContainers.id, input.id));
    else await db.delete(returnableContainers).where(eq(returnableContainers.id, input.id));
    return { archived: Boolean(used) };
  }),

  /** Vue d'ensemble : soldes par tiers et vides en stock par entrepôt. */
  overview: permissionProcedure("stock.view").query(async ({ ctx }) => {
    const db = await requireDb();
    const [containerRows, movements, customerRows, supplierRows, warehouseRows] = await Promise.all([
      loadContainers(db, ctx.user.companyId),
      db.select({ containerId: containerMovements.containerId, partyType: containerMovements.partyType, customerId: containerMovements.customerId, supplierId: containerMovements.supplierId, warehouseId: containerMovements.warehouseId, balanceDelta: containerMovements.balanceDelta, emptyStockDelta: containerMovements.emptyStockDelta, depositCents: containerMovements.depositCents, retainedCents: containerMovements.retainedCents }).from(containerMovements).where(companyScope(containerMovements.companyId, ctx.user.companyId)),
      db.select({ id: customers.id, name: customers.name, phone: customers.phone }).from(customers).where(companyScope(customers.companyId, ctx.user.companyId)),
      db.select({ id: suppliers.id, name: suppliers.name, phone: suppliers.phone }).from(suppliers).where(companyScope(suppliers.companyId, ctx.user.companyId)),
      db.select({ id: warehouses.id, name: warehouses.name }).from(warehouses).where(companyScope(warehouses.companyId, ctx.user.companyId)),
    ]);
    const deposits = new Map(containerRows.map(row => [row.id, row.depositCents]));
    const groups = new Map<string, { partyType: ContainerPartyType; customerId: number | null; supplierId: number | null; rows: typeof movements }>();
    for (const row of movements) {
      if (row.partyType === "internal") continue;
      const key = `${row.partyType}:${row.customerId ?? ""}:${row.supplierId ?? ""}`;
      const group = groups.get(key) ?? { partyType: row.partyType, customerId: row.customerId, supplierId: row.supplierId, rows: [] };
      group.rows.push(row);
      groups.set(key, group);
    }
    const parties = Array.from(groups.values()).map(group => {
      const party = group.partyType === "customer" ? customerRows.find(row => row.id === group.customerId) : group.partyType === "supplier" ? supplierRows.find(row => row.id === group.supplierId) : null;
      return { partyType: group.partyType, customerId: group.customerId, supplierId: group.supplierId, name: party?.name ?? (group.partyType === "counter" ? "Clients au comptoir" : "Tiers supprimé"), phone: party?.phone ?? null, balances: containerBalances(group.rows, deposits) };
    }).filter(party => party.balances.length).sort((left, right) => left.name.localeCompare(right.name, "fr"));
    const empties = new Map<string, { warehouseId: number; warehouseName: string; containerId: number; quantity: number }>();
    for (const row of movements) {
      if (!row.emptyStockDelta || !row.warehouseId) continue;
      const key = `${row.warehouseId}:${row.containerId}`;
      const current = empties.get(key) ?? { warehouseId: row.warehouseId, warehouseName: warehouseRows.find(item => item.id === row.warehouseId)?.name ?? "Entrepôt", containerId: row.containerId, quantity: 0 };
      current.quantity += row.emptyStockDelta;
      empties.set(key, current);
    }
    return { containers: containerRows, parties, empties: Array.from(empties.values()).filter(row => row.quantity !== 0) };
  }),

  /** Solde d'un client, du comptoir ou d'un fournisseur, avec ses derniers mouvements. */
  party: protectedProcedure.input(z.object({ partyType: z.enum(["customer", "counter", "supplier"]), customerId: z.number().int().positive().optional(), supplierId: z.number().int().positive().optional() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.partyType === "customer" && !input.customerId) throw new TRPCError({ code: "BAD_REQUEST", message: "Client manquant." });
    if (input.partyType === "supplier" && !input.supplierId) throw new TRPCError({ code: "BAD_REQUEST", message: "Fournisseur manquant." });
    const [containerRows, rows] = await Promise.all([loadContainers(db, ctx.user.companyId), partyMovements(db, ctx.user.companyId, input)]);
    const recent = [...rows].sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime() || right.id - left.id).slice(0, 30);
    return { balances: containerBalances(rows, new Map(containerRows.map(row => [row.id, row.depositCents]))), recent };
  }),

  /** Emballages d'une vente : remis, rendus, couverts par une consigne, restant à régler. */
  sale: protectedProcedure.input(z.object({ saleId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const sale = (await db.select({ id: sales.id, customerId: sales.customerId, warehouseId: sales.warehouseId, invoiceNumber: sales.invoiceNumber }).from(sales).where(and(eq(sales.id, input.saleId), companyScope(sales.companyId, ctx.user.companyId))).limit(1))[0];
    if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Vente introuvable." });
    const [containerRows, rows] = await Promise.all([loadContainers(db, ctx.user.companyId), db.select().from(containerMovements).where(and(companyScope(containerMovements.companyId, ctx.user.companyId), eq(containerMovements.saleId, sale.id)))]);
    const ids = Array.from(new Set(rows.map(row => row.containerId)));
    const lines = ids.map(containerId => {
      const container = containerRows.find(row => row.id === containerId);
      const own = rows.filter(row => row.containerId === containerId);
      const sum = (kinds: ContainerMovementKind[], pick: (row: (typeof rows)[number]) => number) => own.filter(row => kinds.includes(row.kind)).reduce((total, row) => total + pick(row), 0);
      const given = sum(["sale", "sale_return"], row => row.balanceDelta);
      const status = saleContainerStatus(given, { returned: sum(["customer_return"], row => -row.balanceDelta), lost: sum(["loss"], row => -row.balanceDelta), depositCents: sum(["deposit", "customer_return", "loss"], row => row.depositCents - row.retainedCents) }, container?.depositCents ?? 0);
      return { containerId, name: container?.name ?? "Emballage", depositCents: container?.depositCents ?? 0, ...status, depositHeldCents: sum(["deposit", "customer_return", "loss"], row => row.depositCents - row.retainedCents) };
    }).filter(line => line.given > 0);
    return { sale, lines };
  }),

  /** Journal des mouvements, filtrable par période, emballage et type de tiers. */
  movements: permissionProcedure("stock.view").input(z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), containerId: z.number().int().positive().optional(), partyType: z.enum(["customer", "counter", "supplier", "internal"]).optional() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    return db.select({ id: containerMovements.id, createdAt: containerMovements.createdAt, kind: containerMovements.kind, partyType: containerMovements.partyType, customerId: containerMovements.customerId, supplierId: containerMovements.supplierId, customerName: customers.name, supplierName: suppliers.name, containerId: containerMovements.containerId, containerName: returnableContainers.name, balanceDelta: containerMovements.balanceDelta, emptyStockDelta: containerMovements.emptyStockDelta, depositCents: containerMovements.depositCents, retainedCents: containerMovements.retainedCents, method: containerMovements.method, saleId: containerMovements.saleId, invoiceNumber: sales.invoiceNumber, purchaseOrderId: containerMovements.purchaseOrderId, note: containerMovements.note, warehouseName: warehouses.name, userName: users.name })
      .from(containerMovements).innerJoin(returnableContainers, eq(returnableContainers.id, containerMovements.containerId))
      .leftJoin(customers, eq(customers.id, containerMovements.customerId)).leftJoin(suppliers, eq(suppliers.id, containerMovements.supplierId)).leftJoin(sales, eq(sales.id, containerMovements.saleId))
      .leftJoin(warehouses, eq(warehouses.id, containerMovements.warehouseId)).leftJoin(users, eq(users.id, containerMovements.createdByUserId))
      .where(and(companyScope(containerMovements.companyId, ctx.user.companyId), gte(containerMovements.createdAt, new Date(`${input.from}T00:00:00`)), lte(containerMovements.createdAt, new Date(`${input.to}T23:59:59`)),
        ...(input.containerId ? [eq(containerMovements.containerId, input.containerId)] : []), ...(input.partyType ? [eq(containerMovements.partyType, input.partyType)] : [])))
      .orderBy(desc(containerMovements.createdAt), desc(containerMovements.id)).limit(3000);
  }),

  /**
   * Opération au comptoir ou au dépôt : vides rendus, emballages perdus, consigne encaissée ou remboursée (client) ;
   * vides remis et consigne versée ou remboursée (fournisseur) ; ajustement du stock de vides ; solde d'ouverture.
   */
  record: protectedProcedure.input(operationInput).mutation(async ({ ctx, input }) => {
    const actor = ctx.user;
    const permission: Permission = input.operation === "customer" ? "sales.create" : input.operation === "supplier" ? "purchasing.manage" : input.operation === "adjustment" ? "stock.adjust" : input.partyType === "supplier" ? "purchasing.manage" : "customers.manage";
    requirePermission(actor, permission);
    const expectedParty = { customer: ["customer", "counter"], supplier: ["supplier"], adjustment: ["internal"], opening: ["customer", "supplier"] }[input.operation];
    if (!expectedParty.includes(input.partyType)) throw new TRPCError({ code: "BAD_REQUEST", message: "Opération incompatible avec ce tiers." });
    if (input.partyType === "customer" && !input.customerId) throw new TRPCError({ code: "BAD_REQUEST", message: "Choisissez le client." });
    if (input.partyType === "supplier" && !input.supplierId) throw new TRPCError({ code: "BAD_REQUEST", message: "Choisissez le fournisseur." });
    const hasMoney = input.lines.some(line => line.depositCents !== 0);
    if (input.operation === "opening" || input.operation === "adjustment") { if (input.method) throw new TRPCError({ code: "BAD_REQUEST", message: "Aucun paiement pour cette opération." }); }
    else if (hasMoney && !input.method) throw new TRPCError({ code: "BAD_REQUEST", message: "Indiquez le moyen de paiement de la consigne." });
    if (input.operation === "adjustment" && !input.note?.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: "Indiquez le motif de l’ajustement (casse, achat de vides, inventaire…)." });
    const db = await requireDb();
    if (!(await containersEnabled(db, actor.companyId))) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Les emballages consignés ne sont pas activés." });
    // Rejeu (double clic, réseau) : l'opération déjà enregistrée n'est pas dupliquée.
    const replay = (await db.select({ id: containerMovements.id }).from(containerMovements).where(and(companyScope(containerMovements.companyId, actor.companyId), eq(containerMovements.operationId, input.operationId))).limit(1))[0];
    if (replay) return { success: true, replayed: true };
    return db.transaction(async (tx: Tx) => {
      const warehouse = await assertSellerWarehouseAccess(tx, actor as never, input.warehouseId, { requireActive: true });
      let partyName = input.partyType === "counter" ? "Comptoir" : "Stock de vides";
      if (input.partyType === "customer") {
        const customer = (await tx.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.id, input.customerId!), companyScope(customers.companyId, actor.companyId))).limit(1))[0];
        if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
        partyName = customer.name;
      }
      if (input.partyType === "supplier") {
        const supplier = (await tx.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(and(eq(suppliers.id, input.supplierId!), companyScope(suppliers.companyId, actor.companyId))).limit(1))[0];
        if (!supplier) throw new TRPCError({ code: "NOT_FOUND", message: "Fournisseur introuvable." });
        partyName = supplier.name;
      }
      if (input.saleId) {
        const sale = (await tx.select({ id: sales.id, customerId: sales.customerId }).from(sales).where(and(eq(sales.id, input.saleId), companyScope(sales.companyId, actor.companyId))).limit(1))[0];
        if (!sale || (sale.customerId ?? null) !== (input.partyType === "customer" ? input.customerId : null)) throw new TRPCError({ code: "BAD_REQUEST", message: "Vente incompatible avec ce client." });
      }
      const containerRows = await loadContainers(tx, actor.companyId);
      const party: PartyKey = { partyType: input.partyType, customerId: input.customerId, supplierId: input.supplierId };
      const balances = input.partyType === "internal" ? [] : containerBalances(await partyMovements(tx, actor.companyId, party), new Map(containerRows.map(row => [row.id, row.depositCents])));
      const base = { companyId: actor.companyId!, warehouseId: warehouse.id, partyType: input.partyType, customerId: input.partyType === "customer" ? input.customerId! : null, supplierId: input.partyType === "supplier" ? input.supplierId! : null, saleId: input.saleId ?? null, operationId: input.operationId, note: input.note?.trim() || null, createdByUserId: actor.id } as const;
      const rows: NewMovement[] = [];
      const summary: string[] = [];
      const seen = new Set<number>();
      for (const line of input.lines) {
        if (seen.has(line.containerId)) throw new TRPCError({ code: "BAD_REQUEST", message: "Chaque emballage ne figure qu’une fois." });
        seen.add(line.containerId);
        const container = containerRows.find(row => row.id === line.containerId);
        if (!container) throw new TRPCError({ code: "NOT_FOUND", message: "Emballage introuvable." });
        const current = balances.find(row => row.containerId === container.id) ?? { balance: 0, depositHeldCents: 0 };
        if (input.operation === "customer") {
          if (!line.returned && !line.lost && !line.depositCents) continue;
          const named = input.partyType === "customer";
          if (named && line.returned + line.lost > current.balance) throw new TRPCError({ code: "BAD_REQUEST", message: `${partyName} n’a que ${Math.max(0, current.balance)} ${container.name} en compte. Pour des emballages remis avant l’activation, saisissez d’abord son solde d’ouverture.` });
          const retainedCents = line.lost ? Math.min(line.lost * container.depositCents, Math.max(0, current.depositHeldCents + line.depositCents)) : 0;
          if (named && current.depositHeldCents + line.depositCents - retainedCents < 0) throw new TRPCError({ code: "BAD_REQUEST", message: `La consigne remboursée dépasse celle détenue pour ${container.name} (${moneyLabel(Math.max(0, current.depositHeldCents))}).` });
          if (line.returned) rows.push({ ...base, containerId: container.id, kind: "customer_return", balanceDelta: -line.returned, emptyStockDelta: line.returned, depositCents: line.depositCents < 0 ? line.depositCents : 0, method: line.depositCents < 0 ? input.method! : null });
          if (line.depositCents > 0 || (line.depositCents < 0 && !line.returned)) rows.push({ ...base, containerId: container.id, kind: "deposit", depositCents: line.depositCents, method: input.method! });
          if (line.lost) rows.push({ ...base, containerId: container.id, kind: "loss", balanceDelta: -line.lost, retainedCents });
          summary.push([line.returned ? `${line.returned} rendu(s)` : "", line.lost ? `${line.lost} perdu(s)` : "", line.depositCents ? `consigne ${line.depositCents > 0 ? "reçue" : "remboursée"} ${moneyLabel(Math.abs(line.depositCents))}` : ""].filter(Boolean).join(", ") + ` · ${container.name}`);
        } else if (input.operation === "supplier") {
          if (!line.returned && !line.depositCents) continue;
          if (line.returned) {
            if (line.returned > -current.balance) throw new TRPCError({ code: "BAD_REQUEST", message: `Vous ne devez que ${Math.max(0, -current.balance)} ${container.name} à ${partyName}. Pour des emballages reçus avant l’activation, saisissez d’abord le solde d’ouverture.` });
            const stock = await emptyStock(tx, actor.companyId, warehouse.id, container.id);
            if (line.returned > stock) throw new TRPCError({ code: "BAD_REQUEST", message: `Seulement ${stock} ${container.name} vide(s) en stock dans ${warehouse.name}. Ajustez le stock de vides si besoin.` });
          }
          if (line.returned) rows.push({ ...base, containerId: container.id, kind: "supplier_return", balanceDelta: line.returned, emptyStockDelta: -line.returned, depositCents: line.depositCents > 0 ? line.depositCents : 0, method: line.depositCents > 0 ? input.method! : null });
          if (line.depositCents < 0 || (line.depositCents > 0 && !line.returned)) rows.push({ ...base, containerId: container.id, kind: "deposit", depositCents: line.depositCents, method: input.method! });
          summary.push([line.returned ? `${line.returned} vide(s) rendu(s)` : "", line.depositCents ? `consigne ${line.depositCents < 0 ? "versée" : "remboursée"} ${moneyLabel(Math.abs(line.depositCents))}` : ""].filter(Boolean).join(", ") + ` · ${container.name}`);
        } else if (input.operation === "adjustment") {
          if (!line.quantity) continue;
          const stock = await emptyStock(tx, actor.companyId, warehouse.id, container.id);
          if (stock + line.quantity < 0) throw new TRPCError({ code: "BAD_REQUEST", message: `Seulement ${stock} ${container.name} vide(s) en stock dans ${warehouse.name}.` });
          rows.push({ ...base, containerId: container.id, kind: "adjustment", emptyStockDelta: line.quantity });
          summary.push(`${line.quantity > 0 ? "+" : ""}${line.quantity} ${container.name}`);
        } else {
          if (!line.quantity && !line.depositCents) continue;
          if (line.quantity < 0 || line.depositCents < 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Le solde d’ouverture se saisit en nombre positif." });
          // Fournisseur : emballages et consigne que l'entreprise lui doit / lui a versés.
          const sign = input.partyType === "supplier" ? -1 : 1;
          rows.push({ ...base, containerId: container.id, kind: "opening", balanceDelta: sign * line.quantity, depositCents: sign * line.depositCents });
          summary.push(`${line.quantity} ${container.name}${line.depositCents ? ` · consigne ${moneyLabel(line.depositCents)}` : ""}`);
        }
      }
      if (!rows.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Saisissez au moins une quantité ou un montant." });
      await tx.insert(containerMovements).values(rows);
      await tx.insert(auditLogs).values({ companyId: actor.companyId!, actorUserId: actor.id, action: { customer: "Emballages client", supplier: "Emballages fournisseur", adjustment: "Ajustement des vides", opening: "Solde d’ouverture des emballages" }[input.operation], entityType: "Emballage consigné", entityId: input.customerId ? String(input.customerId) : input.supplierId ? String(input.supplierId) : null, detail: `${partyName} : ${summary.join(" ; ")}` });
      return { success: true, replayed: false };
    });
  }),
});
