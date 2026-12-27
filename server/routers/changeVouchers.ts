import { TRPCError } from "@trpc/server";
import { and, desc, eq, gte, inArray, like, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, changeVoucherUses, changeVouchers, customers, saleSettings, sales, users, warehouses } from "../../drizzle/schema";
import { generateVoucherCode, isVoucherExpired, normalizeVoucherCode, voucherCustomer, voucherExpiry, voucherRedeemError, type VoucherCustomerMode, type VoucherSource } from "@shared/changeVouchers";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { assertModuleAllowed } from "../subscriptionPlan";
import { adminProcedure, permissionProcedure, protectedProcedure, router } from "../_core/trpc";
import { MAX_CENTS } from "../numericLimits";

type Tx = any;
type Actor = { id: number; companyId: number | null; role?: string | null };

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

export type VoucherSettings = { enabled: boolean; customerMode: VoucherCustomerMode; expiryDays: number | null; onReturns: boolean };

export async function voucherSettings(db: Tx, companyId: number | null): Promise<VoucherSettings> {
  const row = (await db.select({ enabled: saleSettings.changeVouchersEnabled, customerMode: saleSettings.changeVoucherCustomerMode, expiryDays: saleSettings.changeVoucherExpiryDays, onReturns: saleSettings.changeVoucherOnReturns }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  return { enabled: Boolean(row?.enabled), customerMode: (row?.customerMode ?? "optional") as VoucherCustomerMode, expiryDays: row?.expiryDays ?? null, onReturns: row?.onReturns ?? true };
}

const bad = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });

/**
 * Crée un avoir (code unique). `customerId` : client de la vente, inscrit ou non selon le réglage.
 * Appelé dans la transaction de l'encaissement ou du retour.
 */
export async function issueVoucher(tx: Tx, actor: Actor, input: { source: VoucherSource; amountCents: number; customerId: number | null; warehouseId: number | null; saleId?: number | null; saleReturnId?: number | null; note?: string | null; settings?: VoucherSettings }) {
  const settings = input.settings ?? await voucherSettings(tx, actor.companyId);
  if (!settings.enabled) throw bad("Les avoirs ne sont pas activés (Paramètres › Modules).");
  if (input.source === "return" && !settings.onReturns) throw bad("Le remboursement en avoir n’est pas autorisé dans les réglages.");
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0 || input.amountCents > MAX_CENTS) throw bad("Montant de l’avoir invalide.");
  let customerId: number | null;
  try { customerId = voucherCustomer(settings.customerMode, input.customerId); } catch (error) { throw bad(error instanceof Error ? error.message : "Client requis."); }
  const expiresAt = voucherExpiry(settings.expiryDays);
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const code = generateVoucherCode();
    const taken = (await tx.select({ id: changeVouchers.id }).from(changeVouchers).where(and(companyScope(changeVouchers.companyId, actor.companyId), eq(changeVouchers.code, code))).limit(1))[0];
    if (taken) continue;
    const result = await tx.insert(changeVouchers).values({ companyId: actor.companyId!, code, source: input.source, initialCents: input.amountCents, balanceCents: input.amountCents, customerId, warehouseId: input.warehouseId, saleId: input.saleId ?? null, saleReturnId: input.saleReturnId ?? null, expiresAt, note: input.note ?? null, issuedByUserId: actor.id });
    await tx.insert(auditLogs).values({ companyId: actor.companyId, actorUserId: actor.id, action: "Avoir émis", entityType: "Avoir", entityId: code, detail: `${input.amountCents} · ${input.source}${input.saleId ? ` · vente ${input.saleId}` : ""}` });
    return { id: Number(result[0].insertId), code, amountCents: input.amountCents, expiresAt, customerId };
  }
  throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Impossible de générer un code d’avoir unique." });
}

/** Débite l'avoir (verrouillé) pour un paiement de vente et trace l'utilisation. */
export async function redeemVoucher(tx: Tx, actor: Actor, input: { code: string; amountCents: number; saleId: number; saleCustomerId: number | null; salePaymentId: number | null }) {
  const code = normalizeVoucherCode(input.code);
  if (!code) throw bad("Code d’avoir invalide.");
  const voucher = (await tx.select().from(changeVouchers).where(and(companyScope(changeVouchers.companyId, actor.companyId), eq(changeVouchers.code, code))).limit(1).for("update"))[0];
  const error = voucherRedeemError(voucher, input.amountCents, input.saleCustomerId);
  if (error) throw bad(`${code} : ${error}`);
  const balanceCents = voucher.balanceCents - input.amountCents;
  const update = await tx.update(changeVouchers).set({ balanceCents, status: balanceCents === 0 ? "used" : "active" }).where(and(eq(changeVouchers.id, voucher.id), eq(changeVouchers.balanceCents, voucher.balanceCents), eq(changeVouchers.status, "active")));
  const affected = Number(update?.[0]?.affectedRows ?? update?.affectedRows ?? 0);
  if (affected !== 1) throw new TRPCError({ code: "CONFLICT", message: "Cet avoir vient d’être utilisé sur un autre poste. Réessayez." });
  await tx.insert(changeVoucherUses).values({ companyId: actor.companyId!, voucherId: voucher.id, saleId: input.saleId, salePaymentId: input.salePaymentId, amountCents: input.amountCents, createdByUserId: actor.id });
  return { code, balanceCents };
}

