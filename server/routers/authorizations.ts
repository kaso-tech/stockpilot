import { TRPCError } from "@trpc/server";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, authorizations, customers, products } from "../../drizzle/schema";
import {
  AUTHORIZATION_ALERT_DAYS, authorizationKey, cleanAuthorizationType, isValidAuthorizationDate, matchAuthorizations,
  MISSING_AUTHORIZATION_PREFIX, missingAuthorizationMessage, requiredAuthorizationTypes, type SaleAuthorization,
} from "@shared/authorizations";
import { addDaysIso, todayIso } from "@shared/expiry";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { can } from "@shared/permissions";
import { protectedProcedure, router } from "../_core/trpc";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

/** Document présenté : type, numéro, émetteur (médecin, administration…), date de fin de validité. */
export const authorizationDocumentInput = z.object({
  type: z.string().trim().min(2).max(80),
  number: z.string().trim().min(1).max(120),
  issuer: z.string().trim().max(160).nullable().optional(),
  validUntil: z.string().nullable().optional().refine(isValidAuthorizationDate, "Date de fin de validité invalide."),
  notes: z.string().trim().max(500).nullable().optional(),
});
export type AuthorizationDocument = z.infer<typeof authorizationDocumentInput>;

type Tx = any;
type Actor = { id: number; companyId: number | null };

function documentValues(document: AuthorizationDocument) {
  return { type: cleanAuthorizationType(document.type)!, number: document.number.trim(), issuer: document.issuer?.trim() || null, validUntil: document.validUntil || null, notes: document.notes?.trim() || null };
}

/**
 * Vente de produits réglementés : client identifié obligatoire et, pour chaque type exigé, une autorisation valide.
 * Les documents présentés au comptoir sont rangés dans la fiche du client (réutilisés aux ventes suivantes).
 * Renvoie la copie à conserver sur la vente, ou null si aucun produit n'est réglementé.
 */
export async function assertSaleAuthorizations(tx: Tx, actor: Actor, input: { customerId: number | null | undefined; products: Array<{ authorizationType?: string | null }>; documents?: AuthorizationDocument[]; /** À l'encaissement : pas de saisie possible, on renvoie vers la fiche du client. */ atCheckout?: boolean }): Promise<string | null> {
  const required = requiredAuthorizationTypes(input.products);
  if (!required.length) return null;
  if (!input.customerId) throw new TRPCError({ code: "BAD_REQUEST", message: `${MISSING_AUTHORIZATION_PREFIX} ${required.join(", ")}. Sélectionnez d’abord le client : ces produits ne se vendent qu’à un client identifié.` });
  const customer = (await tx.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.id, input.customerId), companyScope(customers.companyId, actor.companyId))).limit(1))[0];
  if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
  const requiredKeys = new Set(required.map(authorizationKey));
  for (const document of input.documents ?? []) {
    if (!requiredKeys.has(authorizationKey(document.type))) continue;
    const values = documentValues(document);
    const existing = (await tx.select({ id: authorizations.id }).from(authorizations).where(and(companyScope(authorizations.companyId, actor.companyId), eq(authorizations.holder, "customer"), eq(authorizations.customerId, customer.id), eq(authorizations.type, values.type), eq(authorizations.number, values.number))).limit(1))[0];
    if (existing) await tx.update(authorizations).set({ issuer: values.issuer, validUntil: values.validUntil }).where(eq(authorizations.id, existing.id));
    else await tx.insert(authorizations).values({ ...values, companyId: actor.companyId!, holder: "customer", customerId: customer.id, createdByUserId: actor.id });
  }
  const records = await tx.select().from(authorizations).where(and(companyScope(authorizations.companyId, actor.companyId), eq(authorizations.holder, "customer"), eq(authorizations.customerId, customer.id)));
  const { covered, missing } = matchAuthorizations(required, records, todayIso());
  if (missing.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: input.atCheckout ? `Autorisation du client absente ou expirée : ${missing.join(", ")}. Mettez à jour le document dans la fiche de ${customer.name} avant d’encaisser.` : `${missingAuthorizationMessage(missing, "customer")} (client : ${customer.name})` });
  const snapshot: SaleAuthorization[] = required.map(type => { const record = covered.get(type)!; return { authorizationId: record.id, type: record.type, number: record.number, issuer: record.issuer ?? null, validUntil: record.validUntil ?? null, holderName: customer.name }; });
  return JSON.stringify(snapshot);
}

/** Achat de produits réglementés : l'entreprise doit détenir une autorisation valide de chaque type exigé. */
export async function assertPurchaseAuthorizations(tx: Tx, companyId: number | null, productRows: Array<{ authorizationType?: string | null }>) {
  const required = requiredAuthorizationTypes(productRows);
  if (!required.length) return;
  const records = await tx.select().from(authorizations).where(and(companyScope(authorizations.companyId, companyId), eq(authorizations.holder, "company")));
  const { missing } = matchAuthorizations(required, records, todayIso());
  if (missing.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: missingAuthorizationMessage(missing, "company") });
}

const saveInput = authorizationDocumentInput.extend({ id: z.number().int().positive().optional(), holder: z.enum(["company", "customer"]), customerId: z.number().int().positive().nullable().optional() });

