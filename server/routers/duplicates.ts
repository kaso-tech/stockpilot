import { TRPCError } from "@trpc/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, authorizations, customers, partyDuplicateDismissals, products, purchaseOrders, sales, stockMovements, supplierBills, suppliers } from "../../drizzle/schema";
import { duplicateGroups, emailKey, nameKey, phoneKey, taxKey, type PartyKind, type PartyRecord } from "@shared/duplicates";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { adminProcedure, router } from "../_core/trpc";
import { missingFields } from "../partyDuplicates";

const kindInput = z.enum(["customer", "supplier"]);

async function createAudit(companyId: number, actorUserId: number, action: string, entityType: string, entityId: number, detail: string) {
  const db = await requireDb();
  await db.insert(auditLogs).values({ companyId, actorUserId, action, entityType, entityId: String(entityId), detail });
}
const FILLABLE = ["email", "phone", "address", "taxNumber", "notes", "otherReference"] as const;

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

/** Raisons communes d'un groupe, pour l'afficher clairement. */
function groupReasons(group: PartyRecord[]): string[] {
  const shared = (key: (record: PartyRecord) => string | null) => { const values = group.map(key).filter(Boolean); return values.length > 1 && new Set(values).size < values.length; };
  return [
    shared(record => taxKey(record.taxNumber)) && "même n° fiscal",
    shared(record => emailKey(record.email)) && "même e-mail",
    shared(record => phoneKey(record.phone)) && "même téléphone",
    shared(record => nameKey(record.name) || null) && "même nom",
  ].filter(Boolean) as string[];
}

function groupKey(group: Array<{ id: number }>): string { return group.map(record => record.id).sort((a, b) => a - b).join("-").slice(0, 255); }

async function companyRows(kind: PartyKind, companyId: number) {
  const db = await requireDb();
  return kind === "customer"
    ? db.select().from(customers).where(companyScope(customers.companyId, companyId))
    : db.select().from(suppliers).where(companyScope(suppliers.companyId, companyId));
}

/** Nombre de documents rattachés à chaque fiche (pour choisir celle à garder). */
async function usageCounts(kind: PartyKind, companyId: number, ids: number[]): Promise<Map<number, number>> {
  const db = await requireDb();
  const counts = new Map<number, number>();
  if (!ids.length) return counts;
  const add = (rows: Array<{ id: number | null; count: number | string }>) => { for (const row of rows) if (row.id) counts.set(row.id, (counts.get(row.id) ?? 0) + Number(row.count)); };
  if (kind === "customer") {
    add(await db.select({ id: sales.customerId, count: sql<number>`count(*)` }).from(sales).where(and(inArray(sales.customerId, ids), companyScope(sales.companyId, companyId))).groupBy(sales.customerId));
  } else {
    add(await db.select({ id: purchaseOrders.supplierId, count: sql<number>`count(*)` }).from(purchaseOrders).where(and(inArray(purchaseOrders.supplierId, ids), companyScope(purchaseOrders.companyId, companyId))).groupBy(purchaseOrders.supplierId));
    add(await db.select({ id: products.supplierId, count: sql<number>`count(*)` }).from(products).where(and(inArray(products.supplierId, ids), companyScope(products.companyId, companyId))).groupBy(products.supplierId));
  }
  return counts;
}

