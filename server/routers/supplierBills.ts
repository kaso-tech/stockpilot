import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { can } from "@shared/permissions";
import { auditLogs, purchaseOrderItems, purchaseOrders, supplierBillPayments, supplierBills, suppliers } from "../../drizzle/schema";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { moneyLabel } from "../moneyLabel";
import { supplierBillAmountForOrder, supplierBillDueDate, supplierBillStatus } from "../supplierBillRules";
import { getScopedWarehouse } from "../warehouseStock";
import { permissionProcedure, protectedProcedure, router } from "../_core/trpc";
import { assertPaymentAllowed } from "./finance";

async function dbOrThrow() { const db = await getDb(); if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." }); return db; }
const methods = ["cash", "mobile_money", "bank_transfer", "card"] as const;
const noon = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12));

/** Lecture : achats (bons de commande) ou finances (dépenses). */
const billsReader = protectedProcedure.use(async ({ ctx, next }) => {
  if (!can(ctx.user.role, "purchasing.manage", ctx.user.permissions) && !can(ctx.user.role, "expenses.manage", ctx.user.permissions)) throw new TRPCError({ code: "FORBIDDEN", message: "Cette action n’est pas autorisée pour votre rôle." });
  return next();
});

/**
 * Tient à jour la facture d’un bon de commande après une réception : créée à la première réception
 * (échéance = réception + délai du fournisseur), montant ajusté aux quantités reçues ensuite.
 */
export async function syncBillForPurchaseOrder(db: any, companyId: number, orderId: number, actorUserId: number) {
  const order = (await db.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, orderId), companyScope(purchaseOrders.companyId, companyId))).limit(1))[0];
  if (!order) return null;
  const items = await db.select().from(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, order.id));
  const amountCents = supplierBillAmountForOrder(order, items);
  const existing = (await db.select().from(supplierBills).where(eq(supplierBills.purchaseOrderId, order.id)).limit(1))[0];
  if (existing) {
    if (existing.status === "cancelled" || existing.amountCents === amountCents) return existing.id;
    await db.update(supplierBills).set({ amountCents, status: supplierBillStatus({ ...existing, amountCents }) }).where(eq(supplierBills.id, existing.id));
    return existing.id;
  }
  if (amountCents <= 0) return null;
  const supplier = (await db.select({ paymentTermsDays: suppliers.paymentTermsDays }).from(suppliers).where(eq(suppliers.id, order.supplierId)).limit(1))[0];
  const now = new Date();
  const result = await db.insert(supplierBills).values({ companyId, warehouseId: order.warehouseId, supplierId: order.supplierId, purchaseOrderId: order.id, label: `Bon de commande ${order.orderNumber}`, amountCents, issuedAt: noon(now), dueAt: supplierBillDueDate(now, supplier?.paymentTermsDays ?? 0), createdByUserId: actorUserId });
  return Number(result[0].insertId);
}

async function scopedBill(db: any, companyId: number | null, id: number) {
  const bill = (await db.select().from(supplierBills).where(and(eq(supplierBills.id, id), companyScope(supplierBills.companyId, companyId))).limit(1))[0];
  if (!bill) throw new TRPCError({ code: "NOT_FOUND", message: "Facture fournisseur introuvable." });
  return bill;
}

/** Enregistre un règlement (idempotent par operationId) et met à jour le payé et le statut de la facture. */
export async function payBillInTx(tx: any, ctx: { user: { id: number; companyId: number | null } }, input: { billId: number; amountCents: number; method: (typeof methods)[number]; paidAt: Date; operationId: string; note?: string | null }) {
  const already = (await tx.select({ id: supplierBillPayments.id }).from(supplierBillPayments).where(and(companyScope(supplierBillPayments.companyId, ctx.user.companyId), eq(supplierBillPayments.operationId, input.operationId))).limit(1))[0];
  if (already) return { alreadyPaid: true };
  const bill = (await tx.select().from(supplierBills).where(and(eq(supplierBills.id, input.billId), companyScope(supplierBills.companyId, ctx.user.companyId))).limit(1).for("update"))[0];
  if (!bill) throw new TRPCError({ code: "NOT_FOUND", message: "Facture fournisseur introuvable." });
  if (bill.status === "cancelled") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette facture est annulée." });
  const remaining = bill.amountCents - bill.paidCents;
  if (remaining <= 0) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette facture est déjà réglée." });
  if (input.amountCents > remaining) throw new TRPCError({ code: "BAD_REQUEST", message: `Le règlement dépasse le reste à payer (${moneyLabel(remaining)}).` });
  await tx.insert(supplierBillPayments).values({ companyId: ctx.user.companyId!, billId: bill.id, operationId: input.operationId, amountCents: input.amountCents, method: input.method, paidAt: input.paidAt, note: input.note ?? null, createdByUserId: ctx.user.id });
  const paidCents = bill.paidCents + input.amountCents;
  await tx.update(supplierBills).set({ paidCents, status: supplierBillStatus({ ...bill, paidCents }) }).where(eq(supplierBills.id, bill.id));
  return { alreadyPaid: false, paidCents };
}

