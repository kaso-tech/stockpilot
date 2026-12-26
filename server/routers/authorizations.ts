import { TRPCError } from "@trpc/server";
import { assertModuleAllowed } from "../subscriptionPlan";
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, ne, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, authorizations, customers, products, regulationProfiles, saleItems, saleSettings, sales, stockMovements, suppliers, users, warehouses } from "../../drizzle/schema";
import {
  AUTHORIZATION_ALERT_DAYS, AUTHORIZATION_URGENT_DAYS, COMPANY_AUTHORIZATION_SCOPES, DOCUMENT_FIELDS, MISSING_AUTHORIZATION_PREFIX, REGULATION_TEMPLATES,
  authorizationKey, bestAuthorization, cleanAuthorizationType, fieldLabel, isAuthorizationValid, isValidAuthorizationDate, missingCustomerMessage,
  parseSaleAuthorizations, requiresCompanyAuthorizationFor, type AcceptedDocument, type DocumentField, type RegulationProfileShape, type SaleAuthorization,
} from "@shared/authorizations";
import { addDaysIso, todayIso } from "@shared/expiry";
import { can } from "@shared/permissions";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { storagePut } from "../storage";
import { randomUUID } from "node:crypto";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

type Tx = any;
type Actor = { id: number; companyId: number | null };
type AuthorizationRow = typeof authorizations.$inferSelect;

const detailsInput = z.partialRecord(z.enum(DOCUMENT_FIELDS), z.string().trim().max(160)).optional().nullable();
/** Document présenté : type, numéro, émetteur, dates, titulaire et champs propres (matricule, corps, IFU…). */
export const authorizationDocumentInput = z.object({
  type: z.string().trim().min(2).max(80),
  number: z.string().trim().min(1).max(120),
  issuer: z.string().trim().max(160).nullable().optional(),
  issuedAt: z.string().nullable().optional().refine(isValidAuthorizationDate, "Date de délivrance invalide."),
  validUntil: z.string().nullable().optional().refine(isValidAuthorizationDate, "Date de fin de validité invalide."),
  holderName: z.string().trim().max(160).nullable().optional(),
  details: detailsInput,
  notes: z.string().trim().max(500).nullable().optional(),
  /** Absent : scan inchangé ; null : scan retiré. */
  scanUrl: z.string().max(1024).nullable().optional(),
  scanName: z.string().trim().max(180).nullable().optional(),
});
export type AuthorizationDocument = z.infer<typeof authorizationDocumentInput>;

function cleanDetails(details: AuthorizationDocument["details"]): Record<string, string> | null {
  const entries = Object.entries(details ?? {}).map(([key, value]) => [key, (value ?? "").trim()] as const).filter(([, value]) => value);
  return entries.length ? Object.fromEntries(entries) : null;
}

const SCAN_TYPES: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
export const AUTHORIZATION_SCAN_MAX_BYTES = 5 * 1024 * 1024;

/** Le scan doit avoir été envoyé par uploadScan pour cette entreprise : pas de lien vers un autre fichier. */
export function isAuthorizationScanUrl(url: string, companyId: number | null) {
  return companyId != null && new RegExp(`^/manus-storage/company/${companyId}/authorizations/[A-Za-z0-9_-]+\\.(pdf|jpg|png|webp)$`).test(url);
}

function scanValues(document: AuthorizationDocument, companyId: number | null) {
  if (document.scanUrl === undefined) return {};
  if (document.scanUrl === null) return { scanUrl: null, scanName: null };
  if (!isAuthorizationScanUrl(document.scanUrl, companyId)) throw new TRPCError({ code: "BAD_REQUEST", message: "Scan du document invalide : envoyez-le à nouveau." });
  return { scanUrl: document.scanUrl, scanName: document.scanName?.trim() || "Scan du document" };
}

function documentValues(document: AuthorizationDocument) {
  return { type: cleanAuthorizationType(document.type)!, number: document.number.trim(), issuer: document.issuer?.trim() || null, issuedAt: document.issuedAt || null, validUntil: document.validUntil || null, holderName: document.holderName?.trim() || null, details: cleanDetails(document.details), notes: document.notes?.trim() || null };
}