export const duplicatesRouter = router({
  /** Rubrique « Doublons possibles » : fiches qui partagent un IFU, un e-mail, un téléphone ou un nom. */
  groups: adminProcedure.input(z.object({ kind: kindInput })).query(async ({ ctx, input }) => {
    const rows = await companyRows(input.kind, ctx.user.companyId) as Array<PartyRecord & { address: string | null; createdAt: Date }>;
    const dismissed = new Set((await (await requireDb()).select({ groupKey: partyDuplicateDismissals.groupKey }).from(partyDuplicateDismissals).where(and(companyScope(partyDuplicateDismissals.companyId, ctx.user.companyId), eq(partyDuplicateDismissals.kind, input.kind)))).map(row => row.groupKey));
    const groups = duplicateGroups(input.kind, rows).filter(group => !dismissed.has(groupKey(group)));
    const counts = await usageCounts(input.kind, ctx.user.companyId, groups.flat().map(record => record.id));
    return groups.map(group => ({
      reasons: groupReasons(group),
      records: (group as typeof rows).map(record => ({ id: record.id, name: record.name, phone: record.phone ?? null, email: record.email ?? null, taxNumber: record.taxNumber ?? null, address: record.address ?? null, createdAt: record.createdAt, documents: counts.get(record.id) ?? 0 }))
        // Fiche la plus utilisée (puis la plus ancienne) proposée en premier comme fiche à garder.
        .sort((a, b) => b.documents - a.documents || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()),
    }));
  }),

  /** « Ce ne sont pas des doublons » : le groupe n'est plus proposé, sauf si une nouvelle fiche le rejoint. */
  dismiss: adminProcedure.input(z.object({ kind: kindInput, ids: z.array(z.number().int().positive()).min(2).max(50) })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const rows = await companyRows(input.kind, ctx.user.companyId);
    if (input.ids.some(id => !rows.some(row => row.id === id))) throw new TRPCError({ code: "NOT_FOUND", message: "Fiche introuvable." });
    const key = groupKey(input.ids.map(id => ({ id })));
    await db.insert(partyDuplicateDismissals).values({ companyId: ctx.user.companyId, kind: input.kind, groupKey: key, createdByUserId: ctx.user.id }).onDuplicateKeyUpdate({ set: { createdByUserId: ctx.user.id } });
    await createAudit(ctx.user.companyId, ctx.user.id, "Doublons écartés", input.kind === "customer" ? "Client" : "Fournisseur", input.ids[0], `Fiches ${key} déclarées distinctes`);
    return { success: true };
  }),

  /** Fusion : les documents des fiches en double passent sur la fiche gardée, qui est complétée, puis les doublons sont supprimés. */
  merge: adminProcedure.input(z.object({ kind: kindInput, keepId: z.number().int().positive(), mergeIds: z.array(z.number().int().positive()).min(1).max(20) })).mutation(async ({ ctx, input }) => {
    const mergeIds = Array.from(new Set(input.mergeIds)).filter(id => id !== input.keepId);
    if (!mergeIds.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Choisissez au moins une fiche à fusionner." });
    const db = await requireDb();
    const companyId = ctx.user.companyId;
    const rows = await companyRows(input.kind, companyId) as Array<Record<string, any> & { id: number; name: string }>;
    const keep = rows.find(row => row.id === input.keepId);
    const merged = mergeIds.map(id => rows.find(row => row.id === id));
    if (!keep || merged.some(row => !row)) throw new TRPCError({ code: "NOT_FOUND", message: "Fiche introuvable." });
    // Champs vides de la fiche gardée complétés par les doublons, dans l'ordre choisi.
    let patch: Record<string, unknown> = {};
    for (const row of merged) patch = { ...patch, ...missingFields({ ...keep, ...patch }, row!, [...FILLABLE]) };
    await db.transaction(async tx => {
      if (input.kind === "customer") {
        await tx.update(sales).set({ customerId: keep.id }).where(and(inArray(sales.customerId, mergeIds), companyScope(sales.companyId, companyId)));
        await tx.update(authorizations).set({ customerId: keep.id }).where(and(eq(authorizations.holder, "customer"), inArray(authorizations.customerId, mergeIds), companyScope(authorizations.companyId, companyId)));
        if (Object.keys(patch).length) await tx.update(customers).set(patch).where(and(eq(customers.id, keep.id), companyScope(customers.companyId, companyId)));
        await tx.delete(customers).where(and(inArray(customers.id, mergeIds), companyScope(customers.companyId, companyId)));
      } else {
        await tx.update(purchaseOrders).set({ supplierId: keep.id }).where(and(inArray(purchaseOrders.supplierId, mergeIds), companyScope(purchaseOrders.companyId, companyId)));
        await tx.update(products).set({ supplierId: keep.id }).where(and(inArray(products.supplierId, mergeIds), companyScope(products.companyId, companyId)));
        await tx.update(stockMovements).set({ supplierId: keep.id }).where(and(inArray(stockMovements.supplierId, mergeIds), companyScope(stockMovements.companyId, companyId)));
        await tx.update(supplierBills).set({ supplierId: keep.id }).where(and(inArray(supplierBills.supplierId, mergeIds), companyScope(supplierBills.companyId, companyId)));
        if (Object.keys(patch).length) await tx.update(suppliers).set(patch).where(and(eq(suppliers.id, keep.id), companyScope(suppliers.companyId, companyId)));
        await tx.delete(suppliers).where(and(inArray(suppliers.id, mergeIds), companyScope(suppliers.companyId, companyId)));
      }
    });
    const label = input.kind === "customer" ? "Client" : "Fournisseur";
    await createAudit(companyId, ctx.user.id, "Fusion", label, keep.id, `${label} ${keep.name} : fusion de ${merged.map(row => `« ${row!.name} » (#${row!.id})`).join(", ")}`);
    return { keepId: keep.id, merged: mergeIds.length };
  }),
});
