import { issueVoucher, redeemVoucher } from "./changeVouchers";
import { normalizeVoucherCode } from "@shared/changeVouchers";
import { moneyLabel } from "../moneyLabel";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { agents, auditLogs, customers, documentSequences, productPackagings, productPriceTiers, products, remunerationProfiles, saleCommissions, saleItems, salePayments, saleReturnItems, saleReturns, saleSettings, sales, salesAgentWarehouseAssignments, stockAlerts, stockMovements, vatRatePresets, changeVouchers } from "../../drizzle/schema";
import { commissionCents, effectiveCustomerType, priceForCustomer, priceForQuantityTier } from "../commerceRules";
import { getDb } from "../db";
import { permissionProcedure, protectedProcedure, router } from "../_core/trpc";
import { can } from "@shared/permissions";
import { resultingStock, signedMovementQuantity } from "../stockRules";
import { assertPaymentMethodsEnabled, didApplyExactlyOneStateTransition, settlementResult } from "../transactionRules";
import { discountCents, type DiscountType } from "../discountRules";
import { assertExplicitInvoiceAgentChoice } from "../agentSelectionRules";
import { assertSellerSensitiveAction } from "../sellerActionRules";
import { assertSellerDiscount, assertSellerUnitPrice } from "../sellerPriceRules";
import { companyScope } from "../companyScope";
import { assertSafeDatabaseInt, MAX_CENTS, MAX_DISCOUNT_BASIS_POINTS, MAX_LINE_ITEMS, MAX_QUANTITY } from "../numericLimits";
import { computeVatBreakdown } from "@shared/pricing";
import { assertVatPresetSelection } from "../vatRateRules";
import { assertSaleAuthorizations, authorizationDocumentInput } from "./authorizations";
import { creditLot, creditWarehouseStock, debitWarehouseStock, getDefaultWarehouse, getScopedWarehouse } from "../warehouseStock";
import { recordSaleContainers, recordSaleReturnContainers } from "./containers";
import { restockLots } from "@shared/expiry";
import { packagingPrices } from "@shared/packaging";
import { quantityError, quantitySchema, roundQty } from "@shared/quantity";
import { saleLineDetails, stocklessProductIds } from "../productProfiles";
import { isStockless, parseSoldLots, serializeSoldLots } from "@shared/productTypes";
import { consumeRecipeIngredients, restoreRecipeIngredients } from "../recipeSales";
import { applyCreditPolicy, customerPriceMap } from "./customerCredit";
import { orderLinesForDelivery } from "./customerOrders";
import { assertRunCheckout } from "./deliveryRuns";
import { promoSettings, runningPromotions, syncLoyalty } from "./promotions";
import { bestPromotion, redeemablePoints } from "@shared/promotions";
import { deliveryNoteNumber } from "@shared/customerOrders";

const toQtyNumber = (value: unknown) => roundQty(Number(value ?? 0));
import { assignedWarehouseIds, assertSellerWarehouseAccess } from "../sellerWarehouseAccess";
import { canCoordinateSaleFromWarehouse } from "../salesAgentWarehouseScope";
import { calculatePartialReturn, formatCreditNoteNumber, requestFingerprint } from "../returnRules";
import { lockedByOther, queueNumberFor } from "../posQueueRules";
import { companyTimezone, dayKey } from "../companyTime";
import { assertSerialsAvailable, returnSoldSerials } from "../serials";
import { MAX_SERIAL_LENGTH, MAX_SERIALS_PER_OPERATION, parseSerialsJson, warrantyEndDate } from "@shared/serials";

