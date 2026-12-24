import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, isNull, like, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, customers, productSerialEvents, productSerials, products, saleItems, sales, stockTransfers, users, warehouses } from "../../drizzle/schema";
import { MAX_SERIAL_LENGTH, parseSerialsJson, serialKey, warrantyStatus } from "@shared/serials";
import { todayIso } from "@shared/expiry";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { assignedWarehouseIds, assertSellerWarehouseAccess } from "../sellerWarehouseAccess";
import { serialCountInStock } from "../serials";
import { warehouseStockQuantity } from "../warehouseStock";
import { permissionProcedure, router } from "../_core/trpc";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

const statusInput = z.enum(["in_stock", "in_transit", "sold", "removed"]);
const escapeLike = (value: string) => value.replace(/[\\%_]/g, match => `\\${match}`);

/** Unités visibles : celles des entrepôts de l'utilisateur, et les unités vendues ou retirées de ces entrepôts. */
async function warehouseFilter(db: any, user: any): Promise<SQL | undefined | null> {
  const ids = await assignedWarehouseIds(db, user);
  if (ids === null) return undefined;
  if (!ids.length) return null;
  return or(inArray(productSerials.warehouseId, ids), isNull(productSerials.warehouseId));
}

/** Lignes enrichies (produit, entrepôt, client, facture) pour la liste et la fiche. */
async function describe(db: any, companyId: number | null, rows: Array<typeof productSerials.$inferSelect>) {
  if (!rows.length) return [];
  const productIds = Array.from(new Set(rows.map(row => row.productId)));
  const saleIds = Array.from(new Set(rows.map(row => row.saleId).filter((id): id is number => id != null)));
  const customerIds = Array.from(new Set(rows.map(row => row.customerId).filter((id): id is number => id != null)));
  const [productRows, warehouseRows, saleRows, customerRows] = await Promise.all([
    db.select({ id: products.id, name: products.name, reference: products.reference, warrantyMonths: products.warrantyMonths }).from(products).where(and(companyScope(products.companyId, companyId), inArray(products.id, productIds))),
    db.select({ id: warehouses.id, name: warehouses.name }).from(warehouses).where(companyScope(warehouses.companyId, companyId)),
    saleIds.length ? db.select({ id: sales.id, invoiceNumber: sales.invoiceNumber, channel: sales.channel, createdAt: sales.createdAt }).from(sales).where(and(companyScope(sales.companyId, companyId), inArray(sales.id, saleIds))) : [],
    customerIds.length ? db.select({ id: customers.id, name: customers.name, phone: customers.phone }).from(customers).where(and(companyScope(customers.companyId, companyId), inArray(customers.id, customerIds))) : [],
  ]);
  const today = todayIso();
  return rows.map(row => {
    const product = productRows.find((item: { id: number }) => item.id === row.productId);
    const sale = saleRows.find((item: { id: number }) => item.id === row.saleId);
    return {
      id: row.id, serialNumber: row.serialNumber, status: row.status, productId: row.productId,
      productName: product?.name ?? "Produit supprimé", productReference: product?.reference ?? "",
      warehouseId: row.warehouseId, warehouseName: warehouseRows.find((item: { id: number }) => item.id === row.warehouseId)?.name ?? null,
      receivedAt: row.receivedAt, soldAt: row.soldAt, warrantyEndsAt: row.warrantyEndsAt, warranty: warrantyStatus(row.warrantyEndsAt, today),
      saleId: row.saleId, invoiceNumber: sale?.invoiceNumber ?? null, saleChannel: sale?.channel ?? null,
      customer: customerRows.find((item: { id: number }) => item.id === row.customerId) ?? null,
      transferId: row.transferId, note: row.note,
    };
  });
}