/** Monnaie rendue en avoir (source « change ») : argent resté dans le tiroir, à ajouter aux espèces attendues. */
export async function changeVoucherCash(db: Tx, companyId: number | null, filter: { from?: Date; to?: Date; warehouseId?: number }) {
  const conditions = [companyScope(changeVouchers.companyId, companyId), eq(changeVouchers.source, "change")];
  if (filter.from) conditions.push(gte(changeVouchers.createdAt, filter.from));
  if (filter.to) conditions.push(lt(changeVouchers.createdAt, filter.to));
  if (filter.warehouseId) conditions.push(eq(changeVouchers.warehouseId, filter.warehouseId));
  return db.select({ code: changeVouchers.code, amountCents: changeVouchers.initialCents, createdAt: changeVouchers.createdAt, saleId: changeVouchers.saleId, customerId: changeVouchers.customerId }).from(changeVouchers).where(and(...conditions)) as Promise<Array<{ code: string; amountCents: number; createdAt: Date; saleId: number | null; customerId: number | null }>>;
}

const settingsInput = z.object({ enabled: z.boolean(), customerMode: z.enum(["anonymous", "optional", "required"]), expiryDays: z.number().int().min(1).max(3650).nullable(), onReturns: z.boolean() });

export const changeVouchersRouter = router({
  settings: protectedProcedure.query(async ({ ctx }) => voucherSettings(await requireDb(), ctx.user.companyId)),
  saveSettings: adminProcedure.input(settingsInput).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.enabled) await assertModuleAllowed(db, ctx.user.companyId, "vouchers");
    const values = { changeVouchersEnabled: input.enabled, changeVoucherCustomerMode: input.customerMode, changeVoucherExpiryDays: input.expiryDays, changeVoucherOnReturns: input.onReturns, updatedByUserId: ctx.user.id };
    const row = (await db.select({ id: saleSettings.id }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
    if (row) await db.update(saleSettings).set(values).where(eq(saleSettings.id, row.id));
    else await db.insert(saleSettings).values({ companyId: ctx.user.companyId!, ...values });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Modification", entityType: "Paramètres", entityId: null, detail: `Avoirs ${input.enabled ? "activés" : "désactivés"} · ${input.customerMode} · ${input.expiryDays ? `${input.expiryDays} j` : "sans expiration"} · retours ${input.onReturns ? "oui" : "non"}` });
    return { success: true };
  }),
  /** Vérification en caisse : solde, client, expiration (aucun débit). */
  lookup: permissionProcedure("sales.create").input(z.object({ code: z.string().trim().min(4).max(30), saleCustomerId: z.number().int().positive().nullable().optional() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const code = normalizeVoucherCode(input.code);
    if (!code) return { found: false as const, error: "Code d’avoir invalide." };
    const voucher = (await db.select().from(changeVouchers).where(and(companyScope(changeVouchers.companyId, ctx.user.companyId), eq(changeVouchers.code, code))).limit(1))[0];
    if (!voucher) return { found: false as const, error: "Avoir introuvable : vérifiez le code." };
    const customer = voucher.customerId ? (await db.select({ name: customers.name }).from(customers).where(and(eq(customers.id, voucher.customerId), companyScope(customers.companyId, ctx.user.companyId))).limit(1))[0] : null;
    // Client de la vente inconnu à l’écran : la correspondance est contrôlée à l’encaissement.
    const error = voucherRedeemError(voucher, 1, input.saleCustomerId === undefined ? voucher.customerId : input.saleCustomerId);
    return { found: true as const, code, balanceCents: voucher.balanceCents, initialCents: voucher.initialCents, expiresAt: voucher.expiresAt, customerId: voucher.customerId, customerName: customer?.name ?? null, error };
  }),
  list: permissionProcedure("sales.view").input(z.object({ status: z.enum(["all", "active", "used", "cancelled", "expired"]).default("active"), search: z.string().trim().max(80).optional() }).optional()).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const status = input?.status ?? "active";
    const now = new Date();
    const conditions = [companyScope(changeVouchers.companyId, ctx.user.companyId)];
    if (status === "used" || status === "cancelled") conditions.push(eq(changeVouchers.status, status));
    if (status === "active") conditions.push(eq(changeVouchers.status, "active"), or(sql`${changeVouchers.expiresAt} is null`, gte(changeVouchers.expiresAt, now))!);
    if (status === "expired") conditions.push(eq(changeVouchers.status, "active"), lt(changeVouchers.expiresAt, now));
    const search = input?.search?.trim();
    if (search) { const normalized = normalizeVoucherCode(search); conditions.push(normalized ? eq(changeVouchers.code, normalized) : like(changeVouchers.code, `%${search.toUpperCase().replace(/[%_]/g, "")}%`)); }
    const rows = await db.select({ voucher: changeVouchers, customerName: customers.name, warehouseName: warehouses.name, issuedBy: users.name, invoiceNumber: sales.invoiceNumber }).from(changeVouchers)
      .leftJoin(customers, eq(customers.id, changeVouchers.customerId)).leftJoin(warehouses, eq(warehouses.id, changeVouchers.warehouseId)).leftJoin(users, eq(users.id, changeVouchers.issuedByUserId)).leftJoin(sales, eq(sales.id, changeVouchers.saleId))
      .where(and(...conditions)).orderBy(desc(changeVouchers.createdAt)).limit(300);
    const outstanding = (await db.select({ total: sql<number>`coalesce(sum(${changeVouchers.balanceCents}), 0)`, count: sql<number>`count(*)` }).from(changeVouchers).where(and(companyScope(changeVouchers.companyId, ctx.user.companyId), eq(changeVouchers.status, "active"), or(sql`${changeVouchers.expiresAt} is null`, gte(changeVouchers.expiresAt, now))))) [0];
    const ids = rows.map(row => row.voucher.id);
    const uses = ids.length ? await db.select({ voucherId: changeVoucherUses.voucherId, amountCents: changeVoucherUses.amountCents, createdAt: changeVoucherUses.createdAt, invoiceNumber: sales.invoiceNumber }).from(changeVoucherUses).leftJoin(sales, eq(sales.id, changeVoucherUses.saleId)).where(inArray(changeVoucherUses.voucherId, ids)).orderBy(changeVoucherUses.createdAt) : [];
    return {
      outstandingCents: Number(outstanding?.total ?? 0), outstandingCount: Number(outstanding?.count ?? 0),
      vouchers: rows.map(row => ({ ...row.voucher, expired: row.voucher.status === "active" && isVoucherExpired(row.voucher, now), customerName: row.customerName, warehouseName: row.warehouseName, issuedBy: row.issuedBy, invoiceNumber: row.invoiceNumber, uses: uses.filter(use => use.voucherId === row.voucher.id) })),
    };
  }),
  /** Geste commercial : avoir émis à la main par un responsable. */
  issue: permissionProcedure("sales.refund").input(z.object({ amountCents: z.number().int().positive().max(MAX_CENTS), customerId: z.number().int().positive().nullable(), warehouseId: z.number().int().positive().nullable().optional(), note: z.string().trim().min(2).max(300) })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    return db.transaction(async tx => {
      if (input.customerId) { const customer = (await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.id, input.customerId), companyScope(customers.companyId, ctx.user.companyId))).limit(1))[0]; if (!customer) throw bad("Client introuvable."); }
      return issueVoucher(tx, ctx.user, { source: "manual", amountCents: input.amountCents, customerId: input.customerId, warehouseId: input.warehouseId ?? null, note: input.note });
    });
  }),
  cancel: permissionProcedure("sales.refund").input(z.object({ id: z.number().int().positive(), reason: z.string().trim().min(3).max(300) })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const voucher = (await db.select().from(changeVouchers).where(and(eq(changeVouchers.id, input.id), companyScope(changeVouchers.companyId, ctx.user.companyId))).limit(1))[0];
    if (!voucher) throw new TRPCError({ code: "NOT_FOUND", message: "Avoir introuvable." });
    if (voucher.status !== "active") throw bad("Seul un avoir en cours peut être annulé.");
    await db.update(changeVouchers).set({ status: "cancelled", cancelledAt: new Date(), cancelledByUserId: ctx.user.id, cancelReason: input.reason }).where(and(eq(changeVouchers.id, voucher.id), eq(changeVouchers.status, "active")));
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Avoir annulé", entityType: "Avoir", entityId: voucher.code, detail: `Solde ${voucher.balanceCents} annulé : ${input.reason}` });
    return { success: true };
  }),
  /** Avoirs émis sur une vente (affichés et imprimés sur le ticket). */
  forSale: permissionProcedure("sales.view").input(z.object({ saleId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    return db.select({ code: changeVouchers.code, source: changeVouchers.source, initialCents: changeVouchers.initialCents, balanceCents: changeVouchers.balanceCents, expiresAt: changeVouchers.expiresAt, status: changeVouchers.status, customerId: changeVouchers.customerId }).from(changeVouchers).where(and(companyScope(changeVouchers.companyId, ctx.user.companyId), eq(changeVouchers.saleId, input.saleId))).orderBy(changeVouchers.id);
  }),
});