const billFields = { id: supplierBills.id, supplierId: supplierBills.supplierId, supplierName: suppliers.name, purchaseOrderId: supplierBills.purchaseOrderId, reference: supplierBills.reference, label: supplierBills.label, amountCents: supplierBills.amountCents, paidCents: supplierBills.paidCents, issuedAt: supplierBills.issuedAt, dueAt: supplierBills.dueAt, status: supplierBills.status, note: supplierBills.note, warehouseId: supplierBills.warehouseId };

export const supplierBillsRouter = router({
  /** Factures fournisseurs (toutes, ouvertes, ou d’un fournisseur) avec reste à payer et retard. */
  list: billsReader.input(z.object({ status: z.enum(["open", "all"]).default("open"), supplierId: z.number().int().positive().optional(), warehouseId: z.number().int().positive().optional() }).optional()).query(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const conditions = [companyScope(supplierBills.companyId, ctx.user.companyId)];
    if ((input?.status ?? "open") === "open") conditions.push(eq(supplierBills.status, "open"));
    if (input?.supplierId) conditions.push(eq(supplierBills.supplierId, input.supplierId));
    // Factures sans entrepôt (saisies à la main) : visibles dans tous les entrepôts.
    if (input?.warehouseId) conditions.push(or(eq(supplierBills.warehouseId, input.warehouseId), isNull(supplierBills.warehouseId))!);
    const rows = await db.select(billFields).from(supplierBills).leftJoin(suppliers, eq(suppliers.id, supplierBills.supplierId)).where(and(...conditions)).orderBy(supplierBills.dueAt).limit(500);
    const today = noon(new Date()).getTime();
    return rows.map(row => ({ ...row, supplierName: row.supplierName ?? "Fournisseur", remainingCents: Math.max(0, row.amountCents - row.paidCents), overdue: row.status === "open" && noon(new Date(row.dueAt)).getTime() < today }));
  }),

  /** Facture liée à un bon de commande, avec ses règlements. */
  forOrder: billsReader.input(z.object({ orderId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const bill = (await db.select().from(supplierBills).where(and(eq(supplierBills.purchaseOrderId, input.orderId), companyScope(supplierBills.companyId, ctx.user.companyId))).limit(1))[0];
    if (!bill) return null;
    const payments = await db.select().from(supplierBillPayments).where(eq(supplierBillPayments.billId, bill.id)).orderBy(desc(supplierBillPayments.paidAt));
    return { ...bill, remainingCents: Math.max(0, bill.amountCents - bill.paidCents), payments };
  }),

  /** Règlements d’une facture. */
  payments: billsReader.input(z.object({ billId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    await scopedBill(db, ctx.user.companyId, input.billId);
    return db.select().from(supplierBillPayments).where(eq(supplierBillPayments.billId, input.billId)).orderBy(desc(supplierBillPayments.paidAt));
  }),

  /** Crée la facture d’un bon déjà réceptionné (réceptions antérieures à cette fonction). */
  createForOrder: permissionProcedure("purchasing.manage").input(z.object({ orderId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const id = await syncBillForPurchaseOrder(db, ctx.user.companyId!, input.orderId, ctx.user.id);
    if (!id) throw new TRPCError({ code: "BAD_REQUEST", message: "Aucune marchandise reçue sur ce bon : rien à facturer." });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Facture fournisseur créée", entityType: "Facture fournisseur", entityId: String(id), detail: `Facture du bon ${input.orderId}` });
    return { id };
  }),

  /** Facture saisie à la main (sans bon de commande) : prestation, achat payé à crédit… */
  create: permissionProcedure("purchasing.manage").input(z.object({ supplierId: z.number().int().positive(), label: z.string().trim().min(2).max(200), reference: z.string().trim().max(80).nullable(), amountCents: z.number().int().positive().max(1_000_000_000), issuedAt: z.coerce.date(), dueAt: z.coerce.date(), warehouseId: z.number().int().positive().optional(), note: z.string().trim().max(500).nullable().optional() })).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const supplier = (await db.select({ id: suppliers.id }).from(suppliers).where(and(eq(suppliers.id, input.supplierId), companyScope(suppliers.companyId, ctx.user.companyId))).limit(1))[0];
    if (!supplier) throw new TRPCError({ code: "NOT_FOUND", message: "Fournisseur introuvable." });
    if (input.warehouseId) await getScopedWarehouse(db, ctx.user.companyId, input.warehouseId);
    if (input.dueAt < input.issuedAt) throw new TRPCError({ code: "BAD_REQUEST", message: "L’échéance ne peut pas précéder la date de la facture." });
    const result = await db.insert(supplierBills).values({ companyId: ctx.user.companyId!, warehouseId: input.warehouseId ?? null, supplierId: supplier.id, label: input.label, reference: input.reference, amountCents: input.amountCents, issuedAt: noon(input.issuedAt), dueAt: noon(input.dueAt), note: input.note ?? null, createdByUserId: ctx.user.id });
    const id = Number(result[0].insertId);
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Facture fournisseur créée", entityType: "Facture fournisseur", entityId: String(id), detail: `${input.label} : ${moneyLabel(input.amountCents)}` });
    return { id };
  }),

  /** Numéro, échéance, note ; montant seulement pour une facture saisie à la main (jamais sous le déjà payé). */
  update: permissionProcedure("purchasing.manage").input(z.object({ id: z.number().int().positive(), reference: z.string().trim().max(80).nullable(), dueAt: z.coerce.date(), note: z.string().trim().max(500).nullable(), amountCents: z.number().int().positive().max(1_000_000_000).optional() })).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const bill = await scopedBill(db, ctx.user.companyId, input.id);
    if (bill.status === "cancelled") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette facture est annulée." });
    const amountCents = input.amountCents !== undefined && !bill.purchaseOrderId ? input.amountCents : bill.amountCents;
    if (amountCents < bill.paidCents) throw new TRPCError({ code: "BAD_REQUEST", message: `Le montant ne peut pas être inférieur au déjà payé (${moneyLabel(bill.paidCents)}).` });
    await db.update(supplierBills).set({ reference: input.reference, dueAt: noon(input.dueAt), note: input.note, amountCents, status: supplierBillStatus({ ...bill, amountCents }) }).where(eq(supplierBills.id, bill.id));
    return { success: true };
  }),

  /** Annule une facture non réglée (erreur, avoir du fournisseur…), avec un motif. */
  cancel: permissionProcedure("purchasing.manage").input(z.object({ id: z.number().int().positive(), reason: z.string().trim().min(2, "Indiquez le motif.").max(300) })).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const bill = await scopedBill(db, ctx.user.companyId, input.id);
    if (bill.paidCents > 0) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette facture a déjà reçu un règlement : elle ne peut pas être annulée." });
    await db.update(supplierBills).set({ status: "cancelled", note: input.reason }).where(eq(supplierBills.id, bill.id));
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Facture fournisseur annulée", entityType: "Facture fournisseur", entityId: String(bill.id), detail: `${bill.label} : ${input.reason}` });
    return { success: true };
  }),

  /** Règlement total ou partiel d’une facture. */
  pay: permissionProcedure("expenses.manage").input(z.object({ billId: z.number().int().positive(), amountCents: z.number().int().positive(), method: z.enum(methods), paidAt: z.coerce.date(), operationId: z.string().trim().min(16).max(80), note: z.string().trim().max(300).nullable().optional() })).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    await assertPaymentAllowed(db, ctx.user, [input.amountCents]);
    const result = await db.transaction(async tx => payBillInTx(tx, ctx, input));
    if (!result.alreadyPaid) await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Facture fournisseur réglée", entityType: "Facture fournisseur", entityId: String(input.billId), detail: `Règlement de ${moneyLabel(input.amountCents)}` });
    return result;
  }),

  /** Paiement groupé : chaque facture pour son reste, tout ou rien. */
  payMany: permissionProcedure("expenses.manage").input(z.object({ billIds: z.array(z.number().int().positive()).min(1).max(100), method: z.enum(methods), paidAt: z.coerce.date(), operationId: z.string().trim().min(16).max(60) })).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const pending = await db.select({ amountCents: supplierBills.amountCents, paidCents: supplierBills.paidCents }).from(supplierBills).where(and(inArray(supplierBills.id, input.billIds), companyScope(supplierBills.companyId, ctx.user.companyId)));
    await assertPaymentAllowed(db, ctx.user, pending.map(row => row.amountCents - row.paidCents));
    return db.transaction(async tx => {
      const bills = await tx.select().from(supplierBills).where(and(inArray(supplierBills.id, input.billIds), companyScope(supplierBills.companyId, ctx.user.companyId)));
      let settled = 0; let totalCents = 0;
      for (const bill of bills) {
        const remaining = bill.amountCents - bill.paidCents;
        if (bill.status !== "open" || remaining <= 0) continue;
        await payBillInTx(tx, ctx, { billId: bill.id, amountCents: remaining, method: input.method, paidAt: input.paidAt, operationId: `${input.operationId}-${bill.id}`, note: "Paiement groupé" });
        settled += 1; totalCents += remaining;
      }
      if (settled) await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Factures fournisseurs réglées", entityType: "Facture fournisseur", entityId: null, detail: `${settled} facture(s), ${moneyLabel(totalCents)}` });
      return { settled, totalCents };
    });
  }),
});