function profileShape(row: typeof regulationProfiles.$inferSelect): RegulationProfileShape {
  return { id: row.id, name: row.name, companyAuthorizationType: row.companyAuthorizationType, companyAuthorizationScope: row.companyAuthorizationScope, companyAuthorizationMonths: row.companyAuthorizationMonths, acceptedDocuments: (row.acceptedDocuments ?? []) as AcceptedDocument[] };
}

async function profilesForProducts(tx: Tx, companyId: number | null, productRows: Array<{ regulationProfileId?: number | null }>) {
  const ids = Array.from(new Set(productRows.map(row => row.regulationProfileId).filter((id): id is number => id != null)));
  if (!ids.length) return [];
  const rows = await tx.select().from(regulationProfiles).where(and(inArray(regulationProfiles.id, ids), companyScope(regulationProfiles.companyId, companyId)));
  return (rows as Array<typeof regulationProfiles.$inferSelect>).map(profileShape);
}

/** L'entreprise doit détenir une autorisation valide pour l'opération demandée (vente ou achat). */
function assertCompanyCovered(profiles: RegulationProfileShape[], companyRecords: AuthorizationRow[], operation: "sale" | "purchase", today: string) {
  for (const profile of profiles) {
    if (!profile.companyAuthorizationType || !requiresCompanyAuthorizationFor(profile.companyAuthorizationScope, operation)) continue;
    if (!bestAuthorization([profile.companyAuthorizationType], companyRecords, today)) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${operation === "sale" ? "Vente bloquée" : "Achat bloqué"} : l’autorisation de l’entreprise « ${profile.companyAuthorizationType} » (${profile.name}) est absente ou expirée. Enregistrez son renouvellement dans Réglementations.` });
    }
  }
}

/** Champs exigés par le profil pour ce type de document (le numéro est toujours exigé). */
function assertDocumentComplete(document: ReturnType<typeof documentValues>, accepted: AcceptedDocument) {
  for (const field of accepted.fields) {
    const value = field === "holderName" ? document.holderName : field === "issuer" ? document.issuer : field === "validUntil" ? document.validUntil : document.details?.[field];
    if (!value) throw new TRPCError({ code: "BAD_REQUEST", message: `${accepted.type} : indiquez « ${fieldLabel(field as DocumentField, accepted.holder)} ».` });
  }
}

/**
 * Vente de produits réglementés : autorisation de vente de l'entreprise si le profil l'exige, client identifié et,
 * pour chaque profil, un document valide parmi ceux acceptés (un seul suffit). Les documents présentés au comptoir
 * sont rangés dans la fiche du client. Renvoie la copie à conserver sur la vente, ou null.
 */
export async function assertSaleAuthorizations(tx: Tx, actor: Actor, input: { customerId: number | null | undefined; products: Array<{ regulationProfileId?: number | null }>; documents?: AuthorizationDocument[]; /** À l'encaissement : pas de saisie, on renvoie vers la fiche du client. */ atCheckout?: boolean }): Promise<string | null> {
  const profiles = await profilesForProducts(tx, actor.companyId, input.products);
  if (!profiles.length) return null;
  const today = todayIso();
  const companyRecords = await tx.select().from(authorizations).where(and(companyScope(authorizations.companyId, actor.companyId), eq(authorizations.holder, "company")));
  assertCompanyCovered(profiles, companyRecords, "sale", today);
  const names = profiles.map(profile => profile.name);
  if (!input.customerId) throw new TRPCError({ code: "BAD_REQUEST", message: `${MISSING_AUTHORIZATION_PREFIX} ${names.join(" ; ")}. Sélectionnez d’abord le client : ces produits ne se vendent qu’à un acheteur identifié.` });
  const customer = (await tx.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.id, input.customerId), companyScope(customers.companyId, actor.companyId))).limit(1))[0];
  if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
  const acceptedByKey = new Map<string, AcceptedDocument>();
  for (const profile of profiles) for (const accepted of profile.acceptedDocuments) acceptedByKey.set(authorizationKey(accepted.type), accepted);
  for (const document of input.documents ?? []) {
    const accepted = acceptedByKey.get(authorizationKey(document.type));
    if (!accepted) continue;
    const values = { ...documentValues(document), type: accepted.type };
    assertDocumentComplete(values, accepted);
    Object.assign(values, scanValues(document, actor.companyId));
    const existing = (await tx.select({ id: authorizations.id }).from(authorizations).where(and(companyScope(authorizations.companyId, actor.companyId), eq(authorizations.holder, "customer"), eq(authorizations.customerId, customer.id), eq(authorizations.type, values.type), eq(authorizations.number, values.number))).limit(1))[0];
    if (existing) await tx.update(authorizations).set(values).where(eq(authorizations.id, existing.id));
    else await tx.insert(authorizations).values({ ...values, companyId: actor.companyId!, holder: "customer", customerId: customer.id, createdByUserId: actor.id });
  }
  const records = await tx.select().from(authorizations).where(and(companyScope(authorizations.companyId, actor.companyId), eq(authorizations.holder, "customer"), eq(authorizations.customerId, customer.id)));
  const snapshot: SaleAuthorization[] = [];
  const missing: string[] = [];
  for (const profile of profiles) {
    const record = bestAuthorization(profile.acceptedDocuments.map(item => item.type), records, today) as AuthorizationRow | null;
    if (!record) { missing.push(profile.name); continue; }
    snapshot.push({ authorizationId: record.id, profile: profile.name, type: record.type, number: record.number, issuer: record.issuer ?? null, validUntil: record.validUntil ?? null, holderName: record.holderName ?? customer.name, details: (record.details as Record<string, string> | null) ?? null, scanUrl: record.scanUrl ?? null });
  }
  if (missing.length) {
    if (input.atCheckout) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Document de l’acheteur absent ou expiré (${missing.join(" ; ")}). Mettez à jour la fiche de ${customer.name} avant d’encaisser.` });
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${missingCustomerMessage(missing)} (client : ${customer.name})` });
  }
  return JSON.stringify(snapshot);
}

/** Achat de produits réglementés : autorisation d'achat de l'entreprise si le profil l'exige. */
export async function assertPurchaseAuthorizations(tx: Tx, companyId: number | null, productRows: Array<{ regulationProfileId?: number | null }>) {
  const profiles = await profilesForProducts(tx, companyId, productRows);
  if (!profiles.length) return;
  const records = await tx.select().from(authorizations).where(and(companyScope(authorizations.companyId, companyId), eq(authorizations.holder, "company")));
  assertCompanyCovered(profiles, records, "purchase", todayIso());
}

const acceptedDocumentInput = z.object({ type: z.string().trim().min(2).max(80), holder: z.enum(["person", "company"]), fields: z.array(z.enum(DOCUMENT_FIELDS)).max(DOCUMENT_FIELDS.length) });
const profileInput = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(2).max(120),
  companyAuthorizationType: z.string().trim().max(80).nullable(),
  companyAuthorizationScope: z.enum(COMPANY_AUTHORIZATION_SCOPES),
  companyAuthorizationMonths: z.number().int().min(1).max(120).nullable(),
  acceptedDocuments: z.array(acceptedDocumentInput).min(1, "Indiquez au moins un document accepté de l’acheteur.").max(8),
});
const saveInput = authorizationDocumentInput.extend({ id: z.number().int().positive().optional(), holder: z.enum(["company", "customer"]), customerId: z.number().int().positive().nullable().optional() });

async function regulatedEnabled(db: Tx, companyId: number | null) {
  const row = (await db.select({ enabled: saleSettings.regulatedProductsEnabled }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  return Boolean(row?.enabled);
}

export const authorizationsRouter = router({
  /** Réglage « Produits réglementés » : masqué partout tant qu'il est désactivé. */
  settings: protectedProcedure.query(async ({ ctx }) => ({ enabled: await regulatedEnabled(await requireDb(), ctx.user.companyId) })),
  saveSettings: adminProcedure.input(z.object({ enabled: z.boolean() })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (input.enabled) await assertModuleAllowed(db, ctx.user.companyId, "regulated");
    const row = (await db.select({ id: saleSettings.id }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
    if (row) await db.update(saleSettings).set({ regulatedProductsEnabled: input.enabled, updatedByUserId: ctx.user.id }).where(eq(saleSettings.id, row.id));
    else await db.insert(saleSettings).values({ companyId: ctx.user.companyId!, regulatedProductsEnabled: input.enabled, updatedByUserId: ctx.user.id });
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: "Modification", entityType: "Paramètres", entityId: null, detail: `Produits réglementés ${input.enabled ? "activés" : "désactivés"}` });
    return { enabled: input.enabled };
  }),

  templates: protectedProcedure.query(() => REGULATION_TEMPLATES),

  profiles: protectedProcedure.query(async ({ ctx }) => {
    const db = await requireDb();
    const [rows, counts] = await Promise.all([
      db.select().from(regulationProfiles).where(companyScope(regulationProfiles.companyId, ctx.user.companyId)).orderBy(asc(regulationProfiles.name)),
      db.select({ profileId: products.regulationProfileId, count: sql<number>`count(*)` }).from(products).where(and(companyScope(products.companyId, ctx.user.companyId), isNotNull(products.regulationProfileId))).groupBy(products.regulationProfileId),
    ]);
    return rows.map(row => ({ ...profileShape(row), productCount: Number(counts.find(item => item.profileId === row.id)?.count ?? 0) }));
  }),

  saveProfile: protectedProcedure.input(profileInput).mutation(async ({ ctx, input }) => {
    if (!can(ctx.user.role, "catalog.manage", ctx.user.permissions)) throw new TRPCError({ code: "FORBIDDEN", message: "Action non autorisée pour votre rôle." });
    const db = await requireDb();
    const companyType = cleanAuthorizationType(input.companyAuthorizationType);
    if (input.companyAuthorizationScope !== "none" && !companyType) throw new TRPCError({ code: "BAD_REQUEST", message: "Indiquez l’autorisation exigée de l’entreprise, ou choisissez « Non exigée »." });
    const keys = input.acceptedDocuments.map(item => authorizationKey(item.type));
    if (new Set(keys).size !== keys.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Deux documents acceptés portent le même nom." });
    const values = { name: input.name.trim(), companyAuthorizationType: input.companyAuthorizationScope === "none" ? companyType : companyType, companyAuthorizationScope: input.companyAuthorizationScope, companyAuthorizationMonths: input.companyAuthorizationMonths, acceptedDocuments: input.acceptedDocuments.map(item => ({ type: cleanAuthorizationType(item.type)!, holder: item.holder, fields: Array.from(new Set(item.fields)) })) };
    let id = input.id;
    if (id) {
      const existing = (await db.select({ id: regulationProfiles.id }).from(regulationProfiles).where(and(eq(regulationProfiles.id, id), companyScope(regulationProfiles.companyId, ctx.user.companyId))).limit(1))[0];
      if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Profil introuvable." });
      await db.update(regulationProfiles).set(values).where(eq(regulationProfiles.id, id));
    } else {
      const result = await db.insert(regulationProfiles).values({ ...values, companyId: ctx.user.companyId! });
      id = Number((result as unknown as Array<{ insertId: number }>)[0]?.insertId);
    }
    await db.insert(auditLogs).values({ companyId: ctx.user.companyId!, actorUserId: ctx.user.id, action: input.id ? "Modification" : "Création", entityType: "Profil réglementaire", entityId: String(id), detail: values.name });
    return { id };
  }),

  removeProfile: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    if (!can(ctx.user.role, "catalog.manage", ctx.user.permissions)) throw new TRPCError({ code: "FORBIDDEN", message: "Action non autorisée pour votre rôle." });
    const db = await requireDb();
    const [used] = await db.select({ count: sql<number>`count(*)` }).from(products).where(and(companyScope(products.companyId, ctx.user.companyId), eq(products.regulationProfileId, input.id)));
    if (Number(used?.count ?? 0) > 0) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${used!.count} produit(s) utilisent ce profil : retirez-le d’abord de leur fiche.` });
    await db.delete(regulationProfiles).where(and(eq(regulationProfiles.id, input.id), companyScope(regulationProfiles.companyId, ctx.user.companyId)));
    return { success: true };
  }),

  /** Autorisations de l'entreprise ou d'un client ; sans client : tous les documents clients, avec le nom du client. */
  list: protectedProcedure.input(z.object({ holder: z.enum(["company", "customer"]), customerId: z.number().int().positive().optional() })).query(async ({ ctx, input }) => {
    const db = await requireDb();
    const columns = { id: authorizations.id, holder: authorizations.holder, customerId: authorizations.customerId, customerName: customers.name, type: authorizations.type, number: authorizations.number, issuer: authorizations.issuer, issuedAt: authorizations.issuedAt, validUntil: authorizations.validUntil, holderName: authorizations.holderName, details: authorizations.details, scanUrl: authorizations.scanUrl, scanName: authorizations.scanName, notes: authorizations.notes, createdAt: authorizations.createdAt };
    return db.select(columns).from(authorizations).leftJoin(customers, eq(customers.id, authorizations.customerId))
      .where(and(companyScope(authorizations.companyId, ctx.user.companyId), eq(authorizations.holder, input.holder), ...(input.customerId ? [eq(authorizations.customerId, input.customerId)] : [])))
      .orderBy(asc(authorizations.type), desc(authorizations.validUntil)).limit(1000);
  }),

  /** Alertes : autorisations de l'entreprise manquantes, expirées ou à renouveler (60 puis 30 jours). */
  summary: protectedProcedure.query(async ({ ctx }) => {
    const db = await requireDb();
    const enabled = await regulatedEnabled(db, ctx.user.companyId);
    if (!enabled) return { enabled, requiredTypes: [] as string[], missingCompanyTypes: [] as string[], missing: [] as Array<{ type: string; profiles: string[]; productCount: number; operations: string }>, expiringSoon: [] as Array<{ id: number; type: string; number: string; validUntil: string | null; urgent: boolean }>, alertDays: AUTHORIZATION_ALERT_DAYS };
    const [profileRows, companyRows, counts] = await Promise.all([
      db.select().from(regulationProfiles).where(companyScope(regulationProfiles.companyId, ctx.user.companyId)),
      db.select().from(authorizations).where(and(companyScope(authorizations.companyId, ctx.user.companyId), eq(authorizations.holder, "company"))),
      db.select({ profileId: products.regulationProfileId, count: sql<number>`count(*)` }).from(products).where(and(companyScope(products.companyId, ctx.user.companyId), isNotNull(products.regulationProfileId))).groupBy(products.regulationProfileId),
    ]);
    const today = todayIso();
    const requiredTypes = Array.from(new Map(profileRows.filter(row => row.companyAuthorizationScope !== "none" && row.companyAuthorizationType).map(row => [authorizationKey(row.companyAuthorizationType), row.companyAuthorizationType!])).values());
    const current = requiredTypes.map(type => ({ type, record: bestAuthorization([type], companyRows, today) }));
    const limit = addDaysIso(today, AUTHORIZATION_ALERT_DAYS);
    const urgentLimit = addDaysIso(today, AUTHORIZATION_URGENT_DAYS);
    return {
      enabled,
      requiredTypes,
      missingCompanyTypes: current.filter(item => !item.record).map(item => item.type),
      // Détail par autorisation manquante : profils concernés, produits bloqués et opérations (vente, achat).
      missing: current.filter(item => !item.record).map(item => {
        const profiles = profileRows.filter(row => row.companyAuthorizationScope !== "none" && row.companyAuthorizationType && authorizationKey(row.companyAuthorizationType) === authorizationKey(item.type));
        const productCount = profiles.reduce((sum, row) => sum + Number(counts.find(count => count.profileId === row.id)?.count ?? 0), 0);
        const sale = profiles.some(row => row.companyAuthorizationScope === "sale" || row.companyAuthorizationScope === "both");
        const purchase = profiles.some(row => row.companyAuthorizationScope === "purchase" || row.companyAuthorizationScope === "both");
        return { type: item.type, profiles: profiles.map(row => row.name), productCount, operations: sale && purchase ? "la vente et l’achat" : sale ? "la vente" : "l’achat" };
      }),
      // Seule l'autorisation en vigueur compte : un renouvellement déjà enregistré fait disparaître l'alerte.
      expiringSoon: current.filter(item => item.record?.validUntil && item.record.validUntil <= limit).map(item => ({ id: item.record!.id, type: item.type, number: item.record!.number, validUntil: item.record!.validUntil, urgent: item.record!.validUntil! <= urgentLimit })),
      alertDays: AUTHORIZATION_ALERT_DAYS,
    };
  }),

  /** Scan ou photo d'un document (PDF, JPEG, PNG, WEBP ; 5 Mo). Rattaché ensuite par save ou à la vente. */
  uploadScan: protectedProcedure.input(z.object({ dataUrl: z.string().min(30).max(7_000_000), filename: z.string().trim().min(1).max(180) })).mutation(async ({ ctx, input }) => {
    if (!ctx.user.companyId) throw new TRPCError({ code: "FORBIDDEN", message: "Entreprise introuvable." });
    const match = input.dataUrl.match(/^data:(application\/pdf|image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) throw new TRPCError({ code: "BAD_REQUEST", message: "Le scan doit être un PDF ou une photo (JPEG, PNG, WEBP)." });
    const buffer = Buffer.from(match[2]!, "base64");
    if (buffer.byteLength > AUTHORIZATION_SCAN_MAX_BYTES) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "Le scan ne doit pas dépasser 5 Mo." });
    const { url } = await storagePut(`company/${ctx.user.companyId}/authorizations/${randomUUID().replace(/-/g, "")}.${SCAN_TYPES[match[1]!]}`, buffer, match[1]!);
    return { url, filename: input.filename };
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
    const values = { ...documentValues(input), ...scanValues(input, ctx.user.companyId) };
    if (values.issuedAt && values.validUntil && values.validUntil < values.issuedAt) throw new TRPCError({ code: "BAD_REQUEST", message: "La date de fin précède la date de délivrance." });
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

  /**
   * Registre réglementaire : sorties (ventes encaissées, avec le document de l'acheteur et les numéros de série) et
   * entrées (réceptions, entrées manuelles, avec l'autorisation de l'entreprise en vigueur ce jour-là).
   */
  register: protectedProcedure.input(z.object({ from: z.string().refine(isValidAuthorizationDate), to: z.string().refine(isValidAuthorizationDate), profileId: z.number().int().positive().optional() })).query(async ({ ctx, input }) => {
    if (!can(ctx.user.role, "sales.view", ctx.user.permissions) || !can(ctx.user.role, "stock.view", ctx.user.permissions)) throw new TRPCError({ code: "FORBIDDEN", message: "Action non autorisée pour votre rôle." });
    const db = await requireDb();
    const start = new Date(`${input.from}T00:00:00`);
    const end = new Date(`${input.to}T23:59:59`);
    const profileFilter = input.profileId ? eq(products.regulationProfileId, input.profileId) : isNotNull(products.regulationProfileId);
    const [exits, entries, profileRows, companyRows] = await Promise.all([
      db.select({ date: sales.createdAt, saleId: sales.id, reference: sales.invoiceNumber, productName: saleItems.productName, productReference: products.reference, unit: products.unit, quantity: saleItems.quantity, serialsJson: saleItems.serialsJson, profileId: products.regulationProfileId, customerName: customers.name, customerPhone: customers.phone, authorizationsJson: sales.authorizationsJson, sellerName: users.name, warehouseName: warehouses.name })
        .from(saleItems).innerJoin(sales, eq(sales.id, saleItems.saleId)).innerJoin(products, eq(products.id, saleItems.productId))
        .leftJoin(customers, eq(customers.id, sales.customerId)).leftJoin(users, eq(users.id, sales.sellerUserId)).leftJoin(warehouses, eq(warehouses.id, sales.warehouseId))
        .where(and(companyScope(sales.companyId, ctx.user.companyId), companyScope(products.companyId, ctx.user.companyId), profileFilter, ne(sales.channel, "quote"), notInArray(sales.status, ["draft", "void"]), gte(sales.createdAt, start), lte(sales.createdAt, end)))
        .orderBy(desc(sales.createdAt)).limit(3000),
      db.select({ date: stockMovements.occurredAt, reason: stockMovements.reason, productName: products.name, productReference: products.reference, unit: products.unit, quantity: stockMovements.quantity, profileId: products.regulationProfileId, supplierName: suppliers.name, warehouseName: warehouses.name, userName: users.name })
        .from(stockMovements).innerJoin(products, eq(products.id, stockMovements.productId)).leftJoin(suppliers, eq(suppliers.id, stockMovements.supplierId)).leftJoin(warehouses, eq(warehouses.id, stockMovements.warehouseId)).leftJoin(users, eq(users.id, stockMovements.createdByUserId))
        .where(and(companyScope(stockMovements.companyId, ctx.user.companyId), companyScope(products.companyId, ctx.user.companyId), profileFilter, eq(stockMovements.type, "entry"), gte(stockMovements.occurredAt, start), lte(stockMovements.occurredAt, end)))
        .orderBy(desc(stockMovements.occurredAt)).limit(3000),
      db.select().from(regulationProfiles).where(companyScope(regulationProfiles.companyId, ctx.user.companyId)),
      db.select().from(authorizations).where(and(companyScope(authorizations.companyId, ctx.user.companyId), eq(authorizations.holder, "company"))),
    ]);
    const profileName = (id: number | null) => profileRows.find(row => row.id === id)?.name ?? "";
    // Autorisation de l'entreprise en vigueur à la date de l'opération.
    const companyAuthorizationAt = (profileId: number | null, date: Date) => {
      const profile = profileRows.find(row => row.id === profileId);
      if (!profile?.companyAuthorizationType) return null;
      const day = date.toISOString().slice(0, 10);
      const record = companyRows.filter(row => authorizationKey(row.type) === authorizationKey(profile.companyAuthorizationType) && (!row.issuedAt || row.issuedAt <= day) && isAuthorizationValid(row, day)).sort((left, right) => (right.validUntil ?? "9999").localeCompare(left.validUntil ?? "9999"))[0];
      return record ? `${record.type} n° ${record.number}` : null;
    };
    // Scan actuel du document (il a pu être joint après la vente, depuis la fiche du client).
    const documentIds = Array.from(new Set(exits.flatMap(row => parseSaleAuthorizations(row.authorizationsJson).map(item => item.authorizationId).filter((id): id is number => typeof id === "number"))));
    const scans = new Map((documentIds.length ? await db.select({ id: authorizations.id, scanUrl: authorizations.scanUrl }).from(authorizations).where(and(companyScope(authorizations.companyId, ctx.user.companyId), inArray(authorizations.id, documentIds))) : []).map(row => [row.id, row.scanUrl]));
    const withScan = (item: SaleAuthorization): SaleAuthorization => ({ ...item, scanUrl: (item.authorizationId ? scans.get(item.authorizationId) : undefined) ?? item.scanUrl ?? null });
    const parseSerials = (json: string | null) => { try { const value = json ? JSON.parse(json) : []; return Array.isArray(value) ? value.map(String) : []; } catch { return []; } };
    return [
      ...exits.map(row => ({ direction: "exit" as const, date: row.date, reference: row.reference, saleId: row.saleId, profile: profileName(row.profileId), productName: row.productName, productReference: row.productReference, unit: row.unit, quantity: row.quantity, serialNumbers: parseSerials(row.serialsJson), party: row.customerName ?? "", partyPhone: row.customerPhone ?? null, documents: parseSaleAuthorizations(row.authorizationsJson).map(withScan).filter(item => !item.profile || item.profile === profileName(row.profileId)), companyAuthorization: companyAuthorizationAt(row.profileId, row.date), userName: row.sellerName ?? "", warehouseName: row.warehouseName ?? "" })),
      ...entries.map(row => ({ direction: "entry" as const, date: row.date, reference: row.reason, saleId: null, profile: profileName(row.profileId), productName: row.productName, productReference: row.productReference, unit: row.unit, quantity: row.quantity, serialNumbers: [] as string[], party: row.supplierName ?? "", partyPhone: null, documents: [] as SaleAuthorization[], companyAuthorization: companyAuthorizationAt(row.profileId, row.date), userName: row.userName ?? "", warehouseName: row.warehouseName ?? "" })),
    ].sort((left, right) => new Date(right.date).getTime() - new Date(left.date).getTime());
  }),
});
