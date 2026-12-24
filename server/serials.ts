import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { productSerialEvents, productSerials } from "../drizzle/schema";
import { normalizeSerialNumbers, serialKey } from "@shared/serials";
import { companyScope } from "./companyScope";

type DbTransaction = any;
type SerialRow = typeof productSerials.$inferSelect;
type EventType = (typeof productSerialEvents.$inferInsert)["type"];

/** Ce que devient une unité sortie du stock, et le lien qu'elle garde (vente, transfert). */
export type SerialExit = {
  /**
   * auto : numéros choisis d'abord, puis les plus anciens en stock (ventes, transferts) ;
   * explicit : numéros choisis d'abord, puis les unités sans numéro ; jamais un numéro au hasard (pertes, inventaire).
   */
  mode?: "auto" | "explicit";
  preferred?: readonly string[];
  status?: "sold" | "in_transit" | "removed";
  saleId?: number | null;
  saleItemId?: number | null;
  customerId?: number | null;
  warrantyEndsAt?: string | null;
  transferId?: number | null;
  detail?: string;
  userId?: number | null;
};

const bad = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });

function cleanList(values: readonly string[], expectedCount?: number) {
  try { return normalizeSerialNumbers(values, expectedCount); } catch (error) { throw bad(error instanceof Error ? error.message : "Numéros de série invalides."); }
}

async function logEvents(tx: DbTransaction, companyId: number, serialIds: readonly number[], event: { type: EventType; warehouseId?: number | null; saleId?: number | null; transferId?: number | null; detail?: string | null; userId?: number | null }) {
  if (!serialIds.length) return;
  await tx.insert(productSerialEvents).values(serialIds.map(serialId => ({ companyId, serialId, type: event.type, warehouseId: event.warehouseId ?? null, saleId: event.saleId ?? null, transferId: event.transferId ?? null, detail: event.detail?.slice(0, 255) ?? null, userId: event.userId ?? null })));
}

/** Unités d'un produit en stock dans un entrepôt, verrouillées pour la sortie. */
async function inStock(tx: DbTransaction, companyId: number | null, warehouseId: number, productId: number): Promise<SerialRow[]> {
  return tx.select().from(productSerials).where(and(companyScope(productSerials.companyId, companyId), eq(productSerials.productId, productId), eq(productSerials.warehouseId, warehouseId), eq(productSerials.status, "in_stock"))).orderBy(asc(productSerials.receivedAt), asc(productSerials.id)).for("update");
}

export async function serialCountInStock(tx: DbTransaction, companyId: number | null, warehouseId: number, productId: number) {
  const row = (await tx.select({ count: sql<number>`count(*)` }).from(productSerials).where(and(companyScope(productSerials.companyId, companyId), eq(productSerials.productId, productId), eq(productSerials.warehouseId, warehouseId), eq(productSerials.status, "in_stock"))))[0];
  return Number(row?.count ?? 0);
}

/**
 * Entrée de stock : chaque numéro devient une unité en stock. Un numéro déjà vendu ou retiré
 * peut revenir (rachat, réparation) ; un numéro déjà en stock ou en transfert est refusé.
 */
export async function receiveSerials(tx: DbTransaction, input: { companyId: number; productId: number; warehouseId: number; serialNumbers: readonly string[]; expectedCount?: number; unitCostCents?: number; supplierId?: number | null; detail: string; userId?: number | null; eventType?: EventType }) {
  const serials = cleanList(input.serialNumbers, input.expectedCount);
  if (!serials.length) return [];
  const existing: SerialRow[] = await tx.select().from(productSerials).where(and(companyScope(productSerials.companyId, input.companyId), eq(productSerials.productId, input.productId), inArray(productSerials.serialNumber, serials))).for("update");
  const byKey = new Map(existing.map(row => [serialKey(row.serialNumber), row]));
  const busy = existing.find(row => row.status === "in_stock" || row.status === "in_transit");
  if (busy) throw new TRPCError({ code: "CONFLICT", message: `Le numéro de série ${busy.serialNumber} est déjà ${busy.status === "in_stock" ? "en stock" : "en transfert"}.` });
  const ids: number[] = [];
  const fresh = { status: "in_stock" as const, warehouseId: input.warehouseId, unitCostCents: input.unitCostCents ?? 0, supplierId: input.supplierId ?? null, receivedAt: new Date(), saleId: null, saleItemId: null, customerId: null, soldAt: null, warrantyEndsAt: null, transferId: null };
  for (const serialNumber of serials) {
    const row = byKey.get(serialKey(serialNumber));
    if (row) { await tx.update(productSerials).set(fresh).where(eq(productSerials.id, row.id)); ids.push(row.id); continue; }
    const result = await tx.insert(productSerials).values({ companyId: input.companyId, productId: input.productId, serialNumber, ...fresh });
    ids.push(Number(result[0].insertId));
  }
  await logEvents(tx, input.companyId, ids, { type: input.eventType ?? "received", warehouseId: input.warehouseId, detail: input.detail, userId: input.userId });
  return serials;
}

