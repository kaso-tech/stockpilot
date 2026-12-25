import { TRPCError } from "@trpc/server";
import { and, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { customers, products, saleCommissions, saleItems, saleReturnItems, saleReturns, sales, warehouses } from "../../drizzle/schema";
import { addFigures, emptyFigures, lineProfits, type ProfitFigures } from "@shared/profitability";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { permissionProcedure, router } from "../_core/trpc";

type Tx = any;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const DAY_MS = 86_400_000;

/** Ventes encaissées (le stock est sorti) d'une période, et leurs lignes prêtes pour le calcul. */
async function periodLines(db: Tx, companyId: number | null, start: Date, end: Date, warehouseId?: number) {
  const filters = [companyScope(sales.companyId, companyId), ne(sales.channel, "quote"), inArray(sales.status, ["partial", "paid"]), gte(sales.createdAt, start), lt(sales.createdAt, end)];
  if (warehouseId) filters.push(eq(sales.warehouseId, warehouseId));
  const saleRows = await db.select({ id: sales.id, customerId: sales.customerId, subtotalCents: sales.subtotalCents, invoiceDiscountCents: sales.invoiceDiscountCents, deliveryFeeCents: sales.deliveryFeeCents }).from(sales).where(and(...filters));
  if (!saleRows.length) return { saleRows: [], profits: [] as ReturnType<typeof lineProfits>, items: [] as any[] };
  const ids = saleRows.map((row: any) => row.id);
  const chunks: number[][] = [];
  for (let i = 0; i < ids.length; i += 2000) chunks.push(ids.slice(i, i + 2000));
  const items: any[] = []; const commissions: any[] = []; const lost: any[] = [];
  for (const chunk of chunks) {
    items.push(...await db.select({ id: saleItems.id, saleId: saleItems.saleId, productId: saleItems.productId, productName: saleItems.productName, productReference: saleItems.productReference, quantity: saleItems.quantity, returnedQuantity: saleItems.returnedQuantity, lineSubtotalCents: saleItems.lineSubtotalCents, lineTotalCents: saleItems.lineTotalCents, lineCostCents: saleItems.lineCostCents }).from(saleItems).where(inArray(saleItems.saleId, chunk)));
    commissions.push(...await db.select({ saleId: saleCommissions.saleId, cents: sql<number>`coalesce(sum(${saleCommissions.commissionCents}), 0)` }).from(saleCommissions).where(inArray(saleCommissions.saleId, chunk)).groupBy(saleCommissions.saleId));
    lost.push(...await db.select({ saleItemId: saleReturnItems.saleItemId, quantity: sql<number>`coalesce(sum(${saleReturnItems.quantity}), 0)` }).from(saleReturnItems).innerJoin(saleReturns, eq(saleReturns.id, saleReturnItems.returnId)).where(and(inArray(saleReturns.saleId, chunk), eq(saleReturnItems.restocked, false))).groupBy(saleReturnItems.saleItemId));
  }
  const commissionBySale = new Map(commissions.map((row: any) => [row.saleId, Number(row.cents)]));
  const lostByItem = new Map(lost.map((row: any) => [row.saleItemId, Number(row.quantity)]));
  const profits = lineProfits(
    saleRows.map((row: any) => ({ ...row, commissionCents: commissionBySale.get(row.id) ?? 0 })),
    items.map((item: any) => ({ id: item.id, saleId: item.saleId, productId: item.productId, quantity: Number(item.quantity), returnedQuantity: Number(item.returnedQuantity ?? 0), lostQuantity: lostByItem.get(item.id) ?? 0, lineSubtotalCents: item.lineSubtotalCents || item.lineTotalCents, lineTotalCents: item.lineTotalCents, lineCostCents: item.lineCostCents })),
  );
  return { saleRows, profits, items };
}

function bounds(from: string, to: string) {
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(new Date(`${to}T00:00:00`).getTime() + DAY_MS);
  if (!(end > start)) throw new TRPCError({ code: "BAD_REQUEST", message: "La date de fin doit suivre la date de début." });
  if (end.getTime() - start.getTime() > 400 * DAY_MS) throw new TRPCError({ code: "BAD_REQUEST", message: "Choisissez une période d’un an au plus." });
  return { start, end };
}

const totalsOf = (profits: ReturnType<typeof lineProfits>, deliveryFeeCents: number) => {
  const totals = profits.reduce((acc, line) => addFigures(acc, line), emptyFigures());
  return { ...totals, deliveryFeeCents };
};

export const profitabilityRouter = router({
  report: permissionProcedure("accounting.export").input(z.object({ from: day, to: day, warehouseId: z.number().int().positive().nullable().optional() })).query(async ({ ctx, input }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
    const { start, end } = bounds(input.from, input.to);
    const warehouseId = input.warehouseId ?? undefined;
    const current = await periodLines(db, ctx.user.companyId, start, end, warehouseId);
    const length = end.getTime() - start.getTime();
    const previous = await periodLines(db, ctx.user.companyId, new Date(start.getTime() - length), start, warehouseId);

    const saleById = new Map(current.saleRows.map((row: any) => [row.id, row]));
    const itemById = new Map(current.items.map((item: any) => [item.id, item]));
    type Bucket = ProfitFigures & { invoices: Set<number>; partners: Set<number | null> };
    const bucket = (): Bucket => ({ ...emptyFigures(), invoices: new Set(), partners: new Set() });
    const byCustomer = new Map<number | null, Bucket & { deliveryFeeCents: number }>();
    const byProduct = new Map<number, Bucket & { name: string; reference: string }>();
    const pairs = new Map<string, ProfitFigures & { customerId: number | null; productId: number }>();
    for (const line of current.profits) {
      const customer = byCustomer.get(line.customerId) ?? { ...bucket(), deliveryFeeCents: 0 };
      addFigures(customer, line); customer.invoices.add(line.saleId); customer.partners.add(line.productId); byCustomer.set(line.customerId, customer);
      const item = itemById.get(line.lineId);
      const product = byProduct.get(line.productId) ?? { ...bucket(), name: item?.productName ?? "", reference: item?.productReference ?? "" };
      addFigures(product, line); product.invoices.add(line.saleId); product.partners.add(line.customerId); byProduct.set(line.productId, product);
      const key = `${line.customerId ?? 0}:${line.productId}`;
      const pair = pairs.get(key) ?? { ...emptyFigures(), customerId: line.customerId, productId: line.productId };
      addFigures(pair, line); pairs.set(key, pair);
    }
    for (const sale of current.saleRows) { const row = byCustomer.get(sale.customerId); if (row) row.deliveryFeeCents += sale.deliveryFeeCents; }

    const customerIds = Array.from(byCustomer.keys()).filter((id): id is number => id != null);
    const customerRows = customerIds.length ? await db.select({ id: customers.id, name: customers.name, type: customers.type, phone: customers.phone }).from(customers).where(and(inArray(customers.id, customerIds), companyScope(customers.companyId, ctx.user.companyId))) : [];
    // Reste dû aujourd'hui par client (toutes périodes) : un client rentable qui ne paie pas reste un risque.
    const owed = customerIds.length ? await db.select({ customerId: sales.customerId, cents: sql<number>`coalesce(sum(greatest(${sales.totalCents} - ${sales.returnedCents} - ${sales.amountPaidCents}, 0)), 0)` }).from(sales).where(and(companyScope(sales.companyId, ctx.user.companyId), inArray(sales.customerId, customerIds), inArray(sales.status, ["partial", "paid"]))).groupBy(sales.customerId) : [];
    const productIds = Array.from(byProduct.keys());
    const productRows = productIds.length ? await db.select({ id: products.id, name: products.name, reference: products.reference, category: products.category, unit: products.unit, purchasePriceCents: products.purchasePriceCents }).from(products).where(and(inArray(products.id, productIds), companyScope(products.companyId, ctx.user.companyId))) : [];
    const warehouseRows = await db.select({ id: warehouses.id, name: warehouses.name }).from(warehouses).where(companyScope(warehouses.companyId, ctx.user.companyId));
    const strip = ({ invoices, partners, ...figures }: Bucket) => ({ ...figures, invoices: invoices.size, partners: partners.size });

    const productList = Array.from(byProduct.entries()).map(([id, row]) => { const info = productRows.find((item: any) => item.id === id); return { productId: id, name: info?.name ?? row.name, reference: info?.reference ?? row.reference, category: info?.category ?? "", unit: info?.unit ?? "", currentCostCents: info?.purchasePriceCents ?? null, ...strip(row) }; });
    const categories = new Map<string, ProfitFigures & { products: number }>();
    for (const row of productList) { const current = categories.get(row.category || "Sans catégorie") ?? { ...emptyFigures(), products: 0 }; addFigures(current, row); current.products += 1; categories.set(row.category || "Sans catégorie", current); }

    return {
      period: { from: input.from, to: input.to, invoices: current.saleRows.length },
      totals: totalsOf(current.profits, current.saleRows.reduce((sum: number, row: any) => sum + row.deliveryFeeCents, 0)),
      previous: totalsOf(previous.profits, previous.saleRows.reduce((sum: number, row: any) => sum + row.deliveryFeeCents, 0)),
      customers: Array.from(byCustomer.entries()).map(([id, row]) => { const info = id != null ? customerRows.find((item: any) => item.id === id) : null; return { customerId: id, name: info?.name ?? (id == null ? "Clients comptoir (sans fiche)" : "Client supprimé"), type: info?.type ?? null, phone: info?.phone ?? null, owedCents: id != null ? Number(owed.find((item: any) => item.customerId === id)?.cents ?? 0) : 0, deliveryFeeCents: row.deliveryFeeCents, ...strip(row) }; }),
      products: productList,
      categories: Array.from(categories.entries()).map(([name, row]) => ({ name, ...row })),
      pairs: Array.from(pairs.values()),
      warehouses: warehouseRows,
      saleCount: saleById.size,
    };
  }),
});
