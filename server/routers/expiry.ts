import { TRPCError } from "@trpc/server";
import { and, desc, eq, gt, gte, inArray, isNotNull, like, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { quantitySchema } from "@shared/quantity";
import { auditLogs, customers, productCategories, products, saleItems, sales, saleSettings, stockLotWriteOffs, stockLots, stockMovements, stockTransferItems, stockTransfers, warehouses, warehouseStocks } from "../../drizzle/schema";
import { addDaysIso, effectiveAlertDays, expiryStatus, daysUntil, todayIso } from "@shared/expiry";
import { parseEnabledProductTypes, parseSoldLots } from "@shared/productTypes";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { assignedWarehouseIds, assertSellerWarehouseAccess } from "../sellerWarehouseAccess";
import { syncWarehouseStockAlert, warehouseStockQuantity } from "../warehouseStock";
import { permissionProcedure, router } from "../_core/trpc";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

const WRITE_OFF_REASONS = { expired: "périmé", damaged: "abîmé", other: "autre motif" } as const;

/** Entrepôts visibles : un seul si demandé, sinon ceux du compte (null = tous). */
async function warehouseFilter(db: any, user: any, warehouseId?: number): Promise<number[] | null> {
  if (warehouseId) { await assertSellerWarehouseAccess(db, user, warehouseId, { permission: "view_stock" }); return [warehouseId]; }
  return assignedWarehouseIds(db, user);
}

async function alertDaysResolver(db: any, companyId: number | null) {
  const [settings, categories] = await Promise.all([
    db.select({ expiryAlertDays: saleSettings.expiryAlertDays }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1),
    db.select({ id: productCategories.id, expiryAlertDays: productCategories.expiryAlertDays }).from(productCategories).where(companyScope(productCategories.companyId, companyId)),
  ]);
  const companyDays = settings[0]?.expiryAlertDays;
  return { companyDays: effectiveAlertDays(companyDays), forCategory: (categoryId: number | null) => effectiveAlertDays(companyDays, (categories as Array<{ id: number; expiryAlertDays: number | null }>).find(category => category.id === categoryId)?.expiryAlertDays) };
}

/** Lots en stock avec une date : périmés, à écouler (délai d'alerte) ou jusqu'à l'horizon demandé. */
async function lotsWithin(db: any, user: any, horizonDays: number, warehouseId?: number) {
  const ids = await warehouseFilter(db, user, warehouseId);
  if (ids && !ids.length) return { rows: [], alert: await alertDaysResolver(db, user.companyId) };
  const alert = await alertDaysResolver(db, user.companyId);
  const today = todayIso();
  const limit = addDaysIso(today, Math.max(horizonDays, 365));
  const rows = await db.select({ id: stockLots.id, lotNumber: stockLots.lotNumber, expiryDate: stockLots.expiryDate, quantity: stockLots.quantity, unitCostCents: stockLots.unitCostCents, receivedAt: stockLots.receivedAt, warehouseId: stockLots.warehouseId, warehouseName: warehouses.name, productId: products.id, productName: products.name, reference: products.reference, unit: products.unit, categoryId: products.categoryId, purchasePriceCents: products.purchasePriceCents })
    .from(stockLots).innerJoin(products, eq(products.id, stockLots.productId)).innerJoin(warehouses, eq(warehouses.id, stockLots.warehouseId))
    .where(and(companyScope(stockLots.companyId, user.companyId), companyScope(products.companyId, user.companyId), companyScope(warehouses.companyId, user.companyId), gt(stockLots.quantity, 0), isNotNull(stockLots.expiryDate), lte(stockLots.expiryDate, limit), eq(products.productType, "lot"), ...(ids ? [inArray(stockLots.warehouseId, ids)] : [])))
    .orderBy(stockLots.expiryDate, warehouses.name).limit(1000);
  return {
    alert,
    rows: rows.map((row: any) => {
      const alertDays = alert.forCategory(row.categoryId);
      const unitCostCents = row.unitCostCents || row.purchasePriceCents || 0;
      return { ...row, unitCostCents, valueCents: Math.round(unitCostCents * row.quantity), alertDays, daysLeft: daysUntil(row.expiryDate, today), status: expiryStatus(row.expiryDate, alertDays, today) };
    }),
  };
}

export const expiryRouter = router({
  /** Compteurs pour l'accueil et la cloche : lots périmés et lots à écouler. */
  summary: permissionProcedure("stock.view").query(async ({ ctx }) => {
    const db = await requireDb();
    const { rows, alert } = await lotsWithin(db, ctx.user, 0);
    const expired = rows.filter((row: any) => row.status === "expired");
    const soon = rows.filter((row: any) => row.status === "soon");
    const settings = (await db.select({ enabledProductTypes: saleSettings.enabledProductTypes }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
    // Menu « Péremptions » : affiché dès que le suivi par lot est activé ou qu'un lot daté est en stock.
    const enabled = parseEnabledProductTypes(settings?.enabledProductTypes).includes("lot") || rows.length > 0;
    return { enabled, alertDays: alert.companyDays, expiredLots: expired.length, expiredQuantity: expired.reduce((sum: number, row: any) => sum + row.quantity, 0), expiredValueCents: expired.reduce((sum: number, row: any) => sum + row.valueCents, 0), soonLots: soon.length, soonValueCents: soon.reduce((sum: number, row: any) => sum + row.valueCents, 0), nextExpiryDate: soon[0]?.expiryDate ?? null };
  }),

  /** Liste « À surveiller » : périmés + lots qui périment dans l'horizon choisi (30, 60, 90 j…). */
  lots: permissionProcedure("stock.view").input(z.object({ warehouseId: z.number().int().positive().optional(), horizonDays: z.number().int().min(0).max(365).default(90) })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const { rows, alert } = await lotsWithin(db, ctx.user, input.horizonDays, input.warehouseId);
    const today = todayIso();
    const limit = addDaysIso(today, input.horizonDays);
    const visible = rows.filter((row: any) => row.status === "expired" || row.status === "soon" || row.expiryDate <= limit);
    const monthStart = `${today.slice(0, 7)}-01`;
    const [lossRow] = await db.select({ valueCents: sql<number>`coalesce(sum(${stockLotWriteOffs.valueCents}), 0)` }).from(stockLotWriteOffs).where(and(companyScope(stockLotWriteOffs.companyId, ctx.user.companyId), gte(stockLotWriteOffs.createdAt, new Date(`${monthStart}T00:00:00Z`))));
    return { alertDays: alert.companyDays, lots: visible, monthLossCents: Number(lossRow?.valueCents ?? 0) };
  }),

  /** Retire des lots du stock (périmés, abîmés) : sortie tracée et perte valorisée. */
  writeOff: permissionProcedure("stock.adjust").input(z.object({
    lots: z.array(z.object({ lotId: z.number().int().positive(), quantity: quantitySchema().optional() })).min(1).max(200),
    reason: z.enum(["expired", "damaged", "other"]),
    note: z.string().trim().max(255).nullable().optional(),
  })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.reason === "other" && !input.note) throw new TRPCError({ code: "BAD_REQUEST", message: "Précisez le motif du retrait." });
    return db.transaction(async tx => {
      let quantity = 0; let valueCents = 0;
      const touched = new Set<string>();
      for (const request of input.lots) {
        const lot = (await tx.select().from(stockLots).where(and(eq(stockLots.id, request.lotId), companyScope(stockLots.companyId, ctx.user.companyId))).limit(1).for("update"))[0];
        if (!lot) throw new TRPCError({ code: "NOT_FOUND", message: "Lot introuvable." });
        await assertSellerWarehouseAccess(tx, ctx.user, lot.warehouseId, { permission: "manage_stock" });
        const product = (await tx.select().from(products).where(and(eq(products.id, lot.productId), companyScope(products.companyId, ctx.user.companyId))).limit(1).for("update"))[0];
        if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Produit introuvable." });
        const removed = Math.min(lot.quantity, request.quantity ?? lot.quantity);
        if (removed <= 0) continue;
        const unitCostCents = lot.unitCostCents || product.purchasePriceCents || 0;
        const lotUpdate = await tx.update(stockLots).set({ quantity: lot.quantity - removed }).where(and(eq(stockLots.id, lot.id), gte(stockLots.quantity, removed)));
        const stockUpdate = await tx.update(warehouseStocks).set({ quantity: sql`${warehouseStocks.quantity} - ${removed}` }).where(and(companyScope(warehouseStocks.companyId, ctx.user.companyId), eq(warehouseStocks.warehouseId, lot.warehouseId), eq(warehouseStocks.productId, lot.productId), gte(warehouseStocks.quantity, removed)));
        if (!Number((lotUpdate as any)[0]?.affectedRows ?? 0) || !Number((stockUpdate as any)[0]?.affectedRows ?? 0)) throw new TRPCError({ code: "CONFLICT", message: `Le stock de ${product.name} a changé. Actualisez avant de recommencer.` });
        await tx.update(products).set({ quantity: Math.max(0, product.quantity - removed) }).where(and(eq(products.id, product.id), companyScope(products.companyId, ctx.user.companyId)));
        const resultingQuantity = await warehouseStockQuantity(tx, ctx.user.companyId, lot.warehouseId, lot.productId);
        await tx.insert(stockMovements).values({ companyId: ctx.user.companyId, productId: product.id, warehouseId: lot.warehouseId, supplierId: null, type: "exit", quantity: -removed, previousQuantity: resultingQuantity + removed, resultingQuantity, reason: `Retrait (${WRITE_OFF_REASONS[input.reason]}) — lot ${lot.lotNumber}${input.note ? ` · ${input.note}` : ""}`.slice(0, 255), createdByUserId: ctx.user.id });
        await tx.insert(stockLotWriteOffs).values({ companyId: ctx.user.companyId!, warehouseId: lot.warehouseId, productId: product.id, lotNumber: lot.lotNumber, expiryDate: lot.expiryDate, quantity: removed, unitCostCents, valueCents: unitCostCents * removed, reason: input.reason, note: input.note ?? null, createdByUserId: ctx.user.id });
        await syncWarehouseStockAlert(tx, ctx.user.companyId, lot.warehouseId, lot.productId, resultingQuantity);
        quantity += removed; valueCents += unitCostCents * removed; touched.add(`${product.name} (lot ${lot.lotNumber})`);
      }
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Retrait de lots", entityType: "Stock", entityId: null, detail: `${quantity} unité(s) retirée(s) — ${WRITE_OFF_REASONS[input.reason]} : ${Array.from(touched).join(", ")}`.slice(0, 1000) });
      return { quantity, valueCents, lots: touched.size };
    });
  }),

  /** Historique des retraits (pertes). */
  writeOffs: permissionProcedure("stock.view").query(async ({ ctx }) => {
    const db = await requireDb();
    const ids = await assignedWarehouseIds(db, ctx.user);
    if (ids && !ids.length) return [];
    return db.select({ id: stockLotWriteOffs.id, lotNumber: stockLotWriteOffs.lotNumber, expiryDate: stockLotWriteOffs.expiryDate, quantity: stockLotWriteOffs.quantity, valueCents: stockLotWriteOffs.valueCents, reason: stockLotWriteOffs.reason, note: stockLotWriteOffs.note, createdAt: stockLotWriteOffs.createdAt, productName: products.name, unit: products.unit, warehouseName: warehouses.name })
      .from(stockLotWriteOffs).innerJoin(products, eq(products.id, stockLotWriteOffs.productId)).innerJoin(warehouses, eq(warehouses.id, stockLotWriteOffs.warehouseId))
      .where(and(companyScope(stockLotWriteOffs.companyId, ctx.user.companyId), ...(ids ? [inArray(stockLotWriteOffs.warehouseId, ids)] : [])))
      .orderBy(desc(stockLotWriteOffs.createdAt)).limit(200);
  }),

  /** Rappel de lot : qui a acheté ce lot, ce qu'il reste en stock et où il a été transféré. */
  recall: permissionProcedure("customers.view").input(z.object({ lotNumber: z.string().trim().min(1).max(80) })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const lotNumber = input.lotNumber;
    const pattern = `%"lotNumber":${JSON.stringify(lotNumber).replace(/[%_\\]/g, match => `\\${match}`)}%`;
    const [saleRows, stockRows, transferRows] = await Promise.all([
      db.select({ saleItemId: saleItems.id, lotsJson: saleItems.lotsJson, productName: saleItems.productName, returnedQuantity: saleItems.returnedQuantity, saleId: sales.id, invoiceNumber: sales.invoiceNumber, channel: sales.channel, status: sales.status, createdAt: sales.createdAt, customerName: customers.name, customerPhone: customers.phone, warehouseName: warehouses.name })
        .from(saleItems).innerJoin(sales, eq(sales.id, saleItems.saleId)).leftJoin(customers, eq(customers.id, sales.customerId)).leftJoin(warehouses, eq(warehouses.id, sales.warehouseId))
        .where(and(companyScope(sales.companyId, ctx.user.companyId), like(saleItems.lotsJson, pattern))).orderBy(desc(sales.createdAt)).limit(500),
      db.select({ id: stockLots.id, quantity: stockLots.quantity, expiryDate: stockLots.expiryDate, productName: products.name, unit: products.unit, warehouseName: warehouses.name })
        .from(stockLots).innerJoin(products, eq(products.id, stockLots.productId)).innerJoin(warehouses, eq(warehouses.id, stockLots.warehouseId))
        .where(and(companyScope(stockLots.companyId, ctx.user.companyId), eq(stockLots.lotNumber, lotNumber), gt(stockLots.quantity, 0))),
      db.select({ lotsJson: stockTransferItems.lotsJson, productName: stockTransferItems.productName, transferId: stockTransfers.id, transferNumber: stockTransfers.transferNumber, status: stockTransfers.status, createdAt: stockTransfers.createdAt })
        .from(stockTransferItems).innerJoin(stockTransfers, eq(stockTransfers.id, stockTransferItems.stockTransferId))
        .where(and(companyScope(stockTransfers.companyId, ctx.user.companyId), like(stockTransferItems.lotsJson, pattern))).orderBy(desc(stockTransfers.createdAt)).limit(200),
    ]);
    const quantityOf = (json: string | null) => parseSoldLots(json).filter(lot => lot.lotNumber === lotNumber).reduce((sum, lot) => sum + lot.quantity, 0);
    const salesFound = saleRows.map((row: any) => ({ ...row, lotsJson: undefined, quantity: quantityOf(row.lotsJson) })).filter((row: any) => row.quantity > 0);
    return {
      lotNumber,
      sales: salesFound,
      soldQuantity: salesFound.reduce((sum: number, row: any) => sum + row.quantity, 0),
      customers: new Set(salesFound.map((row: any) => row.customerName ?? `vente ${row.invoiceNumber}`)).size,
      stock: stockRows,
      transfers: transferRows.map((row: any) => ({ ...row, lotsJson: undefined, quantity: quantityOf(row.lotsJson) })).filter((row: any) => row.quantity > 0),
    };
  }),
});
