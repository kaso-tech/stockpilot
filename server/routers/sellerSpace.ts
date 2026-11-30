import { TRPCError } from "@trpc/server";
import { and, desc, eq, gte, inArray, isNotNull, ne } from "drizzle-orm";
import { z } from "zod";
import { customers, products, sales, warehouseStocks } from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { companyScope } from "../companyScope";
import { companyTimezone, dayKey } from "../companyTime";
import { getDb } from "../db";
import { assertSellerWarehouseAccess } from "../sellerWarehouseAccess";

async function dbOrThrow() { const db = await getDb(); if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." }); return db; }

/** Jour (AAAA-MM-JJ) sept jours avant le jour donné : même jour de la semaine précédente. */
export function sameDayLastWeek(day: string) {
  const date = new Date(`${day}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 7);
  return date.toISOString().slice(0, 10);
}

/** Vente comptée dans « mes ventes » : ticket ou facture encaissé (même en partie), jamais un devis ni une annulation. */
export function isCountedSale(sale: { channel: string; status: string }) {
  return sale.channel !== "quote" && (sale.status === "paid" || sale.status === "partial");
}

const RUPTURES_SHOWN = 8;

/**
 * Accueil du vendeur : SES ventes du jour (comparées au même jour de la semaine passée), ses dernières ventes,
 * ses tickets envoyés en caisse et, pour information, les ruptures du dépôt. Aucun prix d’achat ni marge.
 */
export const sellerSpaceRouter = router({
  today: protectedProcedure.input(z.object({ warehouseId: z.number().int().positive().optional() })).query(async ({ ctx, input }) => {
    if (ctx.user.role !== "seller") throw new TRPCError({ code: "FORBIDDEN", message: "Cet accueil est réservé aux vendeurs." });
    const db = await dbOrThrow();
    const companyId = ctx.user.companyId;
    const timezone = await companyTimezone(db, companyId);
    const today = dayKey(new Date(), timezone);
    const lastWeek = sameDayLastWeek(today);
    const since = new Date(Date.now() - 1000 * 60 * 60 * 24 * 9);
    const mine = and(companyScope(sales.companyId, companyId), eq(sales.sellerUserId, ctx.user.id));
    const [recentRows, latestRows] = await Promise.all([
      db.select({ id: sales.id, channel: sales.channel, status: sales.status, totalCents: sales.totalCents, createdAt: sales.createdAt, posStage: sales.posStage, returnedReason: sales.returnedReason, collectedAt: sales.collectedAt, queueNumber: sales.queueNumber }).from(sales).where(and(mine, gte(sales.createdAt, since))),
      db.select({ id: sales.id, invoiceNumber: sales.invoiceNumber, channel: sales.channel, status: sales.status, totalCents: sales.totalCents, createdAt: sales.createdAt, customerId: sales.customerId, posStage: sales.posStage, returnedReason: sales.returnedReason }).from(sales).where(and(mine, ne(sales.channel, "quote"), ne(sales.status, "void"), isNotNull(sales.createdAt))).orderBy(desc(sales.createdAt)).limit(8),
    ]);
    const day = (date: Date) => dayKey(date, timezone);
    const counted = recentRows.filter(isCountedSale);
    const todaySales = counted.filter(sale => day(sale.createdAt) === today);
    const lastWeekSales = counted.filter(sale => day(sale.createdAt) === lastWeek);
    const revenue = (rows: typeof counted) => rows.reduce((sum, sale) => sum + sale.totalCents, 0);
    // Tickets envoyés en caisse aujourd’hui : en attente, encaissés, renvoyés par le caissier.
    const todayTickets = recentRows.filter(sale => sale.channel === "pos" && day(sale.createdAt) === today);
    const queued = todayTickets.filter(sale => sale.status === "draft" && sale.posStage === "queued");
    const returned = todayTickets.filter(sale => sale.status === "draft" && sale.returnedReason);
    const collected = recentRows.filter(sale => sale.collectedAt && day(sale.collectedAt) === today);
    const customerIds = Array.from(new Set(latestRows.map(row => row.customerId).filter((id): id is number => typeof id === "number")));
    const customerRows = customerIds.length ? await db.select({ id: customers.id, name: customers.name }).from(customers).where(and(companyScope(customers.companyId, companyId), inArray(customers.id, customerIds))) : [];
    // Ruptures du dépôt (lecture seule) : produits proposés par le dépôt dont le stock est à 0.
    let ruptures: { count: number; items: Array<{ productId: number; name: string }> } | null = null;
    if (input.warehouseId) {
      const warehouse = await assertSellerWarehouseAccess(db, ctx.user, input.warehouseId, { requireActive: true });
      const [productRows, stockRows] = await Promise.all([
        db.select({ id: products.id, name: products.name }).from(products).where(companyScope(products.companyId, companyId)),
        db.select({ productId: warehouseStocks.productId, quantity: warehouseStocks.quantity }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.warehouseId, warehouse.id))),
      ]);
      const quantity = new Map(stockRows.map(row => [row.productId, row.quantity]));
      // Seuls les produits déjà stockés ou choisis pour ce dépôt comptent : un produit jamais reçu ici n’est pas une rupture.
      const out = productRows.filter(product => quantity.has(product.id) && (quantity.get(product.id) ?? 0) <= 0).sort((a, b) => a.name.localeCompare(b.name, "fr"));
      ruptures = { count: out.length, items: out.slice(0, RUPTURES_SHOWN).map(product => ({ productId: product.id, name: product.name })) };
    }
    return {
      today,
      sales: {
        todayCount: todaySales.length,
        todayRevenueCents: revenue(todaySales),
        averageBasketCents: todaySales.length ? Math.round(revenue(todaySales) / todaySales.length) : 0,
        lastWeekCount: lastWeekSales.length,
        lastWeekRevenueCents: revenue(lastWeekSales),
      },
      tickets: { queued: queued.length, queuedNumbers: queued.map(sale => sale.queueNumber).filter((value): value is number => typeof value === "number").sort((a, b) => a - b), returned: returned.length, collected: collected.length },
      latest: latestRows.map(row => ({ id: row.id, invoiceNumber: row.invoiceNumber, channel: row.channel, status: row.status, stage: row.status !== "draft" ? null : row.returnedReason ? "returned" as const : row.posStage === "queued" ? "queued" as const : row.posStage === "parked" ? "parked" as const : null, totalCents: row.totalCents, createdAt: row.createdAt, customerName: row.customerId ? customerRows.find(item => item.id === row.customerId)?.name ?? null : null })),
      ruptures,
    };
  }),
});