export const serialsRouter = router({
  /** Chiffres du haut de page. */
  summary: permissionProcedure("stock.view").query(async ({ ctx }) => {
    const db = await requireDb();
    const filter = await warehouseFilter(db, ctx.user);
    if (filter === null) return { inStock: 0, inTransit: 0, sold: 0, removed: 0, underWarranty: 0, products: 0 };
    const rows = await db.select({ status: productSerials.status, count: sql<number>`count(*)` }).from(productSerials).where(and(companyScope(productSerials.companyId, ctx.user.companyId), filter)).groupBy(productSerials.status);
    const [warranty] = await db.select({ count: sql<number>`count(*)` }).from(productSerials).where(and(companyScope(productSerials.companyId, ctx.user.companyId), filter, eq(productSerials.status, "sold"), sql`${productSerials.warrantyEndsAt} >= ${todayIso()}`));
    const [tracked] = await db.select({ count: sql<number>`count(*)` }).from(products).where(and(companyScope(products.companyId, ctx.user.companyId), eq(products.productType, "serial")));
    const count = (status: string) => Number(rows.find((row: { status: string }) => row.status === status)?.count ?? 0);
    return { inStock: count("in_stock"), inTransit: count("in_transit"), sold: count("sold"), removed: count("removed"), underWarranty: Number(warranty?.count ?? 0), products: Number(tracked?.count ?? 0) };
  }),

  /** Liste filtrable (statut, produit, entrepôt, recherche sur le numéro). */
  list: permissionProcedure("stock.view").input(z.object({ status: statusInput.optional(), productId: z.number().int().positive().optional(), warehouseId: z.number().int().positive().optional(), search: z.string().trim().max(MAX_SERIAL_LENGTH).optional(), limit: z.number().int().min(1).max(500).default(200) })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const filter = await warehouseFilter(db, ctx.user);
    if (filter === null) return [];
    if (input.warehouseId) await assertSellerWarehouseAccess(db, ctx.user, input.warehouseId, { permission: "view_stock" });
    const rows = await db.select().from(productSerials).where(and(
      companyScope(productSerials.companyId, ctx.user.companyId), filter,
      ...(input.status ? [eq(productSerials.status, input.status)] : []),
      ...(input.productId ? [eq(productSerials.productId, input.productId)] : []),
      ...(input.warehouseId ? [eq(productSerials.warehouseId, input.warehouseId)] : []),
      ...(input.search ? [like(productSerials.serialNumber, `%${escapeLike(input.search)}%`)] : []),
    )).orderBy(desc(productSerials.updatedAt), desc(productSerials.id)).limit(input.limit);
    return describe(db, ctx.user.companyId, rows);
  }),

  /** Fiche d'un numéro (client qui revient avec son appareil) : où il est, à qui il a été vendu, garantie, historique. */
  lookup: permissionProcedure("stock.view").input(z.object({ serialNumber: z.string().trim().min(1).max(MAX_SERIAL_LENGTH) })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const filter = await warehouseFilter(db, ctx.user);
    if (filter === null) return [];
    const rows = await db.select().from(productSerials).where(and(companyScope(productSerials.companyId, ctx.user.companyId), filter, eq(productSerials.serialNumber, input.serialNumber))).limit(20);
    const described = await describe(db, ctx.user.companyId, rows);
    if (!described.length) return [];
    const events = await db.select().from(productSerialEvents).where(and(companyScope(productSerialEvents.companyId, ctx.user.companyId), inArray(productSerialEvents.serialId, rows.map((row: { id: number }) => row.id)))).orderBy(desc(productSerialEvents.createdAt), desc(productSerialEvents.id));
    const userIds = Array.from(new Set(events.map((event: { userId: number | null }) => event.userId).filter((id: number | null): id is number => id != null)));
    const saleIds = Array.from(new Set(events.map((event: { saleId: number | null }) => event.saleId).filter((id: number | null): id is number => id != null)));
    const transferIds = Array.from(new Set(events.map((event: { transferId: number | null }) => event.transferId).filter((id: number | null): id is number => id != null)));
    const [userRows, saleRows, transferRows, warehouseRows] = await Promise.all([
      userIds.length ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds)) : [],
      saleIds.length ? db.select({ id: sales.id, invoiceNumber: sales.invoiceNumber }).from(sales).where(and(companyScope(sales.companyId, ctx.user.companyId), inArray(sales.id, saleIds))) : [],
      transferIds.length ? db.select({ id: stockTransfers.id, transferNumber: stockTransfers.transferNumber }).from(stockTransfers).where(and(companyScope(stockTransfers.companyId, ctx.user.companyId), inArray(stockTransfers.id, transferIds))) : [],
      db.select({ id: warehouses.id, name: warehouses.name }).from(warehouses).where(companyScope(warehouses.companyId, ctx.user.companyId)),
    ]);
    return described.map(serial => ({
      ...serial,
      events: events.filter((event: { serialId: number }) => event.serialId === serial.id).map((event: any) => ({
        id: event.id, type: event.type, createdAt: event.createdAt, detail: event.detail,
        warehouseName: warehouseRows.find((row: { id: number }) => row.id === event.warehouseId)?.name ?? null,
        saleId: event.saleId, invoiceNumber: saleRows.find((row: { id: number }) => row.id === event.saleId)?.invoiceNumber ?? null,
        transferNumber: transferRows.find((row: { id: number }) => row.id === event.transferId)?.transferNumber ?? null,
        userName: userRows.find((row: { id: number }) => row.id === event.userId)?.name ?? null,
      })),
    }));
  }),

  /** Unités en stock d'un produit dans un entrepôt (choix au panier, sortie, transfert). */
  available: permissionProcedure("catalog.view").input(z.object({ productId: z.number().int().positive(), warehouseId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    await assertSellerWarehouseAccess(db, ctx.user, input.warehouseId, { permission: "view_stock" });
    const rows = await db.select({ id: productSerials.id, serialNumber: productSerials.serialNumber, receivedAt: productSerials.receivedAt }).from(productSerials).where(and(companyScope(productSerials.companyId, ctx.user.companyId), eq(productSerials.productId, input.productId), eq(productSerials.warehouseId, input.warehouseId), eq(productSerials.status, "in_stock"))).orderBy(productSerials.receivedAt, productSerials.id).limit(2000);
    const quantity = await warehouseStockQuantity(db, ctx.user.companyId, input.warehouseId, input.productId);
    return { serials: rows, untracked: Math.max(0, quantity - rows.length) };
  }),

  /** Scan d'un numéro en caisse : l'unité en stock dans l'entrepôt et son produit. */
  scan: permissionProcedure("catalog.view").input(z.object({ code: z.string().trim().min(1).max(MAX_SERIAL_LENGTH), warehouseId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    await assertSellerWarehouseAccess(db, ctx.user, input.warehouseId, { permission: "view_stock" });
    const row = (await db.select({ productId: productSerials.productId, serialNumber: productSerials.serialNumber, status: productSerials.status, warehouseId: productSerials.warehouseId }).from(productSerials).where(and(companyScope(productSerials.companyId, ctx.user.companyId), eq(productSerials.serialNumber, input.code))).orderBy(sql`${productSerials.status} = 'in_stock' desc`).limit(1))[0];
    if (!row) return null;
    return { ...row, available: row.status === "in_stock" && row.warehouseId === input.warehouseId };
  }),

  /** Corrige une faute de frappe sur une unité en stock (le numéro vendu reste celui de la facture). */
  rename: permissionProcedure("stock.adjust").input(z.object({ id: z.number().int().positive(), serialNumber: z.string().trim().min(1).max(MAX_SERIAL_LENGTH) })).mutation(async ({ ctx, input }) => {
    if (ctx.user.role === "seller") throw new TRPCError({ code: "FORBIDDEN", message: "Un vendeur ne peut pas corriger un numéro de série." });
    const db = await requireDb();
    return db.transaction(async tx => {
      const row = (await tx.select().from(productSerials).where(and(eq(productSerials.id, input.id), companyScope(productSerials.companyId, ctx.user.companyId))).limit(1).for("update"))[0];
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Numéro de série introuvable." });
      if (row.status !== "in_stock") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Seule une unité en stock peut être corrigée. Pour une unité vendue, utilisez « Échanger l’unité vendue »." });
      if (row.warehouseId) await assertSellerWarehouseAccess(tx, ctx.user, row.warehouseId, { permission: "manage_stock" });
      if (serialKey(row.serialNumber) === serialKey(input.serialNumber) && row.serialNumber === input.serialNumber) return { success: true };
      const clash = (await tx.select({ id: productSerials.id }).from(productSerials).where(and(companyScope(productSerials.companyId, ctx.user.companyId), eq(productSerials.productId, row.productId), eq(productSerials.serialNumber, input.serialNumber))).limit(1))[0];
      if (clash && clash.id !== row.id) throw new TRPCError({ code: "CONFLICT", message: `Le numéro ${input.serialNumber} existe déjà pour ce produit.` });
      await tx.update(productSerials).set({ serialNumber: input.serialNumber }).where(eq(productSerials.id, row.id));
      await tx.insert(productSerialEvents).values({ companyId: ctx.user.companyId!, serialId: row.id, type: "corrected", warehouseId: row.warehouseId, detail: `Numéro corrigé : ${row.serialNumber} → ${input.serialNumber}`, userId: ctx.user.id });
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Modification", entityType: "Numéro de série", entityId: String(row.id), detail: `Numéro corrigé : ${row.serialNumber} → ${input.serialNumber}` });
      return { success: true };
    });
  }),

  /**
   * L'unité remise au client n'est pas celle enregistrée sur la vente : on échange les deux
   * (la vendue revient en stock, celle remise passe vendue, la facture est corrigée).
   */
  swapSold: permissionProcedure("stock.adjust").input(z.object({ id: z.number().int().positive(), replacement: z.string().trim().min(1).max(MAX_SERIAL_LENGTH) })).mutation(async ({ ctx, input }) => {
    if (ctx.user.role === "seller") throw new TRPCError({ code: "FORBIDDEN", message: "Un vendeur ne peut pas modifier un numéro vendu." });
    const db = await requireDb();
    return db.transaction(async tx => {
      const sold = (await tx.select().from(productSerials).where(and(eq(productSerials.id, input.id), companyScope(productSerials.companyId, ctx.user.companyId))).limit(1).for("update"))[0];
      if (!sold || sold.status !== "sold" || !sold.saleId || !sold.warehouseId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette unité n’est pas enregistrée sur une vente." });
      await assertSellerWarehouseAccess(tx, ctx.user, sold.warehouseId, { permission: "manage_stock" });
      const other = (await tx.select().from(productSerials).where(and(companyScope(productSerials.companyId, ctx.user.companyId), eq(productSerials.productId, sold.productId), eq(productSerials.serialNumber, input.replacement))).limit(1).for("update"))[0];
      if (!other || other.status !== "in_stock" || other.warehouseId !== sold.warehouseId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Le numéro ${input.replacement} n’est pas en stock dans l’entrepôt de la vente.` });
      const saleLink = { status: "sold" as const, saleId: sold.saleId, saleItemId: sold.saleItemId, customerId: sold.customerId, soldAt: sold.soldAt, warrantyEndsAt: sold.warrantyEndsAt, warehouseId: sold.warehouseId };
      await tx.update(productSerials).set(saleLink).where(eq(productSerials.id, other.id));
      await tx.update(productSerials).set({ status: "in_stock", saleId: null, saleItemId: null, customerId: null, soldAt: null, warrantyEndsAt: null }).where(eq(productSerials.id, sold.id));
      const sale = (await tx.select({ invoiceNumber: sales.invoiceNumber }).from(sales).where(eq(sales.id, sold.saleId)).limit(1))[0];
      if (sold.saleItemId) {
        const item = (await tx.select({ serialsJson: saleItems.serialsJson }).from(saleItems).where(and(eq(saleItems.id, sold.saleItemId), eq(saleItems.saleId, sold.saleId))).limit(1))[0];
        const serials = Array.from(new Set(parseSerialsJson(item?.serialsJson).map(serial => serialKey(serial) === serialKey(sold.serialNumber) ? other.serialNumber : serial)));
        await tx.update(saleItems).set({ serialsJson: JSON.stringify(serials) }).where(and(eq(saleItems.id, sold.saleItemId), eq(saleItems.saleId, sold.saleId)));
      }
      const detail = `Échange sur ${sale?.invoiceNumber ?? "la vente"} : ${sold.serialNumber} remplacé par ${other.serialNumber}`;
      await tx.insert(productSerialEvents).values([
        { companyId: ctx.user.companyId!, serialId: sold.id, type: "corrected", warehouseId: sold.warehouseId, saleId: sold.saleId, detail: `${detail} (remis en stock)`, userId: ctx.user.id },
        { companyId: ctx.user.companyId!, serialId: other.id, type: "sold", warehouseId: sold.warehouseId, saleId: sold.saleId, detail, userId: ctx.user.id },
      ]);
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Modification", entityType: "Numéro de série", entityId: String(other.id), detail });
      return { success: true };
    });
  }),

  /** Contrôle de cohérence d'un produit dans un entrepôt : unités numérotées et unités sans numéro. */
  coverage: permissionProcedure("stock.view").input(z.object({ productId: z.number().int().positive(), warehouseId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    await assertSellerWarehouseAccess(db, ctx.user, input.warehouseId, { permission: "view_stock" });
    const [quantity, tracked] = await Promise.all([warehouseStockQuantity(db, ctx.user.companyId, input.warehouseId, input.productId), serialCountInStock(db, ctx.user.companyId, input.warehouseId, input.productId)]);
    return { quantity, tracked, untracked: Math.max(0, quantity - tracked) };
  }),
});