export const authorizationsRouter = router({
  /** Autorisations de l'entreprise (achat) ou d'un client (vente). */
  list: protectedProcedure.input(z.object({ holder: z.enum(["company", "customer"]), customerId: z.number().int().positive().optional() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.holder === "customer" && !input.customerId) {
      // Vue d'ensemble : toutes les autorisations clients, avec le nom du client.
      return db.select({ id: authorizations.id, holder: authorizations.holder, customerId: authorizations.customerId, customerName: customers.name, type: authorizations.type, number: authorizations.number, issuer: authorizations.issuer, validUntil: authorizations.validUntil, notes: authorizations.notes, createdAt: authorizations.createdAt })
        .from(authorizations).leftJoin(customers, eq(customers.id, authorizations.customerId))
        .where(and(companyScope(authorizations.companyId, ctx.user.companyId), eq(authorizations.holder, "customer"))).orderBy(asc(authorizations.validUntil)).limit(500);
    }
    return db.select({ id: authorizations.id, holder: authorizations.holder, customerId: authorizations.customerId, customerName: sql<string | null>`null`, type: authorizations.type, number: authorizations.number, issuer: authorizations.issuer, validUntil: authorizations.validUntil, notes: authorizations.notes, createdAt: authorizations.createdAt })
      .from(authorizations).where(and(companyScope(authorizations.companyId, ctx.user.companyId), eq(authorizations.holder, input.holder), ...(input.customerId ? [eq(authorizations.customerId, input.customerId)] : []))).orderBy(asc(authorizations.type), asc(authorizations.validUntil));
  }),

  /** Types d'autorisation exigés par le catalogue, et alertes : autorisations de l'entreprise expirées ou bientôt expirées. */
  summary: protectedProcedure.query(async ({ ctx }) => {
    const db = await requireDb();
    const [typeRows, companyRows] = await Promise.all([
      db.select({ type: products.authorizationType }).from(products).where(and(companyScope(products.companyId, ctx.user.companyId), isNotNull(products.authorizationType))),
      db.select().from(authorizations).where(and(companyScope(authorizations.companyId, ctx.user.companyId), eq(authorizations.holder, "company"))),
    ]);
    const today = todayIso();
    const limit = addDaysIso(today, AUTHORIZATION_ALERT_DAYS);
    const requiredTypes = requiredAuthorizationTypes(typeRows.map(row => ({ authorizationType: row.type })));
    const { missing } = matchAuthorizations(requiredTypes, companyRows, today);
    return {
      enabled: requiredTypes.length > 0 || companyRows.length > 0,
      requiredTypes,
      missingCompanyTypes: missing,
      expired: companyRows.filter(row => row.validUntil && row.validUntil < today).map(row => ({ id: row.id, type: row.type, number: row.number, validUntil: row.validUntil })),
      expiringSoon: companyRows.filter(row => row.validUntil && row.validUntil >= today && row.validUntil <= limit).map(row => ({ id: row.id, type: row.type, number: row.number, validUntil: row.validUntil })),
      alertDays: AUTHORIZATION_ALERT_DAYS,
    };
  }),

  save: protectedProcedure.input(saveInput).mutation(async ({ ctx, input }) => {
    const permission = input.holder === "company" ? "purchasing.manage" : "customers.manage";
    if (!can(ctx.user.role, permission, ctx.user.permissions)) throw new TRPCError({ code: "FORBIDDEN", message: "Action non autorisée pour votre rôle." });
    if (input.holder === "customer" && !input.customerId) throw new TRPCError({ code: "BAD_REQUEST", message: "Client manquant." });
    const db = await requireDb();
    if (input.holder === "customer") {
      const customer = (await db.select({ id: customers.id }).from(customers).where(and(eq(customers.id, input.customerId!), companyScope(customers.companyId, ctx.user.companyId))).limit(1))[0];
      if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
    }
    const values = documentValues(input);
    if (input.id) {
      const existing = (await db.select().from(authorizations).where(and(eq(authorizations.id, input.id), companyScope(authorizations.companyId, ctx.user.companyId))).limit(1))[0];
      if (!existing || existing.holder !== input.holder) throw new TRPCError({ code: "NOT_FOUND", message: "Autorisation introuvable." });
      await db.update(authorizations).set(values).where(eq(authorizations.id, existing.id));
    } else {
      await db.insert(authorizations).values({ ...values, companyId: ctx.user.companyId!, holder: input.holder, customerId: input.holder === "customer" ? input.customerId! : null, createdByUserId: ctx.user.id });
    }
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: input.id ? "Autorisation modifiée" : "Autorisation ajoutée", entityType: input.holder === "company" ? "Autorisation entreprise" : "Autorisation client", entityId: input.customerId ? String(input.customerId) : null, detail: `${values.type} n° ${values.number}${values.validUntil ? ` · valable jusqu’au ${values.validUntil}` : ""}` });
    return { success: true };
  }),

  remove: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    const existing = (await db.select().from(authorizations).where(and(eq(authorizations.id, input.id), companyScope(authorizations.companyId, ctx.user.companyId))).limit(1))[0];
    if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Autorisation introuvable." });
    if (!can(ctx.user.role, existing.holder === "company" ? "purchasing.manage" : "customers.manage", ctx.user.permissions)) throw new TRPCError({ code: "FORBIDDEN", message: "Action non autorisée pour votre rôle." });
    await db.delete(authorizations).where(eq(authorizations.id, existing.id));
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Autorisation supprimée", entityType: existing.holder === "company" ? "Autorisation entreprise" : "Autorisation client", entityId: existing.customerId ? String(existing.customerId) : null, detail: `${existing.type} n° ${existing.number}` });
    return { success: true };
  }),
});