/**
 * Sortie de stock d'un produit à numéros de série. `warehouseQuantity` est le stock de l'entrepôt avant la sortie :
 * la différence avec les unités numérotées correspond aux unités « sans numéro » (stock d'avant l'activation).
 * Renvoie les numéros sortis.
 */
export async function takeSerials(tx: DbTransaction, companyId: number | null, warehouseId: number, productId: number, quantity: number, warehouseQuantity: number, exit: SerialExit = {}, label?: string) {
  const available = await inStock(tx, companyId, warehouseId, productId);
  const untracked = Math.max(0, warehouseQuantity - available.length);
  const preferred = cleanList(exit.preferred ?? []);
  if (preferred.length > quantity) throw bad(`${label ? `« ${label} » : ` : ""}${preferred.length} numéros de série choisis pour ${quantity} unité(s).`);
  const byKey = new Map(available.map(row => [serialKey(row.serialNumber), row]));
  const chosen: SerialRow[] = [];
  for (const serialNumber of preferred) {
    const row = byKey.get(serialKey(serialNumber));
    if (!row) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${label ? `« ${label} » : ` : ""}le numéro de série ${serialNumber} n’est pas en stock dans cet entrepôt.` });
    chosen.push(row);
  }
  let rest = quantity - chosen.length;
  if ((exit.mode ?? "explicit") === "auto") {
    // Unités numérotées d'abord (les plus anciennes), puis les unités sans numéro.
    const others = available.filter(row => !chosen.includes(row)).slice(0, rest);
    chosen.push(...others);
    rest -= others.length;
  } else if (rest > untracked) {
    throw bad(`${label ? `« ${label} » : ` : ""}indiquez le(s) numéro(s) de série des ${rest - untracked} unité(s) qui sortent du stock.`);
  }
  if (!chosen.length) return [];
  const status = exit.status ?? "removed";
  const ids = chosen.map(row => row.id);
  await tx.update(productSerials).set({
    status,
    warehouseId: status === "in_transit" ? warehouseId : status === "sold" ? warehouseId : null,
    ...(status === "sold" ? { saleId: exit.saleId ?? null, saleItemId: exit.saleItemId ?? null, customerId: exit.customerId ?? null, soldAt: new Date(), warrantyEndsAt: exit.warrantyEndsAt ?? null } : {}),
    ...(status === "in_transit" ? { transferId: exit.transferId ?? null } : {}),
  }).where(inArray(productSerials.id, ids));
  await logEvents(tx, companyId!, ids, { type: status === "sold" ? "sold" : status === "in_transit" ? "transfer_out" : "removed", warehouseId, saleId: exit.saleId, transferId: exit.transferId, detail: exit.detail, userId: exit.userId });
  return chosen.map(row => row.serialNumber);
}

/** Unités vendues sur une ligne de vente qui reviennent (retour client, avoir). Renvoie les numéros concernés. */
export async function returnSoldSerials(tx: DbTransaction, input: { companyId: number; saleItemId: number; quantity: number; warehouseId: number; restock: boolean; preferred?: readonly string[]; detail: string; saleId: number; userId?: number | null }) {
  const sold: SerialRow[] = await tx.select().from(productSerials).where(and(companyScope(productSerials.companyId, input.companyId), eq(productSerials.saleItemId, input.saleItemId), eq(productSerials.status, "sold"))).orderBy(desc(productSerials.id)).for("update");
  if (!sold.length) return [];
  const preferred = cleanList(input.preferred ?? []);
  const byKey = new Map(sold.map(row => [serialKey(row.serialNumber), row]));
  const chosen: SerialRow[] = [];
  for (const serialNumber of preferred) {
    const row = byKey.get(serialKey(serialNumber));
    if (!row) throw bad(`Le numéro de série ${serialNumber} n’a pas été vendu sur cette ligne, ou il est déjà revenu.`);
    chosen.push(row);
  }
  chosen.push(...sold.filter(row => !chosen.includes(row)).slice(0, Math.max(0, input.quantity - chosen.length)));
  const picked = chosen.slice(0, input.quantity);
  if (!picked.length) return [];
  const ids = picked.map(row => row.id);
  await tx.update(productSerials).set(input.restock
    ? { status: "in_stock", warehouseId: input.warehouseId, saleId: null, saleItemId: null, customerId: null, soldAt: null, warrantyEndsAt: null }
    : { status: "removed", warehouseId: null, saleItemId: null }).where(inArray(productSerials.id, ids));
  await logEvents(tx, input.companyId, ids, { type: "returned", warehouseId: input.warehouseId, saleId: input.saleId, detail: `${input.detail}${input.restock ? "" : " — non remis en stock"}`, userId: input.userId });
  return picked.map(row => row.serialNumber);
}

/** Fin d'un transfert : les unités parties arrivent à destination, ou reviennent à la source si le transfert est annulé. */
export async function landTransferredSerials(tx: DbTransaction, input: { companyId: number; productId: number; transferId: number; warehouseId: number; serialNumbers: readonly string[]; cancelled: boolean; detail: string; userId?: number | null }) {
  if (!input.serialNumbers.length) return;
  const rows: SerialRow[] = await tx.select().from(productSerials).where(and(companyScope(productSerials.companyId, input.companyId), eq(productSerials.productId, input.productId), eq(productSerials.transferId, input.transferId), eq(productSerials.status, "in_transit"), inArray(productSerials.serialNumber, [...input.serialNumbers]))).for("update");
  if (!rows.length) return;
  const ids = rows.map(row => row.id);
  await tx.update(productSerials).set({ status: "in_stock", warehouseId: input.warehouseId, transferId: null }).where(inArray(productSerials.id, ids));
  await logEvents(tx, input.companyId, ids, { type: input.cancelled ? "corrected" : "transfer_in", warehouseId: input.warehouseId, transferId: input.transferId, detail: input.detail, userId: input.userId });
}

/** Contrôle à la mise en panier : les numéros choisis existent, sont en stock dans l'entrepôt et ne sont pas en double. */
export async function assertSerialsAvailable(tx: DbTransaction, companyId: number | null, warehouseId: number, lines: Array<{ productId: number; quantity: number; serialNumbers?: readonly string[]; label: string }>) {
  const seen = new Set<string>();
  const result = new Map<number, string[]>();
  for (const [index, line] of lines.entries()) {
    const serials = cleanList(line.serialNumbers ?? []);
    if (!serials.length) continue;
    if (serials.length > line.quantity) throw bad(`« ${line.label} » : ${serials.length} numéros de série choisis pour ${line.quantity} unité(s).`);
    for (const serial of serials) { const key = `${line.productId}:${serialKey(serial)}`; if (seen.has(key)) throw bad(`Le numéro de série ${serial} est choisi deux fois.`); seen.add(key); }
    const rows: SerialRow[] = await tx.select({ serialNumber: productSerials.serialNumber }).from(productSerials).where(and(companyScope(productSerials.companyId, companyId), eq(productSerials.productId, line.productId), eq(productSerials.warehouseId, warehouseId), eq(productSerials.status, "in_stock"), inArray(productSerials.serialNumber, serials)));
    const found = new Set(rows.map(row => serialKey(row.serialNumber)));
    const missing = serials.find(serial => !found.has(serialKey(serial)));
    if (missing) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `« ${line.label} » : le numéro de série ${missing} n’est pas en stock dans cet entrepôt.` });
    result.set(index, serials);
  }
  return result;
}