const paymentMethod = z.enum(["cash", "card", "mobile_money", "bank_transfer", "credit", "voucher"]);
const discountInput = z.object({ type: z.enum(["none", "percent", "fixed"]), value: z.number().int().min(0).max(MAX_CENTS) }).superRefine((value, ctx) => { if (value.type === "percent" && value.value > MAX_DISCOUNT_BASIS_POINTS) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Le pourcentage de remise est invalide." }); });
const itemInput = z.object({ productId: z.number().int().positive(), /** Ligne de commande client livrée (facture de livraison). */ customerOrderItemId: z.number().int().positive().nullable().optional(), quantity: quantitySchema({ max: MAX_QUANTITY }), manualUnitPriceCents: z.number().int().positive().max(MAX_CENTS).nullable().optional(), discount: discountInput.default({ type: "none", value: 0 }), /** Produit à numéros de série : unités choisies au panier (IMEI scanné…). */ serialNumbers: z.array(z.string().max(MAX_SERIAL_LENGTH)).max(MAX_SERIALS_PER_OPERATION).optional(), /** Vente par conditionnement (carton…) : quantité en unités de base, multiple du conditionnement ; le prix manuel est alors celui du conditionnement. */ packagingId: z.number().int().positive().nullable().optional() });
const paymentInput = z.object({ method: paymentMethod, amountCents: z.number().int().positive().max(MAX_CENTS), /** Paiement par avoir : code du bon présenté. */ voucherCode: z.string().trim().max(30).optional() });
const agentSelection = z.object({ salesAgentId: z.number().int().positive().nullable(), cashierId: z.number().int().positive().nullable(), salesAgentSelectionMade: z.boolean().optional().default(false), cashierSelectionMade: z.boolean().optional().default(false) });

async function dbOrThrow() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

function invoiceNumber(channel: "pos" | "invoice" | "quote") {
  const prefix = channel === "pos" ? "POS" : channel === "quote" ? "DEV" : "FAC";
  return `${prefix}-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${Date.now().toString().slice(-7)}`;
}

async function nextCreditNoteSequence(tx: any, companyId: number, year: number) {
  await tx.insert(documentSequences).values({ companyId, series: "AV", year, lastValue: 1 }).onDuplicateKeyUpdate({ set: { lastValue: sql`${documentSequences.lastValue} + 1` } });
  const row = (await tx.select({ lastValue: documentSequences.lastValue }).from(documentSequences).where(and(eq(documentSequences.companyId, companyId), eq(documentSequences.series, "AV"), eq(documentSequences.year, year))).limit(1))[0];
  if (!row) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Compteur d’avoirs introuvable." });
  return row.lastValue;
}

async function validateAgents(tx: any, companyId: number | null, warehouseId: number, selected: { salesAgentId: number | null; cashierId: number | null; salesAgentSelectionMade?: boolean; cashierSelectionMade?: boolean }, channel?: "pos" | "invoice" | "quote") {
  const settings = (await tx.select().from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  // « Aucun » choisi explicitement l’emporte sur l’agent par défaut ; sinon l’agent par défaut s’applique.
  const salesAgentId = selected.salesAgentId ?? (selected.salesAgentSelectionMade ? null : settings?.defaultSalesAgentId ?? null);
  const cashierId = selected.cashierId ?? settings?.defaultCashierId ?? null;
  if (channel === "invoice" || channel === "quote") {
    // Choix explicite exigé seulement en mode « choisir l’agent à chaque vente ».
    try { assertExplicitInvoiceAgentChoice({ requiresSalesAgentChoice: Boolean(settings?.requireSalesAgent), requiresCashierChoice: false, salesAgentSelectionMade: selected.salesAgentSelectionMade ?? false, cashierSelectionMade: selected.cashierSelectionMade ?? false }); } catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Sélectionnez les intervenants." }); }
  }
  // Caisse partagée : à l’encaissement, le caissier doit être identifié (un caissier connecté l’est automatiquement).
  if (settings?.requireCashier && !cashierId && !channel) throw new TRPCError({ code: "BAD_REQUEST", message: "Caisse partagée : indiquez le caissier qui encaisse." });
  const ids = [salesAgentId, cashierId].filter((id): id is number => id !== null);
  const selectedAgents = ids.length ? await tx.select().from(agents).where(and(inArray(agents.id, ids), companyScope(agents.companyId, companyId))) : [];
  const salesAgent = selectedAgents.find((agent: any) => agent.id === salesAgentId);
  if (salesAgentId && (!salesAgent || salesAgent.type !== "sales_agent" || !salesAgent.active)) throw new TRPCError({ code: "BAD_REQUEST", message: "Agent commercial invalide." });
  if (salesAgentId && salesAgent?.warehouseScope === "selected") {
    const assignments = await tx.select({ warehouseId: salesAgentWarehouseAssignments.warehouseId }).from(salesAgentWarehouseAssignments).where(and(companyScope(salesAgentWarehouseAssignments.companyId, companyId), eq(salesAgentWarehouseAssignments.agentId, salesAgentId)));
    if (!canCoordinateSaleFromWarehouse("selected", assignments.map((assignment: any) => assignment.warehouseId), warehouseId)) throw new TRPCError({ code: "FORBIDDEN", message: "Cet agent commercial n’est pas autorisé pour l’entrepôt sélectionné." });
  }
  if (cashierId && !selectedAgents.some((agent: any) => agent.id === cashierId && agent.type === "cashier" && agent.active)) throw new TRPCError({ code: "BAD_REQUEST", message: "Caissier invalide." });
  return { salesAgentId, cashierId };
}

export const transactionsRouter = router({
  list: permissionProcedure("sales.view").input(z.object({ warehouseId: z.number().int().positive().optional() }).optional()).query(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    if (input?.warehouseId) await assertSellerWarehouseAccess(db, ctx.user, input.warehouseId, { requireActive: true });
    const allowedWarehouseIds = await assignedWarehouseIds(db, ctx.user);
    const [rows, customerRows] = await Promise.all([
      db.select().from(sales).where(input?.warehouseId ? and(companyScope(sales.companyId, ctx.user.companyId), eq(sales.warehouseId, input.warehouseId)) : companyScope(sales.companyId, ctx.user.companyId)).orderBy(desc(sales.createdAt)).limit(100),
      db.select().from(customers).where(companyScope(customers.companyId, ctx.user.companyId)),
    ]);
    const customerNames = new Map(customerRows.map(customer => [customer.id, customer.name]));
    const visibleRows = allowedWarehouseIds === null ? rows : rows.filter(row => row.warehouseId !== null && allowedWarehouseIds.includes(row.warehouseId));
    return visibleRows.map(row => ({ ...row, customerName: row.customerId ? customerNames.get(row.customerId) ?? null : null }));
  }),
  // Annule un document non encaissé. Une facture, qui a pu être remise au client, est
  // conservée avec le statut « annulée ». Un ticket de caisse ou un devis est supprimé
  // (trace dans le journal d'audit). Aucun stock n'est concerné : il ne sort qu'à l'encaissement.
  removeDraft: permissionProcedure("sales.create").input(z.object({ saleId: z.number().int().positive(), abandonedCheckout: z.boolean().optional() })).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const settings = (ctx.user.role === "seller" || ctx.user.role === "cashier") ? (await db.select().from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0] : undefined;
    return db.transaction(async tx => {
      const sale = (await tx.select().from(sales).where(and(eq(sales.id, input.saleId), companyScope(sales.companyId, ctx.user.companyId))).limit(1).for("update"))[0];
      if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Document introuvable." });
      if (sale.status !== "draft" || sale.amountPaidCents > 0) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Seuls les documents non encaissés peuvent être annulés." });
      // Un vendeur peut toujours abandonner le ticket de caisse qu'il vient d'ouvrir ;
      // annuler le document d'un autre reste soumis au réglage « annulation de facture ».
      // Facture que l’on vient de créer en cliquant « Encaisser », puis encaissement abandonné : elle n’a jamais été remise, on la supprime.
      const abandonedOwnInvoice = input.abandonedCheckout === true && sale.channel === "invoice" && sale.sellerUserId === ctx.user.id && Date.now() - new Date(sale.createdAt).getTime() < 2 * 60 * 60 * 1000;
      const ownPosTicket = (sale.channel === "pos" && sale.sellerUserId === ctx.user.id) || abandonedOwnInvoice;
      if ((ctx.user.role === "seller" || ctx.user.role === "cashier") && !ownPosTicket) { try { assertSellerSensitiveAction(settings, "invoice_cancellation"); } catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Annulation non autorisée." }); } }
      const entityType = sale.channel === "pos" ? "Ticket POS" : sale.channel === "quote" ? "Devis" : "Facture";
      // Ticket de caisse ou devis non encaissé : ni paiement, ni stock, ni écriture comptable.
      // Il est supprimé pour ne pas encombrer les listes ; le journal d'audit en garde la trace.
      if (sale.channel === "quote" || sale.channel === "pos" || abandonedOwnInvoice) {
        await tx.delete(saleItems).where(eq(saleItems.saleId, sale.id));
        await tx.delete(sales).where(and(eq(sales.id, sale.id), companyScope(sales.companyId, ctx.user.companyId)));
        await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Suppression", entityType, entityId: String(sale.id), detail: `${sale.invoiceNumber} supprimé avant encaissement (${moneyLabel(sale.totalCents)})` });
        return { success: true, outcome: "deleted" as const };
      }
      const voided = await tx.update(sales).set({ status: "void", voidedAt: new Date() }).where(and(eq(sales.id, sale.id), companyScope(sales.companyId, ctx.user.companyId), eq(sales.status, "draft"), eq(sales.amountPaidCents, 0)));
      if (!didApplyExactlyOneStateTransition(voided)) throw new TRPCError({ code: "CONFLICT", message: "Ce document a été modifié. Actualisez avant de recommencer." });
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Annulation", entityType, entityId: String(sale.id), detail: `${sale.invoiceNumber} annulé avant encaissement` });
      return { success: true, outcome: "voided" as const };
    });
  }),
  refund: permissionProcedure("sales.refund").input(z.object({ saleId: z.number().int().positive(), method: paymentMethod.optional() })).mutation(async ({ ctx, input }) => {
    if (ctx.user.companyId == null) throw new TRPCError({ code: "FORBIDDEN", message: "Une entreprise active est requise pour émettre un avoir." });
    const db = await dbOrThrow();
    let creditNoteNumber = "";
    let refundVoucher: { code: string; amountCents: number; expiresAt: Date | null } | null = null;
    await db.transaction(async tx => {
      const sale = (await tx.select().from(sales).where(and(eq(sales.id, input.saleId), companyScope(sales.companyId, ctx.user.companyId))).limit(1).for("update"))[0];
      if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Facture introuvable." });
      if ((sale.status !== "paid" && sale.status !== "partial") || sale.amountPaidCents <= 0) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Seule une facture encaissée ou partiellement encaissée peut être remboursée." });
      if (ctx.user.role === "seller") {
        const settings = (await tx.select().from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
        try { assertSellerSensitiveAction(settings, "refund"); } catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Remboursement non autorisé." }); }
      }
      const items = await tx.select().from(saleItems).where(eq(saleItems.saleId, sale.id));
      const warehouse = sale.warehouseId ? await getScopedWarehouse(tx, ctx.user.companyId, sale.warehouseId) : await getDefaultWarehouse(tx, ctx.user.companyId);
      await assertSellerWarehouseAccess(tx, ctx.user, warehouse.id);
      const refundLock = await tx.update(sales).set({ status: "void", amountPaidCents: 0, creditNoteNumber: "pending", refundedAt: new Date(), voidedAt: new Date() }).where(and(eq(sales.id, sale.id), companyScope(sales.companyId, ctx.user.companyId), eq(sales.status, sale.status), eq(sales.amountPaidCents, sale.amountPaidCents)));
      if (!didApplyExactlyOneStateTransition(refundLock)) throw new TRPCError({ code: "CONFLICT", message: "Cette facture a été modifiée. Actualisez avant de recommencer." });
      // Un service remboursé ne remet rien en stock.
      const stockless = await stocklessProductIds(tx, ctx.user.companyId, items.map((item: { productId: number }) => item.productId));
      for (const item of items) {
        const remaining = roundQty(item.quantity - (item.returnedQuantity ?? 0));
        if (remaining > 0 && stockless.has(item.productId)) {
          // Produit vendu selon sa recette : ses ingrédients reviennent en stock.
          await restoreRecipeIngredients(tx, ctx.user, { saleItemId: item.id, itemQuantity: toQtyNumber(item.quantity), previouslyReturned: toQtyNumber(item.returnedQuantity), returnedNow: remaining, warehouseId: warehouse.id, reason: `Remboursement ${sale.invoiceNumber} : ingrédients de « ${item.productName} »` });
          await tx.update(saleItems).set({ returnedQuantity: item.quantity }).where(and(eq(saleItems.id, item.id), eq(saleItems.saleId, sale.id)));
        }
        else if (remaining > 0) {
          const localStock = await creditWarehouseStock(tx, ctx.user.companyId, warehouse.id, item.productId, remaining);
          // Les unités reviennent dans les lots vendus (traçabilité et péremption conservées).
          for (const lot of restockLots(parseSoldLots(item.lotsJson), item.returnedQuantity ?? 0, remaining)) await creditLot(tx, ctx.user.companyId, warehouse.id, item.productId, lot);
          if (parseSerialsJson(item.serialsJson).length) await returnSoldSerials(tx, { companyId: ctx.user.companyId!, saleItemId: item.id, quantity: remaining, warehouseId: warehouse.id, restock: true, detail: `Remboursement ${sale.invoiceNumber}`, saleId: sale.id, userId: ctx.user.id });
          await tx.update(products).set({ quantity: sql`${products.quantity} + ${remaining}` }).where(and(eq(products.id, item.productId), companyScope(products.companyId, ctx.user.companyId)));
          await tx.insert(stockMovements).values({ companyId: ctx.user.companyId, productId: item.productId, warehouseId: warehouse.id, type: "entry", quantity: signedMovementQuantity("entry", remaining), previousQuantity: localStock.previousQuantity, resultingQuantity: localStock.resultingQuantity, reason: `Remboursement ${sale.invoiceNumber}`, createdByUserId: ctx.user.id });
          await tx.update(saleItems).set({ returnedQuantity: item.quantity }).where(and(eq(saleItems.id, item.id), eq(saleItems.saleId, sale.id)));
        }
      }
      const method = input.method ?? sale.paymentMethod;
      await tx.insert(salePayments).values({ saleId: sale.id, method, amountCents: -sale.amountPaidCents, createdByUserId: ctx.user.id });
      // Remboursement en avoir : le client repart avec un bon au lieu de l’argent.
      if (method === "voucher") refundVoucher = await issueVoucher(tx, ctx.user, { source: "return", amountCents: sale.amountPaidCents, customerId: sale.customerId ?? null, warehouseId: sale.warehouseId ?? null, saleId: sale.id });
      const commissions = await tx.select().from(saleCommissions).where(eq(saleCommissions.saleId, sale.id));
      const commissionTotals = new Map<string, { row: typeof commissions[number]; cents: number }>();
      for (const row of commissions) {
        const key = `${row.beneficiaryType}:${row.beneficiaryId}`;
        const current = commissionTotals.get(key);
        commissionTotals.set(key, { row, cents: (current?.cents ?? 0) + row.commissionCents });
      }
      for (const { row, cents } of Array.from(commissionTotals.values())) if (cents !== 0) await tx.insert(saleCommissions).values({ saleId: sale.id, beneficiaryType: row.beneficiaryType, beneficiaryId: row.beneficiaryId, commissionBasis: row.commissionBasis, rateBasisPoints: row.rateBasisPoints, commissionCents: -cents });
      const sequence = await nextCreditNoteSequence(tx, ctx.user.companyId!, new Date().getUTCFullYear());
      creditNoteNumber = formatCreditNoteNumber(new Date().getUTCFullYear(), sequence);
      await tx.update(sales).set({ creditNoteNumber }).where(and(eq(sales.id, sale.id), companyScope(sales.companyId, ctx.user.companyId)));
      await syncLoyalty(tx, ctx.user.companyId, sale.id, ctx.user.id);
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Remboursement", entityType: "Facture", entityId: String(sale.id), detail: `Facture ${sale.invoiceNumber} remboursée pour ${moneyLabel(sale.amountPaidCents)} (avoir ${creditNoteNumber}) ; stock réintégré et commissions contrepassées.` });
    });
    return { success: true, creditNoteNumber, voucher: refundVoucher as { code: string; amountCents: number; expiresAt: Date | null } | null };
  }),
  returnItems: permissionProcedure("sales.refund").input(z.object({
    saleId: z.number().int().positive(),
    requestKey: z.string().trim().min(16).max(80).regex(/^[A-Za-z0-9._:-]+$/),
    lines: z.array(z.object({ saleItemId: z.number().int().positive(), quantity: quantitySchema({ max: MAX_QUANTITY }), restock: z.boolean().default(true), /** Numéros de série rapportés (sinon les derniers vendus sur la ligne). */ serialNumbers: z.array(z.string().max(MAX_SERIAL_LENGTH)).max(MAX_SERIALS_PER_OPERATION).optional() })).min(1).max(MAX_LINE_ITEMS),
    method: paymentMethod.optional(),
    reason: z.string().trim().max(500).nullable().optional(),
  })).mutation(async ({ ctx, input }) => {
    if (ctx.user.companyId == null) throw new TRPCError({ code: "FORBIDDEN", message: "Une entreprise active est requise pour enregistrer un retour." });
    const db = await dbOrThrow();
    return db.transaction(async tx => recordSaleReturn(tx, ctx.user, input));
  }),
  createDraft: protectedProcedure.input(z.object({ /** Points de fidélité du client utilisés en remise. */ loyaltyPoints: z.number().int().min(0).max(100_000_000).optional(), /** Livraison d’une commande client : la facture reprend ses lignes au prix convenu. */ customerOrderId: z.number().int().positive().optional(), /** Documents présentés pour des produits réglementés (rangés dans la fiche du client). */ authorizationDocuments: z.array(authorizationDocumentInput).max(10).optional(), channel: z.enum(["pos", "invoice", "quote"]), customerId: z.number().int().positive().nullable(), warehouseId: z.number().int().positive().optional(), note: z.string().trim().max(1000).nullable(), deliveryAddress: z.string().trim().max(1500).nullable().optional(), deliveryFeeCents: z.number().int().min(0).max(MAX_CENTS).default(0), applyVat: z.boolean().optional(), vatRateBasisPoints: z.number().int().min(0).max(MAX_DISCOUNT_BASIS_POINTS).optional(), items: z.array(itemInput).min(1).max(MAX_LINE_ITEMS), invoiceDiscount: discountInput.default({ type: "none", value: 0 }), replacesSaleId: z.number().int().positive().optional(), offlineOperationId: z.string().trim().min(8).max(80).optional(), posStage: z.enum(["parked", "queued"]).optional(), holdLabel: z.string().trim().max(80).nullable().optional() }).merge(agentSelection)).mutation(async ({ ctx, input }) => {
    // Agent commercial : uniquement des devis, attribués à sa fiche, avec les limites de prix et de remise des vendeurs.
    const agentQuote = ctx.user.role === "agent";
    if (!can(ctx.user.role, "sales.create", ctx.user.permissions) && !(agentQuote && input.channel === "quote")) throw new TRPCError({ code: "FORBIDDEN", message: "Cette action n’est pas autorisée pour votre rôle." });
    if (agentQuote && (input.replacesSaleId || input.offlineOperationId)) throw new TRPCError({ code: "FORBIDDEN", message: "Cette action n’est pas autorisée pour votre rôle." });
    // Caissier : tickets de caisse uniquement, encaissés à son nom.
    const cashierSale = ctx.user.role === "cashier";
    if (cashierSale && input.channel !== "pos") throw new TRPCError({ code: "FORBIDDEN", message: "Le caissier ne crée que des tickets de caisse." });
    const restricted = ctx.user.role === "seller" || ctx.user.role === "custom" || agentQuote || cashierSale;
    if ((input.channel === "invoice" || input.channel === "quote") && !input.customerId) throw new TRPCError({ code: "BAD_REQUEST", message: "Un client est obligatoire pour créer ce document." });
    const db = await dbOrThrow();
    let created: { id: number; invoiceNumber: string; totalCents: number; salesAgentId: number | null; cashierId: number | null; queueNumber?: number | null } | null = null;
    await db.transaction(async tx => {
      if (input.offlineOperationId) {
        const existing = (await tx.select().from(sales).where(and(eq(sales.offlineOperationId, input.offlineOperationId), eq(sales.sellerUserId, ctx.user.id), companyScope(sales.companyId, ctx.user.companyId))).limit(1))[0];
        if (existing) {
          created = { id: existing.id, invoiceNumber: existing.invoiceNumber, totalCents: existing.totalCents, salesAgentId: existing.salesAgentId, cashierId: existing.cashierId };
          return;
        }
      }
      const customer = input.customerId ? (await tx.select().from(customers).where(and(eq(customers.id, input.customerId), companyScope(customers.companyId, ctx.user.companyId))).limit(1))[0] : null;
      if (input.customerId && !customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
      const defaultWarehouse = input.warehouseId ? null : await getDefaultWarehouse(tx, ctx.user.companyId);
      const warehouse = agentQuote ? await assertSellerWarehouseAccess(tx, ctx.user, input.warehouseId ?? defaultWarehouse!.id, { requireActive: true, permission: "view_stock" }) : input.warehouseId ? await assertSellerWarehouseAccess(tx, ctx.user, input.warehouseId, { requireActive: true, permission: "sell" }) : ctx.user.role === "seller" || cashierSale ? await assertSellerWarehouseAccess(tx, ctx.user, defaultWarehouse!.id, { requireActive: true, permission: "sell" }) : defaultWarehouse!;
      // Un produit peut figurer deux fois : à la pièce et au carton.
      const productIds = Array.from(new Set(input.items.map(item => item.productId)));
      const productRows = await tx.select().from(products).where(and(inArray(products.id, productIds), companyScope(products.companyId, ctx.user.companyId)));
      const packagingIds = Array.from(new Set(input.items.map(item => item.packagingId).filter((id): id is number => id != null)));
      const packagingRows = packagingIds.length ? await tx.select().from(productPackagings).where(and(inArray(productPackagings.id, packagingIds), companyScope(productPackagings.companyId, ctx.user.companyId))) : [];
      if (productRows.length !== productIds.length) throw new TRPCError({ code: "NOT_FOUND", message: "Un produit est introuvable." });
      // Produits réglementés : client identifié et autorisation valide (un devis n'engage rien, il n'est pas contrôlé).
      const authorizationsJson = input.channel === "quote" ? null : await assertSaleAuthorizations(tx, ctx.user, { customerId: customer?.id, products: productRows, documents: input.authorizationDocuments });
      const tierRows = productIds.length ? await tx.select().from(productPriceTiers).where(inArray(productPriceTiers.productId, productIds)) : [];
      const permissions = (await tx.select().from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
      // Tarifs négociés du client (grossiste) : ils remplacent le prix détail ou gros et ses paliers.
      const negotiated = input.channel === "pos" ? new Map<number, number>() : await customerPriceMap(tx, ctx.user.companyId, customer?.id, productIds);
      // Livraison d'une commande client : lignes de la commande, au prix convenu, dans la limite du reste à livrer.
      if (input.items.some(item => item.customerOrderItemId) && !input.customerOrderId) throw new TRPCError({ code: "BAD_REQUEST", message: "Commande client manquante." });
      if (input.customerOrderId && input.channel !== "invoice") throw new TRPCError({ code: "BAD_REQUEST", message: "Une livraison de commande se fait par facture." });
      const orderDelivery = input.customerOrderId ? await orderLinesForDelivery(tx, ctx.user, { customerOrderId: input.customerOrderId, customerId: customer?.id ?? null, warehouseId: warehouse.id, items: input.items }) : null;
      const lines = input.items.map(item => { const product = productRows.find((row: any) => row.id === item.productId)!; const orderLine = item.customerOrderItemId ? orderDelivery?.lines.get(item.customerOrderItemId) : undefined; const pricingType = input.channel === "pos" ? "ordinary" : effectiveCustomerType(customer?.type, warehouse.wholesaleEnabled); const isWholesale = pricingType === "wholesale"; const negotiatedPrice = negotiated.get(product.id); const basePriceCents = negotiatedPrice ?? priceForCustomer(pricingType, product.retailPriceCents, product.wholesalePriceCents); const applicableTiers = negotiatedPrice !== undefined ? [] : tierRows.filter((tier: any) => tier.productId === product.id && tier.customerType === (isWholesale ? "wholesale" : "retail")); const packaging = item.packagingId ? packagingRows.find(row => row.id === item.packagingId && row.productId === product.id && row.sellable) : null; if (item.packagingId && !packaging) throw new TRPCError({ code: "BAD_REQUEST", message: `Le conditionnement choisi pour ${product.name} n’existe plus ou n’est pas vendable. Actualisez le panier.` }); if (!packaging) { const invalid = quantityError(product, item.quantity); if (invalid) throw new TRPCError({ code: "BAD_REQUEST", message: invalid }); } if (packaging && !Number.isInteger(roundQty(item.quantity / packaging.unitsPerPackage))) throw new TRPCError({ code: "BAD_REQUEST", message: `${product.name} : la quantité doit être un nombre entier de « ${packaging.name} » (${packaging.unitsPerPackage} unités).` }); const packs = packaging ? item.quantity / packaging.unitsPerPackage : item.quantity; const packPrices = packaging ? packagingPrices(packaging, product) : null; const tariffCents = orderLine ? orderLine.unitPriceCents : packPrices ? priceForCustomer(pricingType, packPrices.retailPriceCents, packPrices.wholesalePriceCents) : priceForQuantityTier(basePriceCents, item.quantity, applicableTiers); const unitPriceCents = item.manualUnitPriceCents ?? tariffCents; if (restricted && !orderLine) { try { assertSellerUnitPrice(permissions ?? { sellerCanOverridePrice: false, sellerCanSellBelowPrice: false, sellerMaxDiscountPercent: 0 }, tariffCents, unitPriceCents); } catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Prix non autorisé." }); } } const lineSubtotalCents = assertSafeDatabaseInt(Math.round(unitPriceCents * packs), "Sous-total de ligne"); const lineDiscountCents = discountCents(lineSubtotalCents, item.discount.type as DiscountType, item.discount.value); if (restricted) { try { assertSellerDiscount(permissions ?? { sellerCanOverridePrice: false, sellerCanSellBelowPrice: false, sellerMaxDiscountPercent: 0 }, "line", lineSubtotalCents, lineDiscountCents); } catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Remise non autorisée." }); } } return { product, customerOrderItemId: orderLine ? item.customerOrderItemId! : null, quantity: item.quantity, unitPriceCents: packaging ? Math.round(unitPriceCents / packaging.unitsPerPackage) : unitPriceCents, packagingFields: packaging ? { packagingId: packaging.id, packagingName: packaging.name, unitsPerPackage: packaging.unitsPerPackage, packagePriceCents: unitPriceCents } : {}, lineSubtotalCents, lineDiscountCents, discount: item.discount, lineTotalCents: assertSafeDatabaseInt(lineSubtotalCents - lineDiscountCents, "Total de ligne"), lineCostCents: assertSafeDatabaseInt(Math.round(product.purchasePriceCents * item.quantity), "Coût de ligne") }; });
      // Promotions en cours : remise d'office sur les lignes au tarif normal (ni prix négocié, ni prix manuel, ni remise saisie, ni commande).
      const promoRules = await runningPromotions(tx, ctx.user.companyId);
      const promoByLine = new Map<number, { promotionId: number; promotionLabel: string }>();
      const promoDay = new Date().toISOString().slice(0, 10);
      for (const [index, line] of lines.entries()) {
        const item = input.items[index]!;
        if (!promoRules.length || line.customerOrderItemId || negotiated.has(line.product.id) || item.manualUnitPriceCents != null || item.discount.type !== "none") continue;
        const promo = bestPromotion(promoRules, { productId: line.product.id, category: line.product.category ?? "", quantity: item.quantity, lineSubtotalCents: line.lineSubtotalCents, channel: input.channel, customerType: input.channel === "pos" ? "ordinary" : effectiveCustomerType(customer?.type, warehouse.wholesaleEnabled), today: promoDay });
        if (!promo) continue;
        line.lineDiscountCents = promo.discountCents;
        line.discount = { type: "fixed", value: promo.discountCents };
        line.lineTotalCents = assertSafeDatabaseInt(line.lineSubtotalCents - promo.discountCents, "Total de ligne");
        promoByLine.set(index, { promotionId: promo.promotionId, promotionLabel: promo.label.slice(0, 160) });
      }
      const subtotalCents = assertSafeDatabaseInt(lines.reduce((sum, line) => sum + line.lineSubtotalCents, 0), "Sous-total");
      const lineNetCents = assertSafeDatabaseInt(lines.reduce((sum, line) => sum + line.lineTotalCents, 0), "Total net");
      let invoiceDiscountCents = discountCents(lineNetCents, input.invoiceDiscount.type as DiscountType, input.invoiceDiscount.value);
      if (restricted) { try { assertSellerDiscount(permissions ?? { sellerCanOverridePrice: false, sellerCanSellBelowPrice: false, sellerMaxDiscountPercent: 0 }, input.channel === "pos" ? "cart" : "invoice", lineNetCents, invoiceDiscountCents); } catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Remise non autorisée." }); } }
      // Points de fidélité utilisés : remise sur la facture, déduite du solde au premier encaissement.
      let loyaltyPointsRedeemed = 0; let loyaltyDiscountCents = 0;
      if (input.loyaltyPoints) {
        if (input.channel === "quote" || !customer) throw new TRPCError({ code: "BAD_REQUEST", message: "Les points s’utilisent sur la vente d’un client enregistré." });
        const loyalty = (await promoSettings(tx, ctx.user.companyId)).loyalty;
        if (!loyalty.enabled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La fidélité n’est pas activée." });
        if (customer.loyaltyPoints < loyalty.minRedeemPoints) throw new TRPCError({ code: "BAD_REQUEST", message: `Il faut au moins ${loyalty.minRedeemPoints} points pour les utiliser (${customer.name} en a ${customer.loyaltyPoints}).` });
        const max = redeemablePoints(loyalty, customer.loyaltyPoints, lineNetCents - invoiceDiscountCents);
        if (input.loyaltyPoints > max) throw new TRPCError({ code: "BAD_REQUEST", message: `${max} point(s) au plus sur cette vente.` });
        loyaltyPointsRedeemed = input.loyaltyPoints;
        loyaltyDiscountCents = loyaltyPointsRedeemed * loyalty.pointValueCents;
        invoiceDiscountCents += loyaltyDiscountCents;
      }
      const taxableSubtotalCents = assertSafeDatabaseInt(lineNetCents - invoiceDiscountCents, "Base taxable");
      const defaultVatApplied = Boolean(permissions?.vatEnabled);
      const applyVat = input.applyVat ?? defaultVatApplied;
      if (restricted && applyVat !== defaultVatApplied && !(permissions?.vatEnabled && permissions?.sellerCanToggleVat)) throw new TRPCError({ code: "FORBIDDEN", message: "Modification de TVA non autorisée." });
      const activeVatPresets = await tx.select().from(vatRatePresets).where(and(companyScope(vatRatePresets.companyId, ctx.user.companyId), eq(vatRatePresets.active, true)));
      if (applyVat && input.vatRateBasisPoints !== undefined) { try { assertVatPresetSelection(input.vatRateBasisPoints, activeVatPresets); } catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Taux de TVA non autorisé." }); } }
      // Les taux spécifiques viennent exclusivement des produits relus côté serveur.
      // Le taux document/preset reste le repli pour les produits sans taux propre.
      const fallbackVatRate = applyVat
        ? input.vatRateBasisPoints ?? permissions?.vatRateBasisPoints ?? 0
        : 0;
      const vatBreakdown = computeVatBreakdown(
        lines.map(line => ({
          netCents: line.lineTotalCents,
          vatRateBasisPoints: applyVat
            ? (line.product.vatRateBasisPoints ?? fallbackVatRate)
            : 0,
        })),
        invoiceDiscountCents
      );
      const vatCents = assertSafeDatabaseInt(vatBreakdown.vatCents, "TVA");
      const totalCents = assertSafeDatabaseInt(
        taxableSubtotalCents + vatCents + input.deliveryFeeCents,
        "Total TTC"
      );
      if (totalCents > MAX_CENTS) throw new TRPCError({ code: "BAD_REQUEST", message: "Le total commercial dépasse la limite autorisée." });
      const totalCostCents = assertSafeDatabaseInt(lines.reduce((sum, line) => sum + line.lineCostCents, 0), "Coût total");
      let agentSelection = input;
      if (cashierSale) {
        const ownCashier = (await tx.select({ id: agents.id, active: agents.active }).from(agents).where(and(eq(agents.userId, ctx.user.id), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0];
        if (!ownCashier?.active) throw new TRPCError({ code: "FORBIDDEN", message: "Votre fiche de caissier n’est plus active." });
        agentSelection = { ...input, cashierId: ownCashier.id, cashierSelectionMade: true };
      }
      if (agentQuote) {
        const ownAgent = (await tx.select({ id: agents.id, active: agents.active }).from(agents).where(and(eq(agents.userId, ctx.user.id), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0];
        if (!ownAgent?.active) throw new TRPCError({ code: "FORBIDDEN", message: "Votre fiche d’agent n’est plus active." });
        agentSelection = { ...input, salesAgentId: ownAgent.id, cashierId: null, salesAgentSelectionMade: true, cashierSelectionMade: true };
      }
      const assigned = await validateAgents(tx, ctx.user.companyId, warehouse.id, agentSelection, input.channel);
      // Ticket en attente rappelé dans le panier puis modifié : il est remplacé en gardant son numéro.
      let number = invoiceNumber(input.channel);
      let previousTicket: typeof sales.$inferSelect | null = null;
      if (input.replacesSaleId) {
        const previous = (await tx.select().from(sales).where(and(eq(sales.id, input.replacesSaleId), companyScope(sales.companyId, ctx.user.companyId))).limit(1).for("update"))[0];
        if (!previous || previous.channel !== "pos" || input.channel !== "pos") throw new TRPCError({ code: "NOT_FOUND", message: "Ticket en attente introuvable." });
        if (previous.status !== "draft" || previous.amountPaidCents > 0) throw new TRPCError({ code: "CONFLICT", message: "Ce ticket a déjà été encaissé ou modifié. Actualisez avant de recommencer." });
        if (lockedByOther(previous.checkoutLockedBy, previous.checkoutLockedAt, ctx.user.id)) throw new TRPCError({ code: "CONFLICT", message: "Ce ticket est en cours d’encaissement en caisse : il ne peut pas être modifié." });
        previousTicket = previous;
        if (previous.warehouseId != null) await assertSellerWarehouseAccess(tx, ctx.user, previous.warehouseId, { permission: "sell" });
        number = previous.invoiceNumber;
        await tx.delete(saleItems).where(eq(saleItems.saleId, previous.id));
        await tx.delete(sales).where(and(eq(sales.id, previous.id), companyScope(sales.companyId, ctx.user.companyId)));
      }
      // Ticket de caisse : « mis de côté » (vendeur seul) par défaut, ou « envoyé en caisse » avec un numéro du jour.
      const stage = input.channel === "pos" ? (input.posStage ?? "parked") : null;
      let queueFields: { queueNumber: number | null; queueDay: string | null; queuedAt: Date | null } = { queueNumber: null, queueDay: null, queuedAt: null };
      if (stage === "queued") {
        const today = dayKey(new Date(), await companyTimezone(tx, ctx.user.companyId));
        const [max] = await tx.select({ value: sql<number | null>`max(${sales.queueNumber})` }).from(sales).where(and(companyScope(sales.companyId, ctx.user.companyId), eq(sales.warehouseId, warehouse.id), eq(sales.queueDay, today)));
        queueFields = { queueNumber: queueNumberFor(previousTicket, today, max?.value ?? null), queueDay: today, queuedAt: new Date() };
      }
      const posFields = input.channel === "pos" ? { posStage: stage, ...queueFields, holdLabel: input.holdLabel?.trim() || previousTicket?.holdLabel || null, returnedReason: null, checkoutLockedBy: null, checkoutLockedAt: null } : {};
      if (totalCents < totalCostCents && (promoByLine.size || loyaltyDiscountCents)) throw new TRPCError({ code: "BAD_REQUEST", message: `Avec ${loyaltyDiscountCents ? "les points utilisés" : "la promotion"}, cette vente passerait sous le prix d’achat (${moneyLabel(totalCents)} pour ${moneyLabel(totalCostCents)} de coût). ${loyaltyDiscountCents ? "Utilisez moins de points." : "Revoyez la promotion."}` });
      const result = await tx.insert(sales).values({ ...posFields, authorizationsJson, companyId: ctx.user.companyId, invoiceNumber: number, offlineOperationId: input.offlineOperationId, channel: input.channel, customerId: customer?.id ?? null, warehouseId: warehouse.id, sellerUserId: ctx.user.id, ...assigned, paymentMethod: "cash", amountPaidCents: 0, subtotalCents, invoiceDiscountType: input.invoiceDiscount.type, invoiceDiscountValue: input.invoiceDiscount.value, invoiceDiscountCents, vatRateBasisPoints: fallbackVatRate, vatCents, deliveryFeeCents: input.deliveryFeeCents, totalCents, totalCostCents, netProfitCents: assertSafeDatabaseInt(totalCents - totalCostCents, "Bénéfice net"), loyaltyPointsRedeemed, loyaltyDiscountCents, note: input.note, deliveryAddress: input.deliveryAddress?.trim() || orderDelivery?.order.deliveryAddress || null, customerOrderId: orderDelivery?.order.id ?? null, status: "draft" });
      const saleId = Number(result[0].insertId);
      if (orderDelivery) await tx.update(sales).set({ deliveryNoteNumber: deliveryNoteNumber(new Date(), saleId) }).where(eq(sales.id, saleId));
      const lineDetails = await saleLineDetails(tx, ctx.user.companyId, productRows);
      // Numéros de série choisis au panier : contrôlés maintenant, réservés seulement à l'encaissement.
      const chosenSerials = await assertSerialsAvailable(tx, ctx.user.companyId, warehouse.id, input.items.map(item => { const product = productRows.find((row: any) => row.id === item.productId)!; return { productId: item.productId, quantity: item.quantity, serialNumbers: product.productType === "serial" ? item.serialNumbers : undefined, label: product.name }; }));
      for (const [index, line] of lines.entries()) await tx.insert(saleItems).values({ ...line.packagingFields, ...(promoByLine.get(index) ?? {}), customerOrderItemId: line.customerOrderItemId, serialsJson: chosenSerials.has(index) ? JSON.stringify(chosenSerials.get(index)) : null, saleId, productId: line.product.id, productName: line.product.name, productReference: line.product.reference, productDetails: lineDetails.get(line.product.id) ?? null, quantity: line.quantity, unitPriceCents: line.unitPriceCents, purchasePriceCents: line.product.purchasePriceCents, discountType: line.discount.type, discountValue: line.discount.value, discountCents: line.lineDiscountCents, lineSubtotalCents: line.lineSubtotalCents, lineTotalCents: line.lineTotalCents, lineCostCents: line.lineCostCents, vatRateBasisPoints: vatBreakdown.perLine[index]!.vatRateBasisPoints, vatCents: vatBreakdown.perLine[index]!.vatCents });
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: input.replacesSaleId ? "Modification" : "Document créé", entityType: input.channel === "pos" ? "Ticket POS" : input.channel === "quote" ? "Devis" : "Facture", entityId: String(saleId), detail: input.replacesSaleId ? `${number} modifié avant encaissement` : `${number} enregistré en attente d’encaissement` });
      created = { id: saleId, invoiceNumber: number, totalCents, salesAgentId: assigned.salesAgentId, cashierId: assigned.cashierId, queueNumber: queueFields.queueNumber };
    });
    return created!;
  }),
  checkout: permissionProcedure("sales.create").input(z.object({ /** Encaissement du livreur pendant une tournée. */ deliveryRunId: z.number().int().positive().optional(), saleId: z.number().int().positive(), settlementMode: z.enum(["full", "partial"]), payments: z.array(paymentInput).min(1), note: z.string().trim().max(1000).nullable().optional(), offlineOperationId: z.string().trim().min(8).max(80).optional(), /** Ticket envoyé en caisse : articles remis au client par le caissier au moment du paiement. */ handedOver: z.boolean().optional(), /** Monnaie non rendue : part de la monnaie remise en avoir (espèces reçues déclarées). */ changeVoucher: z.object({ amountCents: z.number().int().positive().max(MAX_CENTS), cashTenderedCents: z.number().int().positive().max(MAX_CENTS) }).optional() }).merge(agentSelection)).mutation(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    let result: { status: "partial" | "paid"; amountPaidCents: number; balanceCents: number; changeVoucher?: { code: string; amountCents: number; expiresAt: Date | null } | null } | null = null;
    await db.transaction(async tx => {
      const sale = (await tx.select().from(sales).where(and(eq(sales.id, input.saleId), companyScope(sales.companyId, ctx.user.companyId))).limit(1))[0];
      if (!sale || sale.status === "void" || sale.channel === "quote") throw new TRPCError({ code: "NOT_FOUND", message: "Vente encaissable introuvable." });
      if (input.offlineOperationId) {
        const existingPayment = (await tx.select().from(salePayments).where(and(eq(salePayments.saleId, sale.id), eq(salePayments.offlineOperationId, input.offlineOperationId))).limit(1))[0];
        if (existingPayment) {
          result = { status: sale.status === "paid" ? "paid" : "partial", amountPaidCents: sale.amountPaidCents, balanceCents: sale.totalCents - sale.amountPaidCents };
          return;
        }
      }
      if (sale.status === "paid") throw new TRPCError({ code: "BAD_REQUEST", message: "Cette vente est déjà intégralement encaissée." });
      // Circuit vendeur → caisse : un panier mis de côté n’est encaissable que par son vendeur ; un ticket ouvert par un autre caissier est verrouillé.
      if (sale.channel === "pos" && sale.posStage === "parked" && sale.sellerUserId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN", message: "Ce panier n’a pas encore été envoyé en caisse par le vendeur." });
      if (lockedByOther(sale.checkoutLockedBy, sale.checkoutLockedAt, ctx.user.id)) throw new TRPCError({ code: "CONFLICT", message: "Ce ticket est déjà en cours d’encaissement sur un autre poste." });
      const remainingBefore = Math.max(0, sale.totalCents - (sale.returnedCents ?? 0) - sale.amountPaidCents);
      if (sale.channel === "pos" && input.settlementMode !== "full") throw new TRPCError({ code: "BAD_REQUEST", message: "Le POS requiert un règlement intégral." });
      const settings = (await tx.select().from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
      try { assertPaymentMethodsEnabled(input.payments.map(payment => payment.method), settings); } catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Moyen de paiement invalide." }); }
      const voucherPayments = input.payments.filter(payment => payment.method === "voucher");
      if (voucherPayments.some(payment => !payment.voucherCode)) throw new TRPCError({ code: "BAD_REQUEST", message: "Saisissez le code de l’avoir présenté." });
      if (new Set(voucherPayments.map(payment => normalizeVoucherCode(payment.voucherCode) ?? payment.voucherCode)).size !== voucherPayments.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Un même avoir ne peut être saisi qu’une fois." });
      if (input.offlineOperationId && (voucherPayments.length || input.changeVoucher)) throw new TRPCError({ code: "BAD_REQUEST", message: "Les avoirs nécessitent une connexion." });
      if (input.changeVoucher) {
        const cashPaid = input.payments.filter(payment => payment.method === "cash").reduce((sum, payment) => sum + payment.amountCents, 0);
        if (!cashPaid) throw new TRPCError({ code: "BAD_REQUEST", message: "La monnaie en avoir ne concerne qu’un paiement en espèces." });
        if (input.changeVoucher.cashTenderedCents < cashPaid + input.changeVoucher.amountCents) throw new TRPCError({ code: "BAD_REQUEST", message: "L’avoir dépasse la monnaie à rendre." });
      }
      let settlement: ReturnType<typeof settlementResult>;
      try { settlement = settlementResult(remainingBefore, input.settlementMode, input.payments.map(payment => payment.amountCents)); } catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Règlement invalide." }); }
      if (input.deliveryRunId) await assertRunCheckout(tx, ctx.user, input.deliveryRunId, sale.id);
      const saleWarehouse = sale.warehouseId ? await assertSellerWarehouseAccess(tx, ctx.user, sale.warehouseId, { permission: "checkout" }) : ctx.user.role === "seller" || ctx.user.role === "cashier" ? await assertSellerWarehouseAccess(tx, ctx.user, (await getDefaultWarehouse(tx, ctx.user.companyId)).id, { permission: "checkout" }) : await getDefaultWarehouse(tx, ctx.user.companyId);
      // Caissier connecté : l’encaissement est enregistré à son nom.
      let checkoutSelection = input;
      if (ctx.user.role === "cashier") {
        const ownCashier = (await tx.select({ id: agents.id, active: agents.active }).from(agents).where(and(eq(agents.userId, ctx.user.id), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0];
        if (!ownCashier?.active) throw new TRPCError({ code: "FORBIDDEN", message: "Votre fiche de caissier n’est plus active." });
        checkoutSelection = { ...input, cashierId: ownCashier.id, cashierSelectionMade: true };
      }
      const assigned = await validateAgents(tx, ctx.user.companyId, saleWarehouse.id, checkoutSelection);
      const isFirstCollection = sale.status === "draft";
      const checkoutLock = await tx.update(sales).set({ ...assigned, ...(sale.channel === "pos" ? { posStage: null, checkoutLockedBy: null, checkoutLockedAt: null, returnedReason: null, ...(settlement.status === "paid" ? (sale.queuedAt ? { collectedAt: new Date(), ...(input.handedOver ? { handedOverAt: new Date(), handedOverBy: ctx.user.id } : {}) } : { handedOverAt: new Date(), handedOverBy: ctx.user.id }) : {}) } : {}), status: settlement.status, amountPaidCents: sale.amountPaidCents + settlement.paidCents, paymentMethod: input.payments[0].method, note: input.note ?? sale.note }).where(and(eq(sales.id, sale.id), companyScope(sales.companyId, ctx.user.companyId), eq(sales.status, sale.status), eq(sales.amountPaidCents, sale.amountPaidCents)));
      if (!didApplyExactlyOneStateTransition(checkoutLock)) throw new TRPCError({ code: "CONFLICT", message: "Cette vente a été modifiée. Actualisez avant de recommencer." });
      if (isFirstCollection) {
        const items = await tx.select().from(saleItems).where(eq(saleItems.saleId, sale.id));
        const productRows = await tx.select().from(products).where(and(inArray(products.id, items.map((item: any) => item.productId)), companyScope(products.companyId, ctx.user.companyId)));
        // Produits réglementés : l'autorisation du client doit être encore valide le jour de l'encaissement.
        const authorizationsJson = await assertSaleAuthorizations(tx, ctx.user, { customerId: sale.customerId, products: productRows, atCheckout: true });
        if (authorizationsJson) await tx.update(sales).set({ authorizationsJson }).where(eq(sales.id, sale.id));
        const warehouse = saleWarehouse;
        for (const item of items) { const product = productRows.find((row: any) => row.id === item.productId); if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Produit introuvable." }); if (isStockless(product)) continue; const quantity = resultingStock(product.quantity, "exit", item.quantity); const warrantyEndsAt = product.productType === "serial" ? warrantyEndDate(new Date(), product.warrantyMonths) : null; const localStock = await debitWarehouseStock(tx, ctx.user.companyId, warehouse.id, product.id, item.quantity, { excludeExpired: true, label: product.name, serials: { mode: "auto", preferred: parseSerialsJson(item.serialsJson), status: "sold", saleId: sale.id, saleItemId: item.id, customerId: sale.customerId, warrantyEndsAt, detail: `Vente ${sale.invoiceNumber}`, userId: ctx.user.id } }); if (localStock.lotAllocations.length || product.productType === "serial") await tx.update(saleItems).set({ ...(localStock.lotAllocations.length ? { lotsJson: serializeSoldLots(localStock.lotAllocations) } : {}), ...(product.productType === "serial" ? { serialsJson: localStock.serialNumbers.length ? JSON.stringify(localStock.serialNumbers) : null, warrantyEndsAt: localStock.serialNumbers.length ? warrantyEndsAt : null } : {}) }).where(and(eq(saleItems.id, item.id), eq(saleItems.saleId, sale.id))); await tx.update(products).set({ quantity }).where(and(eq(products.id, product.id), companyScope(products.companyId, ctx.user.companyId))); await tx.insert(stockMovements).values({ companyId: ctx.user.companyId, productId: product.id, warehouseId: warehouse.id, type: "exit", quantity: signedMovementQuantity("exit", item.quantity), previousQuantity: localStock.previousQuantity, resultingQuantity: localStock.resultingQuantity, reason: `Vente ${sale.invoiceNumber}`, createdByUserId: ctx.user.id }); if (quantity <= product.minimumQuantity) await tx.insert(stockAlerts).values({ companyId: ctx.user.companyId, productId: product.id, threshold: product.minimumQuantity, observedQuantity: quantity, status: "active" }).onDuplicateKeyUpdate({ set: { observedQuantity: quantity, threshold: product.minimumQuantity, status: "active", resolvedAt: null } }); }
        // Plats et menus vendus selon leur recette : leurs ingrédients sortent du stock.
        await consumeRecipeIngredients(tx, ctx.user, { saleId: sale.id, invoiceNumber: sale.invoiceNumber, warehouseId: warehouse.id, warehouseName: warehouse.name, items, productRows });
        // Emballages consignés : partent chez le client (ou au comptoir) avec la marchandise.
        await recordSaleContainers(tx, ctx.user, { saleId: sale.id, customerId: sale.customerId ?? null, warehouseId: warehouse.id, items, productRows });
        const profiles = await tx.select().from(remunerationProfiles).where(and(eq(remunerationProfiles.active, true), companyScope(remunerationProfiles.companyId, ctx.user.companyId)));
        const beneficiaries = [{ type: "user" as const, id: sale.sellerUserId }, ...(assigned.salesAgentId ? [{ type: "agent" as const, id: assigned.salesAgentId }] : []), ...(assigned.cashierId ? [{ type: "agent" as const, id: assigned.cashierId }] : [])];
        for (const beneficiary of beneficiaries) { const profile = profiles.find((item: any) => item.beneficiaryType === beneficiary.type && item.beneficiaryId === beneficiary.id); if (profile) { const value = commissionCents({ remunerationMode: profile.remunerationMode, commissionBasis: profile.commissionBasis, rateBasisPoints: profile.rateBasisPoints, invoiceRevenueCents: sale.totalCents, invoiceNetProfitCents: sale.netProfitCents }); if (value > 0) await tx.insert(saleCommissions).values({ saleId: sale.id, beneficiaryType: beneficiary.type, beneficiaryId: beneficiary.id, commissionBasis: profile.commissionBasis, rateBasisPoints: profile.rateBasisPoints, commissionCents: value }); } }
      }
      for (let index = 0; index < input.payments.length; index += 1) {
        const payment = input.payments[index]!;
        const inserted = await tx.insert(salePayments).values({ saleId: sale.id, offlineOperationId: index === 0 ? input.offlineOperationId : undefined, method: payment.method, amountCents: payment.amountCents, deliveryRunId: input.deliveryRunId ?? null, createdByUserId: ctx.user.id });
        if (payment.method === "voucher") await redeemVoucher(tx, ctx.user, { code: payment.voucherCode!, amountCents: payment.amountCents, saleId: sale.id, saleCustomerId: sale.customerId ?? null, salePaymentId: Number(inserted[0].insertId) });
      }
      const changeVoucher = input.changeVoucher ? await issueVoucher(tx, ctx.user, { source: "change", amountCents: input.changeVoucher.amountCents, customerId: sale.customerId ?? null, warehouseId: saleWarehouse.id, saleId: sale.id }) : null;
      // Comptes clients : au premier encaissement (seul moment où la dette naît), plafond, suspension et retards
      // sont contrôlés sur ce qui reste dû (solde + moyen « Crédit »), et l'échéance est fixée.
      if (isFirstCollection) {
        const creditNowCents = input.payments.filter(payment => payment.method === "credit").reduce((sum, payment) => sum + payment.amountCents, 0);
        await applyCreditPolicy(tx, ctx.user, { sale, newCreditCents: settlement.balanceCents + creditNowCents });
      }
      const amountPaidCents = sale.amountPaidCents + settlement.paidCents;
      const status = settlement.status;
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Encaissement", entityType: "Vente", entityId: String(sale.id), detail: `${settlement.paidCents} encaissé sur ${sale.invoiceNumber} (${status === "paid" ? "soldée" : "partielle"})` });
      await syncLoyalty(tx, ctx.user.companyId, sale.id, ctx.user.id);
      result = { status, amountPaidCents, balanceCents: Math.max(0, sale.totalCents - (sale.returnedCents ?? 0) - amountPaidCents), changeVoucher: changeVoucher ? { code: changeVoucher.code, amountCents: changeVoucher.amountCents, expiresAt: changeVoucher.expiresAt } : null };
    });
    return result!;
  }),
});

type ReturnInput = { saleId: number; requestKey: string; lines: Array<{ saleItemId: number; quantity: number; restock: boolean; serialNumbers?: string[] }>; method?: z.infer<typeof paymentMethod>; reason?: string | null };
/** Montants imposés pour l'abandon d'une mise de côté (vente pas forcément soldée). */
export type LayawayReturn = { refundCents: number; valueCents: number; amountPaidAfterCents: number; keepActive: boolean };

/** Retour d'articles (avoir, remise en stock, remboursement, commissions, fidélité), dans une transaction. */
type ReturnTx = Parameters<Parameters<Awaited<ReturnType<typeof dbOrThrow>>["transaction"]>[0]>[0];
type ReturnUser = Parameters<typeof issueVoucher>[1] & Parameters<typeof assertSellerWarehouseAccess>[1] & { id: number; companyId: number | null; role: string; permissions?: readonly string[] | null };
export async function recordSaleReturn(tx: ReturnTx, actor: ReturnUser, input: ReturnInput, layaway?: LayawayReturn) {
  const companyId = actor.companyId;
  if (companyId == null) throw new TRPCError({ code: "FORBIDDEN", message: "Une entreprise active est requise pour enregistrer un retour." });
  const ctx = { user: { ...actor, companyId } };
  const method = input.method ?? "cash";
  const reason = input.reason?.trim() || null;
  const fingerprint = requestFingerprint(input.lines, method, reason);
      const sale = (await tx.select().from(sales).where(and(eq(sales.id, input.saleId), companyScope(sales.companyId, ctx.user.companyId))).limit(1).for("update"))[0];
      if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Facture introuvable." });
      if (!sale.warehouseId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La facture n’est pas rattachée à un entrepôt valide." });
      const warehouse = await assertSellerWarehouseAccess(tx, ctx.user, sale.warehouseId, { requireActive: true });
      const existing = (await tx.select().from(saleReturns).where(and(companyScope(saleReturns.companyId, ctx.user.companyId), eq(saleReturns.requestKey, input.requestKey))).limit(1))[0];
      if (existing) {
        if (existing.saleId !== sale.id || existing.requestFingerprint !== fingerprint) throw new TRPCError({ code: "CONFLICT", message: "Cette clé de requête a déjà été utilisée pour un retour différent." });
        const replayedVoucher = (await tx.select({ code: changeVouchers.code, amountCents: changeVouchers.initialCents, expiresAt: changeVouchers.expiresAt }).from(changeVouchers).where(and(companyScope(changeVouchers.companyId, ctx.user.companyId), eq(changeVouchers.saleReturnId, existing.id))).limit(1))[0] ?? null;
        return { saleReturnId: existing.id, creditNoteNumber: existing.creditNoteNumber, refundCents: existing.refundCents, fullyReturned: sale.status === "void", replayed: true, voucher: replayedVoucher };
      }
      if (sale.channel === "quote" || (!layaway && sale.status !== "paid")) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Seule une vente intégralement encaissée peut faire l’objet d’un retour partiel." });
      if (ctx.user.role === "seller") {
        const settings = (await tx.select().from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
        try { assertSellerSensitiveAction(settings, "refund"); } catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Retour non autorisé." }); }
      }
      const items = await tx.select().from(saleItems).where(eq(saleItems.saleId, sale.id));
      const returnedProducts = await tx.select({ id: products.id, name: products.name, decimalQuantities: products.decimalQuantities }).from(products).where(and(inArray(products.id, Array.from(new Set(items.map(item => item.productId)))), companyScope(products.companyId, ctx.user.companyId)));
      for (const line of input.lines) {
        const item = items.find(row => row.id === line.saleItemId);
        const product = item ? returnedProducts.find(row => row.id === item.productId) : null;
        // Une ligne vendue au poids (2,5 kg) peut être rendue en partie, même si le réglage a changé depuis.
        const invalid = item && !Number.isInteger(item.quantity) ? null : quantityError({ decimalQuantities: product?.decimalQuantities, name: item?.productName }, line.quantity);
        if (invalid) throw new TRPCError({ code: "BAD_REQUEST", message: invalid });
      }
      let calculation: ReturnType<typeof calculatePartialReturn>;
      try { calculation = calculatePartialReturn(sale, items, input.lines); } catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Retour invalide." }); }
      const priorReturned = sale.returnedCents ?? 0;
      const refundableRemaining = Math.max(0, sale.totalCents - sale.deliveryFeeCents - priorReturned);
      // Abandon d'une mise de côté : remboursé = versé − retenue ; valeur annulée = facture − retenue.
      const refundCents = layaway ? layaway.refundCents : Math.min(calculation.refundCents, sale.amountPaidCents, refundableRemaining);
      const valueCents = layaway ? layaway.valueCents : refundCents;
      const keepActive = Boolean(layaway?.keepActive);
      const sequence = await nextCreditNoteSequence(tx, ctx.user.companyId!, new Date().getUTCFullYear());
      const creditNoteNumber = formatCreditNoteNumber(new Date().getUTCFullYear(), sequence);
      const lock = await tx.update(sales).set({ amountPaidCents: layaway ? layaway.amountPaidAfterCents : sale.amountPaidCents - refundCents, returnedCents: priorReturned + valueCents, returnedCostCents: (sale.returnedCostCents ?? 0) + calculation.costCents, ...(calculation.fullyReturned && !keepActive ? { status: "void" as const, refundedAt: new Date(), voidedAt: new Date() } : keepActive ? { status: "paid" as const } : {}) }).where(and(eq(sales.id, sale.id), companyScope(sales.companyId, ctx.user.companyId), eq(sales.status, sale.status), eq(sales.amountPaidCents, sale.amountPaidCents), eq(sales.returnedCents, priorReturned)));
      if (!didApplyExactlyOneStateTransition(lock)) throw new TRPCError({ code: "CONFLICT", message: "Cette facture a été modifiée. Actualisez avant de recommencer." });
      const returnResult = await tx.insert(saleReturns).values({ companyId: ctx.user.companyId!, warehouseId: warehouse.id, saleId: sale.id, requestKey: input.requestKey, requestFingerprint: fingerprint, creditNoteNumber, refundCents: valueCents, costCents: calculation.costCents, method, reason, createdByUserId: ctx.user.id });
      const returnId = Number(returnResult[0].insertId);
      const stockless = await stocklessProductIds(tx, ctx.user.companyId, calculation.returned.map(line => line.item.productId));
      for (const line of calculation.returned) {
        await tx.insert(saleReturnItems).values({ returnId, saleItemId: line.item.id, productId: line.item.productId, quantity: line.quantity, restocked: line.restock, refundCents: line.refundCents });
        await tx.update(saleItems).set({ returnedQuantity: roundQty((line.item.returnedQuantity ?? 0) + line.quantity) }).where(and(eq(saleItems.id, line.item.id), eq(saleItems.saleId, sale.id)));
        // Numéros de série rapportés : remis en stock, ou retirés si l'article n'est pas remis en vente.
        if (!stockless.has(line.item.productId) && parseSerialsJson(line.item.serialsJson).length) await returnSoldSerials(tx, { companyId: ctx.user.companyId!, saleItemId: line.item.id, quantity: line.quantity, warehouseId: warehouse.id, restock: line.restock, preferred: input.lines.find(entry => entry.saleItemId === line.item.id)?.serialNumbers, detail: `Retour ${creditNoteNumber} sur ${sale.invoiceNumber}`, saleId: sale.id, userId: ctx.user.id });
        if (line.restock && stockless.has(line.item.productId)) await restoreRecipeIngredients(tx, ctx.user, { saleItemId: line.item.id, itemQuantity: toQtyNumber(line.item.quantity), previouslyReturned: toQtyNumber(line.item.returnedQuantity), returnedNow: line.quantity, warehouseId: warehouse.id, reason: `Retour ${creditNoteNumber} (${sale.invoiceNumber}) : ingrédients de « ${line.item.productName} »` });
        if (line.restock && !stockless.has(line.item.productId)) {
          const localStock = await creditWarehouseStock(tx, ctx.user.companyId, warehouse.id, line.item.productId, line.quantity);
          for (const lot of restockLots(parseSoldLots(line.item.lotsJson), line.item.returnedQuantity ?? 0, line.quantity)) await creditLot(tx, ctx.user.companyId, warehouse.id, line.item.productId, lot);
          await tx.update(products).set({ quantity: sql`${products.quantity} + ${line.quantity}` }).where(and(eq(products.id, line.item.productId), companyScope(products.companyId, ctx.user.companyId)));
          await tx.insert(stockMovements).values({ companyId: ctx.user.companyId, productId: line.item.productId, warehouseId: warehouse.id, type: "entry", quantity: signedMovementQuantity("entry", line.quantity), previousQuantity: localStock.previousQuantity, resultingQuantity: localStock.resultingQuantity, reason: `Retour ${creditNoteNumber} (${sale.invoiceNumber})`, createdByUserId: ctx.user.id });
        }
      }
      await recordSaleReturnContainers(tx, ctx.user, { saleId: sale.id, saleReturnId: returnId, customerId: sale.customerId ?? null, warehouseId: warehouse.id, lines: calculation.returned.map(line => ({ productId: line.item.productId, quantity: line.quantity })) });
      if (refundCents > 0) await tx.insert(salePayments).values({ saleId: sale.id, method, amountCents: -refundCents, createdByUserId: ctx.user.id });
      const voucher = method === "voucher" && refundCents > 0 ? await issueVoucher(tx, ctx.user, { source: "return", amountCents: refundCents, customerId: sale.customerId ?? null, warehouseId: warehouse.id, saleId: sale.id, saleReturnId: returnId }) : null;
      const commissionRows = await tx.select().from(saleCommissions).where(eq(saleCommissions.saleId, sale.id));
      const commissionsByBeneficiary = new Map<string, { row: typeof commissionRows[number]; earned: number; reversed: number }>();
      for (const row of commissionRows) {
        const key = `${row.beneficiaryType}:${row.beneficiaryId}`;
        const current = commissionsByBeneficiary.get(key) ?? { row, earned: 0, reversed: 0 };
        if (row.commissionCents > 0) current.earned += row.commissionCents;
        else current.reversed += -row.commissionCents;
        commissionsByBeneficiary.set(key, current);
      }
      for (const { row, earned, reversed } of Array.from(commissionsByBeneficiary.values())) {
        const targetReversal = Math.min(earned, Math.round(earned * Math.min(1, (priorReturned + valueCents) / Math.max(1, sale.totalCents))));
        const additionalReversal = Math.max(0, targetReversal - reversed);
        if (additionalReversal > 0) await tx.insert(saleCommissions).values({ saleId: sale.id, beneficiaryType: row.beneficiaryType, beneficiaryId: row.beneficiaryId, commissionBasis: row.commissionBasis, rateBasisPoints: row.rateBasisPoints, commissionCents: -additionalReversal });
      }
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Retour", entityType: "Facture", entityId: String(sale.id), detail: `Retour ${creditNoteNumber} sur ${sale.invoiceNumber} : ${calculation.returned.reduce((sum, line) => sum + line.quantity, 0)} article(s), ${moneyLabel(refundCents)} remboursés.` });
      await syncLoyalty(tx, ctx.user.companyId, sale.id, ctx.user.id);
      return { saleReturnId: returnId, creditNoteNumber, refundCents, fullyReturned: calculation.fullyReturned, replayed: false, voucher: voucher ? { code: voucher.code, amountCents: voucher.amountCents, expiresAt: voucher.expiresAt } : null };
}
