import { TRPCError } from "@trpc/server";
import { assertModuleAllowed } from "../subscriptionPlan";
import { and, desc, eq, gte, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { agents, auditLogs, customers, deliveryRunStops, deliveryRuns, salePayments, saleItems, saleSettings, sales, warehouses } from "../../drizzle/schema";
import { can } from "@shared/permissions";
import { roundQty } from "@shared/quantity";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { moneyLabel } from "../moneyLabel";
import { assertSellerWarehouseAccess } from "../sellerWarehouseAccess";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";

type Tx = any;
type Actor = { id: number; companyId: number | null; role?: string | null; permissions?: readonly string[] | null };
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

export async function runsEnabled(db: Tx, companyId: number | null) {
  const row = (await db.select({ enabled: saleSettings.deliveryRunsEnabled }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  return Boolean(row?.enabled);
}

export function runNumber(date: Date, id: number) {
  return `TRN-${date.toISOString().slice(0, 10).replace(/-/g, "")}-${String(id).padStart(4, "0")}`;
}

/** Préparer les tournées : ceux qui vendent (pas le caissier ni l'agent commercial). */
function canPlan(actor: Actor) { return actor.role !== "cashier" && actor.role !== "agent" && can(actor.role, "sales.create", actor.permissions); }

/** Fiche équipe liée au compte connecté (le livreur). */
async function ownAgentId(db: Tx, actor: Actor) {
  const row = (await db.select({ id: agents.id }).from(agents).where(and(eq(agents.userId, actor.id), companyScope(agents.companyId, actor.companyId))).limit(1))[0];
  return row?.id ?? null;
}

async function loadRun(db: Tx, actor: Actor, id: number, forUpdate = false) {
  const query = db.select().from(deliveryRuns).where(and(eq(deliveryRuns.id, id), companyScope(deliveryRuns.companyId, actor.companyId))).limit(1);
  const run = (await (forUpdate ? query.for("update") : query))[0];
  if (!run) throw new TRPCError({ code: "NOT_FOUND", message: "Tournée introuvable." });
  const planner = canPlan(actor);
  const driver = run.driverAgentId != null && run.driverAgentId === (await ownAgentId(db, actor));
  if (!planner && !driver) throw new TRPCError({ code: "NOT_FOUND", message: "Tournée introuvable." });
  return { run, planner, driver };
}

function assertPlanner(planner: boolean) {
  if (!planner) throw new TRPCError({ code: "FORBIDDEN", message: "Seul le responsable des livraisons prépare la tournée." });
}

/** Factures pouvant partir en tournée : client, entrepôt de la tournée, non annulées, pas déjà sur une tournée active ou livrées. */
async function assertStopsAvailable(tx: Tx, actor: Actor, warehouseId: number, saleIds: number[], exceptRunId?: number) {
  if (!saleIds.length) return [];
  const rows = await tx.select({ id: sales.id, invoiceNumber: sales.invoiceNumber, channel: sales.channel, status: sales.status, customerId: sales.customerId, warehouseId: sales.warehouseId }).from(sales).where(and(inArray(sales.id, saleIds), companyScope(sales.companyId, actor.companyId)));
  if (rows.length !== new Set(saleIds).size) throw new TRPCError({ code: "NOT_FOUND", message: "Une facture est introuvable." });
  for (const row of rows) {
    if (row.channel !== "invoice" || !row.customerId) throw new TRPCError({ code: "BAD_REQUEST", message: `${row.invoiceNumber} : seule une facture client part en tournée.` });
    if (row.status === "void") throw new TRPCError({ code: "BAD_REQUEST", message: `${row.invoiceNumber} est annulée.` });
    if (row.warehouseId !== warehouseId) throw new TRPCError({ code: "BAD_REQUEST", message: `${row.invoiceNumber} n’est pas facturée depuis l’entrepôt de la tournée.` });
  }
  const busy = await tx.select({ saleId: deliveryRunStops.saleId, runNumber: deliveryRuns.runNumber, runStatus: deliveryRuns.status, stopStatus: deliveryRunStops.status, runId: deliveryRuns.id }).from(deliveryRunStops).innerJoin(deliveryRuns, eq(deliveryRuns.id, deliveryRunStops.runId))
    .where(and(inArray(deliveryRunStops.saleId, saleIds), companyScope(deliveryRuns.companyId, actor.companyId), ne(deliveryRuns.status, "cancelled")));
  for (const row of busy) {
    if (row.runId === exceptRunId) continue;
    const invoice = rows.find((sale: any) => sale.id === row.saleId)!.invoiceNumber;
    if (row.runStatus === "planned" || row.runStatus === "in_progress") throw new TRPCError({ code: "CONFLICT", message: `${invoice} est déjà sur la tournée ${row.runNumber}.` });
    if (row.stopStatus === "delivered") throw new TRPCError({ code: "CONFLICT", message: `${invoice} a déjà été livrée (tournée ${row.runNumber}).` });
  }
  return rows;
}

type StopRow = { id: number; runId: number; saleId: number; position: number; status: "pending" | "delivered" | "failed"; failureReason: string | null; receiverName: string | null; note: string | null; completedAt: Date | null; invoiceNumber: string; deliveryNoteNumber: string | null; saleStatus: "draft" | "partial" | "paid" | "void"; totalCents: number; returnedCents: number; amountPaidCents: number; deliveryAddress: string | null; salesAgentId: number | null; cashierId: number | null; createdAt: Date; customerId: number | null; customerName: string | null; customerPhone: string | null; customerAddress: string | null };
async function stopDetails(db: Tx, runIds: number[]): Promise<StopRow[]> {
  if (!runIds.length) return [];
  return db.select({
    id: deliveryRunStops.id, runId: deliveryRunStops.runId, saleId: deliveryRunStops.saleId, position: deliveryRunStops.position, status: deliveryRunStops.status, failureReason: deliveryRunStops.failureReason, receiverName: deliveryRunStops.receiverName, note: deliveryRunStops.note, completedAt: deliveryRunStops.completedAt,
    invoiceNumber: sales.invoiceNumber, deliveryNoteNumber: sales.deliveryNoteNumber, saleStatus: sales.status, totalCents: sales.totalCents, returnedCents: sales.returnedCents, amountPaidCents: sales.amountPaidCents, deliveryAddress: sales.deliveryAddress, salesAgentId: sales.salesAgentId, cashierId: sales.cashierId, createdAt: sales.createdAt,
    customerId: customers.id, customerName: customers.name, customerPhone: customers.phone, customerAddress: customers.address,
  }).from(deliveryRunStops).innerJoin(sales, eq(sales.id, deliveryRunStops.saleId)).leftJoin(customers, eq(customers.id, sales.customerId)).where(inArray(deliveryRunStops.runId, runIds)).orderBy(deliveryRunStops.position, deliveryRunStops.id);
}

/** Encaissements du livreur pendant la tournée, par moyen de paiement. */
async function collected(db: Tx, runId: number): Promise<Array<{ saleId: number; method: string; cents: number }>> {
  const rows = await db.select({ saleId: salePayments.saleId, method: salePayments.method, cents: sql<number>`coalesce(sum(${salePayments.amountCents}), 0)` }).from(salePayments).where(eq(salePayments.deliveryRunId, runId)).groupBy(salePayments.saleId, salePayments.method);
  return rows.map((row: any) => ({ saleId: row.saleId, method: row.method as string, cents: Number(row.cents) }));
}

/**
 * Encaissement fait par le livreur : la tournée doit être en cours, la facture en faire partie, et
 * l'encaissant être le livreur ou un responsable. Les paiements sont alors rattachés à la tournée.
 */
export async function assertRunCheckout(tx: Tx, actor: Actor, runId: number, saleId: number) {
  const { run } = await loadRun(tx, actor, runId);
  if (run.status !== "in_progress") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La tournée n’est pas en cours." });
  const stop = (await tx.select({ id: deliveryRunStops.id, status: deliveryRunStops.status }).from(deliveryRunStops).where(and(eq(deliveryRunStops.runId, run.id), eq(deliveryRunStops.saleId, saleId))).limit(1))[0];
  if (!stop) throw new TRPCError({ code: "BAD_REQUEST", message: "Cette facture ne fait pas partie de la tournée." });
  if (stop.status === "failed") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cet arrêt est marqué « non livré » : remettez-le en attente avant d’encaisser." });
  return run;
}

async function audit(tx: Tx, actor: Actor, action: string, id: number, detail: string) {
  await tx.insert(auditLogs).values({ companyId: actor.companyId!, actorUserId: actor.id, action, entityType: "Tournée", entityId: String(id), detail });
}

const runFields = z.object({ runDate: day, driverAgentId: z.number().int().positive().nullable(), driverName: z.string().trim().max(160).nullable().optional(), vehicle: z.string().trim().max(80).nullable().optional(), note: z.string().trim().max(1000).nullable().optional() });

async function driverFor(tx: Tx, actor: Actor, input: z.infer<typeof runFields>) {
  if (input.driverAgentId) {
    const agent = (await tx.select({ id: agents.id, name: agents.name, active: agents.active }).from(agents).where(and(eq(agents.id, input.driverAgentId), companyScope(agents.companyId, actor.companyId))).limit(1))[0];
    if (!agent?.active) throw new TRPCError({ code: "NOT_FOUND", message: "Livreur introuvable ou inactif." });
    return { driverAgentId: agent.id, driverName: agent.name };
  }
  if (!input.driverName?.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: "Choisissez le livreur." });
  return { driverAgentId: null, driverName: input.driverName.trim() };
}

export const deliveryRunsRouter = router({
  settings: protectedProcedure.query(async ({ ctx }) => ({ enabled: await runsEnabled(await requireDb(), ctx.user.companyId) })),
  saveSettings: adminProcedure.input(z.object({ enabled: z.boolean() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.enabled) await assertModuleAllowed(db, ctx.user.companyId, "runs");
    const row = (await db.select({ id: saleSettings.id }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
    if (row) await db.update(saleSettings).set({ deliveryRunsEnabled: input.enabled, updatedByUserId: ctx.user.id }).where(eq(saleSettings.id, row.id));
    else await db.insert(saleSettings).values({ companyId: ctx.user.companyId!, deliveryRunsEnabled: input.enabled, updatedByUserId: ctx.user.id });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Modification", entityType: "Paramètres", entityId: null, detail: `Tournées de livraison ${input.enabled ? "activées" : "désactivées"}` });
    return input;
  }),

  /** Membres actifs de l'équipe pouvant livrer. */
  drivers: protectedProcedure.query(async ({ ctx }) => {
    assertPlanner(canPlan(ctx.user as Actor));
    const db = await requireDb();
    return db.select({ id: agents.id, name: agents.name, type: agents.type, jobTitle: agents.jobTitle, phone: agents.phone, hasLogin: isNotNull(agents.userId) }).from(agents).where(and(companyScope(agents.companyId, ctx.user.companyId), eq(agents.active, true))).orderBy(agents.name);
  }),

  list: protectedProcedure.input(z.object({ from: day.optional(), to: day.optional() }).optional()).query(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    const db = await requireDb();
    const filters = [companyScope(deliveryRuns.companyId, ctx.user.companyId)];
    if (input?.from) filters.push(gte(deliveryRuns.runDate, input.from));
    if (input?.to) filters.push(lte(deliveryRuns.runDate, input.to));
    if (!canPlan(actor)) {
      const agentId = await ownAgentId(db, actor);
      if (!agentId) return { runs: [], canPlan: false };
      filters.push(eq(deliveryRuns.driverAgentId, agentId));
    }
    const runs = await db.select({ run: deliveryRuns, warehouseName: warehouses.name }).from(deliveryRuns).leftJoin(warehouses, eq(warehouses.id, deliveryRuns.warehouseId)).where(and(...filters)).orderBy(desc(deliveryRuns.runDate), desc(deliveryRuns.id)).limit(300);
    const stops = await stopDetails(db, runs.map((row: any) => row.run.id));
    return {
      canPlan: canPlan(actor),
      runs: runs.map(({ run, warehouseName }: any) => {
        const own = stops.filter((stop: any) => stop.runId === run.id);
        return { ...run, warehouseName, stopCount: own.length, delivered: own.filter((stop: any) => stop.status === "delivered").length, failed: own.filter((stop: any) => stop.status === "failed").length, totalCents: own.reduce((sum: number, stop: any) => sum + stop.totalCents - (stop.returnedCents ?? 0), 0) };
      }),
    };
  }),

  get: protectedProcedure.input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    const db = await requireDb();
    const { run, planner, driver } = await loadRun(db, actor, input.id);
    const warehouse = (await db.select({ id: warehouses.id, name: warehouses.name }).from(warehouses).where(eq(warehouses.id, run.warehouseId)).limit(1))[0];
    const driverAgent = run.driverAgentId ? (await db.select({ phone: agents.phone }).from(agents).where(eq(agents.id, run.driverAgentId)).limit(1))[0] : null;
    const stops = await stopDetails(db, [run.id]);
    const payments = await collected(db, run.id);
    const creditRows = stops.length ? await db.select({ saleId: salePayments.saleId, cents: sql<number>`coalesce(sum(${salePayments.amountCents}), 0)` }).from(salePayments).where(and(inArray(salePayments.saleId, stops.map((stop: any) => stop.saleId)), eq(salePayments.method, "credit"))).groupBy(salePayments.saleId) : [];
    // Chargement : ce qui part dans le véhicule (arrêts non abandonnés), produit par produit.
    const items = stops.length ? await db.select({ saleId: saleItems.saleId, productId: saleItems.productId, productName: saleItems.productName, productReference: saleItems.productReference, quantity: saleItems.quantity, returnedQuantity: saleItems.returnedQuantity, packagingName: saleItems.packagingName, unitsPerPackage: saleItems.unitsPerPackage }).from(saleItems).where(inArray(saleItems.saleId, stops.map((stop: any) => stop.saleId))) : [];
    const loading = new Map<number, { productId: number; name: string; reference: string; quantity: number; stops: number }>();
    for (const item of items) {
      const stop = stops.find((row: any) => row.saleId === item.saleId)!;
      if (stop.status === "failed") continue;
      const quantity = roundQty(Number(item.quantity) - Number(item.returnedQuantity ?? 0));
      if (quantity <= 0) continue;
      const current = loading.get(item.productId) ?? { productId: item.productId, name: item.productName, reference: item.productReference, quantity: 0, stops: 0 };
      current.quantity = roundQty(current.quantity + quantity); current.stops += 1;
      loading.set(item.productId, current);
    }
    const byMethod: Record<string, number> = {};
    for (const row of payments) byMethod[row.method] = (byMethod[row.method] ?? 0) + row.cents;
    return {
      run, warehouse, driverPhone: driverAgent?.phone ?? null, canPlan: planner, isDriver: driver,
      stops: stops.map((stop: any) => {
        const credit = Math.max(0, Number(creditRows.find((row: any) => row.saleId === stop.saleId)?.cents ?? 0));
        return { ...stop, balanceCents: Math.max(0, stop.totalCents - (stop.returnedCents ?? 0) - stop.amountPaidCents), creditCents: credit, collectedCents: payments.filter((row: any) => row.saleId === stop.saleId).reduce((sum: number, row: any) => sum + row.cents, 0) };
      }),
      loading: Array.from(loading.values()).sort((a, b) => a.name.localeCompare(b.name)),
      collected: byMethod,
      expectedCashCents: byMethod.cash ?? 0,
    };
  }),

  /** Factures à livrer depuis un entrepôt (pas encore sur une tournée active, pas déjà livrées). */
  candidates: protectedProcedure.input(z.object({ warehouseId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    assertPlanner(canPlan(ctx.user as Actor));
    const db = await requireDb();
    const since = new Date(Date.now() - 90 * 86_400_000);
    const rows = await db.select({ id: sales.id, invoiceNumber: sales.invoiceNumber, deliveryNoteNumber: sales.deliveryNoteNumber, status: sales.status, totalCents: sales.totalCents, amountPaidCents: sales.amountPaidCents, returnedCents: sales.returnedCents, createdAt: sales.createdAt, deliveryAddress: sales.deliveryAddress, customerOrderId: sales.customerOrderId, customerName: customers.name, customerAddress: customers.address })
      .from(sales).innerJoin(customers, eq(customers.id, sales.customerId))
      .where(and(companyScope(sales.companyId, ctx.user.companyId), eq(sales.channel, "invoice"), eq(sales.warehouseId, input.warehouseId), ne(sales.status, "void"), gte(sales.createdAt, since))).orderBy(desc(sales.createdAt)).limit(400);
    const taken = rows.length ? await db.select({ saleId: deliveryRunStops.saleId, runStatus: deliveryRuns.status, stopStatus: deliveryRunStops.status }).from(deliveryRunStops).innerJoin(deliveryRuns, eq(deliveryRuns.id, deliveryRunStops.runId)).where(and(inArray(deliveryRunStops.saleId, rows.map((row: any) => row.id)), ne(deliveryRuns.status, "cancelled"))) : [];
    const blocked = new Set(taken.filter((row: any) => row.runStatus === "planned" || row.runStatus === "in_progress" || row.stopStatus === "delivered").map((row: any) => row.saleId));
    // Avec des livraisons de commandes, on propose d'abord leurs factures ; une facture à livrer porte une adresse ou un bon de livraison.
    return rows.filter((row: any) => !blocked.has(row.id)).map((row: any) => ({ ...row, balanceCents: Math.max(0, row.totalCents - (row.returnedCents ?? 0) - row.amountPaidCents), suggested: Boolean(row.deliveryNoteNumber || row.deliveryAddress) }));
  }),

  create: protectedProcedure.input(runFields.extend({ operationId: z.string().trim().min(8).max(80), warehouseId: z.number().int().positive(), saleIds: z.array(z.number().int().positive()).max(200) })).mutation(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    assertPlanner(canPlan(actor));
    const db = await requireDb();
    if (!(await runsEnabled(db, ctx.user.companyId))) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Les tournées de livraison ne sont pas activées (Paramètres → Types de produits)." });
    const replay = (await db.select({ id: deliveryRuns.id, runNumber: deliveryRuns.runNumber }).from(deliveryRuns).where(and(companyScope(deliveryRuns.companyId, ctx.user.companyId), eq(deliveryRuns.operationId, input.operationId))).limit(1))[0];
    if (replay) return { ...replay, replayed: true };
    return db.transaction(async (tx: Tx) => {
      await assertSellerWarehouseAccess(tx, actor as never, input.warehouseId, { requireActive: true, permission: "sell" });
      const driver = await driverFor(tx, actor, input);
      const saleIds = Array.from(new Set(input.saleIds));
      await assertStopsAvailable(tx, actor, input.warehouseId, saleIds);
      const [inserted] = await tx.insert(deliveryRuns).values({ companyId: ctx.user.companyId!, runNumber: `tmp-${input.operationId.slice(-30)}`, warehouseId: input.warehouseId, runDate: input.runDate, ...driver, vehicle: input.vehicle || null, note: input.note || null, operationId: input.operationId, createdByUserId: ctx.user.id });
      const id = Number((inserted as { insertId: number }).insertId);
      const number = runNumber(new Date(`${input.runDate}T12:00:00Z`), id);
      await tx.update(deliveryRuns).set({ runNumber: number }).where(eq(deliveryRuns.id, id));
      if (saleIds.length) await tx.insert(deliveryRunStops).values(saleIds.map((saleId, position) => ({ runId: id, saleId, position })));
      await audit(tx, actor, "Création", id, `${number} · ${driver.driverName} · ${saleIds.length} arrêt(s)`);
      return { id, runNumber: number, replayed: false };
    });
  }),

  update: protectedProcedure.input(runFields.extend({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    const db = await requireDb();
    return db.transaction(async (tx: Tx) => {
      const { run, planner } = await loadRun(tx, actor, input.id, true);
      assertPlanner(planner);
      if (run.status === "returned" || run.status === "cancelled") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette tournée est terminée." });
      const driver = await driverFor(tx, actor, input);
      await tx.update(deliveryRuns).set({ runDate: input.runDate, ...driver, vehicle: input.vehicle || null, note: input.note || null }).where(eq(deliveryRuns.id, run.id));
      return { success: true };
    });
  }),

  addStops: protectedProcedure.input(z.object({ id: z.number().int().positive(), saleIds: z.array(z.number().int().positive()).min(1).max(200) })).mutation(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    const db = await requireDb();
    return db.transaction(async (tx: Tx) => {
      const { run, planner } = await loadRun(tx, actor, input.id, true);
      assertPlanner(planner);
      if (run.status !== "planned" && run.status !== "in_progress") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette tournée est terminée." });
      const existing = await tx.select({ saleId: deliveryRunStops.saleId, position: deliveryRunStops.position }).from(deliveryRunStops).where(eq(deliveryRunStops.runId, run.id));
      const saleIds = Array.from(new Set(input.saleIds)).filter(id => !existing.some((row: any) => row.saleId === id));
      await assertStopsAvailable(tx, actor, run.warehouseId, saleIds, run.id);
      const start = existing.reduce((max: number, row: any) => Math.max(max, row.position + 1), 0);
      if (saleIds.length) await tx.insert(deliveryRunStops).values(saleIds.map((saleId, index) => ({ runId: run.id, saleId, position: start + index })));
      return { added: saleIds.length };
    });
  }),

  removeStop: protectedProcedure.input(z.object({ stopId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    const db = await requireDb();
    return db.transaction(async (tx: Tx) => {
      const stop = (await tx.select().from(deliveryRunStops).where(eq(deliveryRunStops.id, input.stopId)).limit(1))[0];
      if (!stop) throw new TRPCError({ code: "NOT_FOUND", message: "Arrêt introuvable." });
      const { run, planner } = await loadRun(tx, actor, stop.runId, true);
      assertPlanner(planner);
      if (run.status !== "planned" && run.status !== "in_progress") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette tournée est terminée." });
      if (stop.status !== "pending" || (await collected(tx, run.id)).some(row => row.saleId === stop.saleId)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cet arrêt a déjà été traité : il reste sur la tournée." });
      await tx.delete(deliveryRunStops).where(eq(deliveryRunStops.id, stop.id));
      return { success: true };
    });
  }),

  /** Ordre de passage : monter ou descendre un arrêt. */
  moveStop: protectedProcedure.input(z.object({ stopId: z.number().int().positive(), direction: z.enum(["up", "down"]) })).mutation(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    const db = await requireDb();
    return db.transaction(async (tx: Tx) => {
      const stop = (await tx.select().from(deliveryRunStops).where(eq(deliveryRunStops.id, input.stopId)).limit(1))[0];
      if (!stop) throw new TRPCError({ code: "NOT_FOUND", message: "Arrêt introuvable." });
      const { run, planner, driver } = await loadRun(tx, actor, stop.runId, true);
      if (!planner && !driver) assertPlanner(false);
      if (run.status === "returned" || run.status === "cancelled") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette tournée est terminée." });
      const stops = await tx.select({ id: deliveryRunStops.id }).from(deliveryRunStops).where(eq(deliveryRunStops.runId, run.id)).orderBy(deliveryRunStops.position, deliveryRunStops.id);
      const index = stops.findIndex((row: any) => row.id === stop.id);
      const target = input.direction === "up" ? index - 1 : index + 1;
      if (target < 0 || target >= stops.length) return { success: true };
      const order = stops.map((row: any) => row.id);
      [order[index], order[target]] = [order[target], order[index]];
      for (const [position, id] of order.entries()) await tx.update(deliveryRunStops).set({ position }).where(eq(deliveryRunStops.id, id));
      return { success: true };
    });
  }),

  start: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    const db = await requireDb();
    return db.transaction(async (tx: Tx) => {
      const { run, planner, driver } = await loadRun(tx, actor, input.id, true);
      if (!planner && !driver) assertPlanner(false);
      if (run.status !== "planned") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette tournée est déjà partie." });
      const count = (await tx.select({ id: deliveryRunStops.id }).from(deliveryRunStops).where(eq(deliveryRunStops.runId, run.id))).length;
      if (!count) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Ajoutez au moins une facture à livrer." });
      await tx.update(deliveryRuns).set({ status: "in_progress", departedAt: new Date() }).where(eq(deliveryRuns.id, run.id));
      await audit(tx, actor, "Départ", run.id, `${run.runNumber} partie avec ${count} arrêt(s)`);
      return { success: true };
    });
  }),

  /** Résultat d'un arrêt : livré (la facture doit être encaissée, le stock est alors sorti), non livré ou en attente. */
  markStop: protectedProcedure.input(z.object({ stopId: z.number().int().positive(), outcome: z.enum(["delivered", "failed", "pending"]), receiverName: z.string().trim().max(160).nullable().optional(), failureReason: z.string().trim().max(300).nullable().optional(), note: z.string().trim().max(300).nullable().optional() })).mutation(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    const db = await requireDb();
    return db.transaction(async (tx: Tx) => {
      const stop = (await tx.select().from(deliveryRunStops).where(eq(deliveryRunStops.id, input.stopId)).limit(1).for("update"))[0];
      if (!stop) throw new TRPCError({ code: "NOT_FOUND", message: "Arrêt introuvable." });
      const { run } = await loadRun(tx, actor, stop.runId);
      if (run.status !== "in_progress") throw new TRPCError({ code: "PRECONDITION_FAILED", message: run.status === "planned" ? "Marquez d’abord le départ de la tournée." : "Cette tournée est terminée." });
      const sale = (await tx.select({ status: sales.status, invoiceNumber: sales.invoiceNumber }).from(sales).where(eq(sales.id, stop.saleId)).limit(1))[0];
      if (input.outcome === "delivered" && sale?.status === "draft") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${sale.invoiceNumber} n’est pas encore encaissée : encaissez-la (comptant, partiel ou à crédit) pour la livrer.` });
      if (input.outcome === "delivered" && sale?.status === "void") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${sale.invoiceNumber} est annulée.` });
      if (input.outcome === "failed" && (await collected(tx, run.id)).some(row => row.saleId === stop.saleId && row.cents !== 0)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "De l’argent a été encaissé sur cet arrêt pendant la tournée : il ne peut pas être marqué « non livré »." });
      if (input.outcome === "failed" && !input.failureReason?.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: "Indiquez pourquoi la livraison n’a pas pu se faire." });
      await tx.update(deliveryRunStops).set({ status: input.outcome, receiverName: input.outcome === "delivered" ? input.receiverName || null : null, failureReason: input.outcome === "failed" ? input.failureReason!.trim() : null, note: input.note || null, completedAt: input.outcome === "pending" ? null : new Date(), completedByUserId: input.outcome === "pending" ? null : ctx.user.id }).where(eq(deliveryRunStops.id, stop.id));
      if (input.outcome !== "pending") await audit(tx, actor, input.outcome === "delivered" ? "Livraison" : "Échec de livraison", run.id, `${run.runNumber} · ${sale?.invoiceNumber}${input.outcome === "delivered" ? (input.receiverName ? ` reçue par ${input.receiverName}` : "") : ` : ${input.failureReason}`}`);
      return { success: true };
    });
  }),

  /** Retour : tous les arrêts traités, espèces remises comparées aux espèces encaissées. */
  finish: protectedProcedure.input(z.object({ id: z.number().int().positive(), handedCashCents: z.number().int().min(0).max(2_000_000_000), note: z.string().trim().max(500).nullable().optional() })).mutation(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    const db = await requireDb();
    return db.transaction(async (tx: Tx) => {
      const { run, planner } = await loadRun(tx, actor, input.id, true);
      assertPlanner(planner);
      if (run.status !== "in_progress") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Seule une tournée en cours peut être clôturée." });
      const pending = (await tx.select({ id: deliveryRunStops.id }).from(deliveryRunStops).where(and(eq(deliveryRunStops.runId, run.id), eq(deliveryRunStops.status, "pending")))).length;
      if (pending) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${pending} arrêt(s) sans résultat : marquez-les « livré » ou « non livré ».` });
      const expected = (await collected(tx, run.id)).filter(row => row.method === "cash").reduce((sum, row) => sum + row.cents, 0);
      const difference = input.handedCashCents - expected;
      if (difference !== 0 && !input.note?.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: `Écart de ${moneyLabel(Math.abs(difference))} ${difference < 0 ? "manquant" : "en trop"} : expliquez-le avant de clôturer.` });
      await tx.update(deliveryRuns).set({ status: "returned", returnedAt: new Date(), expectedCashCents: expected, handedCashCents: input.handedCashCents, cashDifferenceCents: difference, returnNote: input.note || null, returnedByUserId: ctx.user.id }).where(eq(deliveryRuns.id, run.id));
      await audit(tx, actor, "Retour de tournée", run.id, `${run.runNumber} : espèces attendues ${moneyLabel(expected)}, remises ${moneyLabel(input.handedCashCents)}${difference ? `, écart ${difference > 0 ? "+" : "−"}${moneyLabel(Math.abs(difference))}` : ""}`);
      return { expectedCashCents: expected, cashDifferenceCents: difference };
    });
  }),

  cancel: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const actor = ctx.user as Actor;
    const db = await requireDb();
    return db.transaction(async (tx: Tx) => {
      const { run, planner } = await loadRun(tx, actor, input.id, true);
      assertPlanner(planner);
      if (run.status !== "planned" && run.status !== "in_progress") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette tournée est terminée." });
      const done = (await tx.select({ id: deliveryRunStops.id }).from(deliveryRunStops).where(and(eq(deliveryRunStops.runId, run.id), eq(deliveryRunStops.status, "delivered")))).length;
      if (done || (await collected(tx, run.id)).some(row => row.cents !== 0)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Des livraisons ou encaissements ont eu lieu : clôturez la tournée au retour au lieu de l’annuler." });
      await tx.update(deliveryRuns).set({ status: "cancelled" }).where(eq(deliveryRuns.id, run.id));
      await audit(tx, actor, "Annulation", run.id, `${run.runNumber} annulée`);
      return { success: true };
    });
  }),
});
