import { convertProductToVariants, variantConversionInput } from "./variantConversion";
import { moneyLabel } from "./moneyLabel";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, gt, inArray, isNull, like, lte, ne, not, or, sql } from "drizzle-orm";
import { randomUUID } from "crypto";
import { z } from "zod";
import {
  auditLogs,
  adminFallbackPasswords,
  companies,
  agentPayments,
  customers,
  expenseBudgets,
  expenses,
  inventorySessions,
  productCategories,
  productModels,
  productUnits,
  products,
  productPriceTiers,
  remunerationProfiles,
  agents,
  purchaseOrderItems,
  productPackagings,
  authorizations,
  regulationProfiles,
  returnableContainers,
  purchaseOrders,
  saleCommissions,
  saleItems,
  paymentDueOccurrences,
  saleSettings,
  sales,
  sellerCredentials,
  stockAlerts,
  stockLots,
  stockMovements,
  suppliers,
  warehouses,
  warehouseStocks,
  sellerWarehouseAssignments,
  salesAgentWarehouseAssignments,
  userDashboardPreferences,
  userSessions,
  users,
  customRoles,
  productSerials,
  companySubscriptions,
  subscriptionPlans,
} from "../drizzle/schema";
import {
  getDb,
  listAuditLogs,
  listMovements,
  listProducts,
  listSuppliers,
  listUsers,
} from "./db";
import { resultingStock, signedMovementQuantity } from "./stockRules";
import { calculateCommercialTotals } from "./commercialTotals";
import { MAX_CENTS, MAX_QUANTITY } from "./numericLimits";
import { isIsoDateOnly, weightedAverageCost } from "./lotRules";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, permissionProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";
import { commerceRouter } from "./routers/commerce";
import { assertUpdateAllowed, duplicateOptionsInput, missingFields, planCreation, splitDuplicateOptions } from "./partyDuplicates";
import { inventoryRouter } from "./routers/inventory";
import { loadPayrollOverview, payrollRouter } from "./routers/payroll";
import { supplierBillsRouter, syncBillForPurchaseOrder } from "./routers/supplierBills";
import { duplicatesRouter } from "./routers/duplicates";
import { expiryRouter } from "./routers/expiry";
import { assertPurchaseAuthorizations, authorizationsRouter } from "./routers/authorizations";
import { containersRouter, recordPurchaseContainers } from "./routers/containers";
import { productionRouter } from "./routers/production";
import { customerCreditRouter } from "./routers/customerCredit";
import { installmentsRouter } from "./routers/installments";
import { customerOrdersRouter } from "./routers/customerOrders";
import { deliveryRunsRouter } from "./routers/deliveryRuns";
import { profitabilityRouter } from "./routers/profitability";
import { customerRemindersRouter } from "./routers/customerReminders";
import { promotionsRouter } from "./routers/promotions";
import { changeVouchersRouter } from "./routers/changeVouchers";
import { attendanceRouter } from "./routers/attendance";
import { staffContractsRouter } from "./routers/staffContracts";
import { customerPortalRouter } from "./routers/customerPortal";
import { notificationsRouter } from "./routers/notifications";
import { productModelsRouter } from "./routers/productModels";
import { serialsRouter } from "./routers/serials";
import { packagingsRouter } from "./routers/packagings";
import { packagingPrices } from "@shared/packaging";
import { formatQuantity, quantityError, quantitySchema, roundQty, signedQuantitySchema } from "@shared/quantity";
import { assertBarcodeAvailable, checkedBarcode } from "./barcodes";
import { DEFAULT_EXPIRY_ALERT_DAYS, MAX_EXPIRY_ALERT_DAYS } from "@shared/expiry";
import { ATTRIBUTE_TYPES, availableProductTypes, MAX_CATEGORY_ATTRIBUTES, normalizeCategoryAttributes, parseEnabledProductTypes, PRODUCT_TYPE_LABELS, PRODUCT_TYPES, serializeEnabledProductTypes, OPTIONAL_PRODUCT_TYPES, type ProductType } from "@shared/productTypes";
import { assertStockTracked, validatedProductAttributes } from "./productProfiles";
import { treasuryRouter } from "./routers/treasury";
import { financeRouter } from "./routers/finance";
import { teamPhotosRouter } from "./routers/teamPhotos";
import { myEarningsRouter } from "./routers/myEarnings";
import { sellerSpaceRouter } from "./routers/sellerSpace";
import { printingSettingsRouter } from "./routers/printingSettings";
import { vatRatesRouter } from "./routers/vatRates";
import { sellerDiscountPermissionsRouter } from "./routers/sellerDiscountPermissions";
import { warehousesRouter } from "./routers/warehouses";
import { stockTransfersRouter } from "./routers/stockTransfers";
import { supportRouter } from "./routers/support";
import { platformRouter } from "./routers/platform";
import { syncHealthRouter } from "./routers/syncHealth";
import { paymentDuesRouter } from "./routers/paymentDues";
import { subscriptionBillingRouter } from "./routers/subscriptionBilling";
import { accountingRouter } from "./routers/accounting";
import { PRODUCT_BLOCK_LABELS, deleteProductsInTx, productHistoryBlocks, resetTraceMovement } from "./productDeletion";
import { BULK_DELETE_CONFIRMATION, hasBulkDeleteConfirmation, normalizeBulkDeleteIds, type BulkDeleteResource } from "./bulkDeleteRules";

const STANDARD_AUTH_SESSION_MS = 24 * 60 * 60 * 1000;
const REMEMBERED_AUTH_SESSION_MS = 30 * 24 * 60 * 60 * 1000;

function sessionDeviceLabel(userAgent: string | undefined) {
  const agent = userAgent ?? "";
  if (/android/i.test(agent)) return "Appareil Android";
  if (/iPhone|iPad|iPod/i.test(agent)) return "Appareil Apple";
  if (/Windows/i.test(agent)) return "Ordinateur Windows";
  if (/Macintosh|Mac OS X/i.test(agent)) return "Ordinateur Mac";
  if (/Linux/i.test(agent)) return "Ordinateur Linux";
  return "Appareil inconnu";
}

function requestIdentity(req: { ip?: string; headers: Record<string, unknown> }) {
  // Ne jamais accepter directement X-Forwarded-For fourni par le navigateur :
  // Express renseigne req.ip selon la configuration du proxy de confiance.
  return req.ip || "unknown";
}

function assertLoginRateLimit(req: { ip?: string; headers: Record<string, unknown> }, email: string) {
  const identity = requestIdentity(req);
  const normalizedEmail = email.trim().toLowerCase();
  if (!consumeRateLimit(`auth:ip:${identity}`, 30, 15 * 60 * 1000) || !consumeRateLimit(`auth:account:${identity}:${normalizedEmail}`, 10, 15 * 60 * 1000)) {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Trop de tentatives. Réessayez plus tard." });
  }
}

function legacyAdminFallbackEnabled() {
  return !ENV.isProduction && process.env.ALLOW_LEGACY_ADMIN_FALLBACK === "true";
}

import { backupRouter } from "./routers/backups";
import { posTicketsRouter } from "./routers/posTickets";
import { customRolesRouter } from "./routers/customRoles";
import { depotSpaceRouter } from "./routers/depotSpace";
import { cashierSpaceRouter } from "./routers/cashierSpace";
import { agentSpaceRouter } from "./routers/agentSpace";
import { transactionsRouter } from "./routers/transactions";
import { expensesRouter } from "./routers/expenses";
import { documentsRouter } from "./routers/documents";
import { agentPaymentExpenseRows, budgetComparison, expenseBreakdownByCategory, monthlyExpenseTotalCents, operatingNetProfitCents } from "./expenseRules";
import { sdk } from "./_core/sdk";
import { ENV } from "./_core/env";
import { matchesAdminFallbackCredentials } from "./adminFallbackAuth";
import { COMPANY_CODE_PATTERN, availableCompanyCode, ensureCompanyLoginCode, normalizeCompanyCode, resolveLoginAccount, suggestCompanyCode } from "./companyLogin";
import { hashPassword, verifyPassword } from "./passwords";
import { categoryCanBeRemoved } from "./categoryRules";
import { resolveCatalogReferences } from "./catalogReferenceRules";
import { assertProductTypeAllowed, hidesPurchaseCosts, resolveCatalogRefs, syncStockAlert } from "./catalogHelpers";
import { assertSellerSensitiveAction } from "./sellerActionRules";
import { companyScope } from "./companyScope";
import { consumeRateLimit } from "./rateLimit";
import { receiveSerials } from "./serials";
import { MAX_SERIAL_LENGTH, MAX_SERIALS_PER_OPERATION } from "@shared/serials";
import { creditLot, creditWarehouseStock, debitWarehouseStock, getDefaultWarehouse, getScopedWarehouse, warehouseLowStock, warehouseStockQuantity } from "./warehouseStock";
import { assertSellerWarehouseAccess, assignedWarehouseIds } from "./sellerWarehouseAccess";
import { normalizeAuthEmail } from "./authEmail";
import { consumePasswordResetToken, issuePasswordResetToken, PASSWORD_RESET_TOKEN_PATTERN } from "./authTokens";
import { emailVerificationRouter } from "./routers/emailVerification";
import { appUrl, accountMailerConfigured, mailerConfigured, sendMail } from "./mailer";
import { can, ROLES, ROLE_LABELS, type Role } from "@shared/permissions";
import { roleChangeRefusal } from "./userRoleRules";
import { findPasswordHash, storePasswordHash } from "./userPasswordStorage";
import { assertSubscriptionQuota } from "./subscriptionQuotas";
import { COUNTRY_CODES, DEFAULT_COUNTRY, countryProfile } from "@shared/countries";
import { assertModuleAllowed } from "./subscriptionPlan";
import { TRIAL_DAYS, TRIAL_PLAN_CODE, type PlanModuleId } from "@shared/plans";
import { productImagesRouter } from "./routers/productImages";
import { isReceivableInvoice } from "@shared/saleReceivables";

const productInput = z.object({
  reference: z.string().trim().min(2).max(80),
  name: z.string().trim().min(2).max(200),
  description: z.string().trim().max(2000).nullable(),
  category: z.string().trim().min(2).max(100),
  unit: z.string().trim().min(1).max(30),
  categoryId: z.number().int().positive().optional(),
  unitId: z.number().int().positive().optional(),
  purchasePriceCents: z.number().int().min(0),
  retailPriceCents: z.number().int().min(0),
  wholesalePriceCents: z.number().int().min(0),
  quantity: quantitySchema({ min: "zero" }),
  minimumQuantity: quantitySchema({ min: "zero" }),
  /** Vente au poids ou à la mesure : quantités décimales (2,5 kg, 1,75 m). */
  decimalQuantities: z.boolean().optional(),
  /** Produit réglementé : profil d'autorisations (null = vente et achat libres). */
  regulationProfileId: z.number().int().positive().nullable().optional(),
  containerId: z.number().int().positive().nullable().optional(),
  containerQuantity: z.number().int().min(1).max(1000).optional(),
  /** Taux personnalisé facultatif en points de base (jusqu’à 100 %). */
  vatRateBasisPoints: z.number().int().min(0).max(10_000).nullable().optional(),
  warehouseId: z.number().int().positive().optional(),
  supplierId: z.number().int().positive().nullable(),
  priceTiers: z.array(z.object({ minQuantity: z.number().int().min(2), unitPriceCents: z.number().int().min(0) })).max(12).default([]),
  retailPriceTiers: z.array(z.object({ minQuantity: z.number().int().min(2), unitPriceCents: z.number().int().min(0) })).max(12).default([]),
  wholesalePriceTiers: z.array(z.object({ minQuantity: z.number().int().min(2), unitPriceCents: z.number().int().min(0) })).max(12).default([]),
  productType: z.enum(PRODUCT_TYPES).default("standard"),
  /** Valeurs des caractéristiques de la catégorie (identifiant → valeur). */
  attributes: z.record(z.string().max(40), z.string().max(200)).optional(),
  /** Création d'un produit suivi par lot avec un stock initial : lot de ce stock. */
  initialLot: z.object({ lotNumber: z.string().trim().min(1).max(80), expiryDate: z.string().refine(isIsoDateOnly, "Date de péremption invalide.") }).optional(),
  /** Profil « numéro de série » : garantie en mois (0 = aucune) et numéros du stock initial. */
  warrantyMonths: z.number().int().min(0).max(240).nullable().optional(),
  /** Code-barres du fabricant ou interne (lu en caisse comme la référence). */
  barcode: z.string().max(80).nullable().optional(),
  initialSerials: z.array(z.string().max(MAX_SERIAL_LENGTH)).max(MAX_SERIALS_PER_OPERATION).optional(),
}).superRefine((input, ctx) => { if (input.decimalQuantities && input.productType === "serial") ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["decimalQuantities"], message: "Un produit à numéros de série se compte à l'unité : la vente au poids ou à la mesure n'est pas possible." }); for (const field of ["quantity", "minimumQuantity"] as const) { const invalid = quantityError({ decimalQuantities: input.decimalQuantities }, input[field]); if (invalid) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: field === "quantity" ? invalid.replace("Ce produit", "Le stock de ce produit") : "Le seuil d'alerte doit être un nombre entier pour un produit compté à l'unité." }); } for (const [label, tiers] of [["détail", input.retailPriceTiers.length ? input.retailPriceTiers : input.priceTiers], ["grossiste", input.wholesalePriceTiers]] as const) { const seen = new Set<number>(); for (const tier of tiers) { if (seen.has(tier.minQuantity)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Chaque seuil ${label} doit être unique.` }); seen.add(tier.minQuantity); } } });

/** Entrepôt d'un bon de commande (les bons historiques sans entrepôt relèvent de l'entrepôt principal) ; vérifie l'accès. */
async function assertPurchaseOrderWarehouse(db: any, user: Parameters<typeof assertSellerWarehouseAccess>[1], order: { warehouseId: number | null }) {
  const warehouseId = order.warehouseId ?? (await getDefaultWarehouse(db, user.companyId)).id;
  return assertSellerWarehouseAccess(db, user, warehouseId);
}

/** Filtre SQL des bons visibles : un entrepôt précis, ou tous ceux attribués à l'utilisateur. */
async function purchaseOrderWarehouseScope(db: any, user: Parameters<typeof assertSellerWarehouseAccess>[1], warehouseId?: number) {
  const [defaultWarehouse, allowed, rows] = await Promise.all([
    // Entreprise sans entrepôt configuré : aucun rattachement par défaut.
    getDefaultWarehouse(db, user.companyId).catch(() => null),
    assignedWarehouseIds(db, user) as Promise<number[] | null>,
    db.select({ id: warehouses.id, name: warehouses.name, code: warehouses.code }).from(warehouses).where(companyScope(warehouses.companyId, user.companyId)) as Promise<Array<{ id: number; name: string; code: string | null }>>,
  ]);
  if (warehouseId) await assertSellerWarehouseAccess(db, user, warehouseId);
  const visible = warehouseId ? [warehouseId] : allowed;
  const where = visible === null ? undefined : visible.length === 0 ? sql`false` : or(inArray(purchaseOrders.warehouseId, visible), defaultWarehouse && visible.includes(defaultWarehouse.id) ? isNull(purchaseOrders.warehouseId) : sql`false`);
  const warehouseOf = (id: number | null) => { const row = rows.find(item => item.id === (id ?? defaultWarehouse?.id)); return row ? { id: row.id, name: row.name, code: row.code } : null; };
  return { where, warehouseOf };
}

/** Le profil réglementaire choisi doit appartenir à l'entreprise. */
async function assertRegulationProfile(db: any, companyId: number | null, profileId: number | null | undefined) {
  if (!profileId) return;
  const row = (await db.select({ id: regulationProfiles.id }).from(regulationProfiles).where(and(eq(regulationProfiles.id, profileId), companyScope(regulationProfiles.companyId, companyId))).limit(1))[0];
  if (!row) throw new TRPCError({ code: "BAD_REQUEST", message: "Profil réglementaire introuvable." });
}

async function assertContainer(db: any, companyId: number | null, containerId: number | null | undefined) {
  if (!containerId) return;
  const row = (await db.select({ id: returnableContainers.id }).from(returnableContainers).where(and(eq(returnableContainers.id, containerId), companyScope(returnableContainers.companyId, companyId))).limit(1))[0];
  if (!row) throw new TRPCError({ code: "BAD_REQUEST", message: "Emballage consigné introuvable." });
}

function isDuplicateKeyError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; errno?: unknown; cause?: { code?: unknown; errno?: unknown } };
  return candidate.code === "ER_DUP_ENTRY" || candidate.errno === 1062 || candidate.cause?.code === "ER_DUP_ENTRY" || candidate.cause?.errno === 1062;
}

async function assertProductReferenceAvailable(db: any, companyId: number, reference: string, exceptProductId?: number) {
  const conditions = [eq(products.companyId, companyId), eq(products.reference, reference)];
  if (exceptProductId !== undefined) conditions.push(ne(products.id, exceptProductId));
  const existing = (await db.select({ id: products.id }).from(products).where(and(...conditions)).limit(1))[0];
  if (existing) throw new TRPCError({ code: "CONFLICT", message: "Cette référence produit existe déjà dans cette entreprise." });
}

const supplierInput = z.object({
  name: z.string().trim().min(2).max(160),
  otherReference: z.string().trim().max(80).regex(/^[A-Za-z0-9]*$/, "La référence doit être alphanumérique.").nullable(),
  address: z.string().trim().max(1000).nullable(),
  email: z.string().trim().email().max(320).nullable(),
  phone: z.string().trim().max(50).nullable(),
  taxNumber: z.string().trim().max(100).nullable(),
  notes: z.string().trim().max(2000).nullable(),
  /** Délai de paiement habituel en jours (0 = comptant). */
  paymentTermsDays: z.number().int().min(0).max(365).optional(),
});
const categoryAttributeInput = z.object({ id: z.string().trim().min(1).max(40), label: z.string().max(80), type: z.enum(ATTRIBUTE_TYPES), options: z.array(z.string().max(80)).max(50).optional(), required: z.boolean().optional(), showOnInvoice: z.boolean().optional() });
const categoryInput = z.object({ name: z.string().trim().min(2).max(100), attributes: z.array(categoryAttributeInput).max(MAX_CATEGORY_ATTRIBUTES).optional(), /** NULL = délai de l'entreprise. */ expiryAlertDays: z.number().int().min(0).max(MAX_EXPIRY_ALERT_DAYS).nullable().optional() });
function checkedCategoryAttributes(attributes: z.infer<typeof categoryAttributeInput>[] | undefined) {
  if (attributes === undefined) return undefined;
  try { const normalized = normalizeCategoryAttributes(attributes); return normalized.length ? normalized : null; } catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Caractéristiques invalides." }); }
}
/** Ajoute le profil du produit aux lignes de commande (lot et péremption obligatoires à la réception). */
async function withProductTypes<T extends { productId: number }>(db: any, companyId: number | null, rows: T[]): Promise<Array<T & { productType: ProductType }>> {
  const ids = Array.from(new Set(rows.map(row => row.productId)));
  const types = ids.length ? ((await db.select({ id: products.id, productType: products.productType }).from(products).where(and(inArray(products.id, ids), companyScope(products.companyId, companyId)))) ?? []) as Array<{ id: number; productType?: ProductType }> : [];
  return rows.map(row => ({ ...row, productType: types.find(type => type.id === row.productId)?.productType ?? "standard" }));
}
const unitInput = z.object({ name: z.string().trim().min(1).max(30).regex(/^[A-Za-zÀ-ÖØ-öø-ÿ0-9\s'-]+$/, "Caractères non autorisés") });

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

async function createAudit(
  actorUserId: number,
  action: string,
  entityType: string,
  entityId: string | number | null,
  detail: string,
) {
  const db = await requireDb();
  const actor = (await db.select({ companyId: users.companyId }).from(users).where(eq(users.id, actorUserId)).limit(1))[0];
  if (!actor || actor.companyId == null) throw new TRPCError({ code: "FORBIDDEN", message: "Aucune entreprise active n’est associée à cet acteur." });
  await db.insert(auditLogs).values({
    companyId: actor.companyId,
    actorUserId,
    action,
    entityType,
    entityId: entityId === null ? null : String(entityId),
    detail,
  });
}

const bulkDeleteSelectionInput = z.object({
  resource: z.enum(["products", "suppliers", "customers"]),
  ids: z.array(z.number().int().positive()).min(1).max(5000),
});

type BulkDeleteCandidate = { id: number; label: string };

async function inspectBulkDeleteSelection(db: any, companyId: number | null, resource: BulkDeleteResource, rawIds: number[]) {
  const ids = normalizeBulkDeleteIds(rawIds);
  if (resource === "products") {
    const rows: Array<{ id: number; reference: string; name: string }> = [];
    for (let index = 0; index < ids.length; index += 1000) rows.push(...await db.select({ id: products.id, reference: products.reference, name: products.name }).from(products).where(and(inArray(products.id, ids.slice(index, index + 1000)), companyScope(products.companyId, companyId))));
    const blocks = await productHistoryBlocks(db, companyId, rows.map(row => row.id));
    const found = new Set(rows.map(row => row.id));
    const candidates: BulkDeleteCandidate[] = rows.map(row => ({ id: row.id, label: `${row.reference} — ${row.name}` }));
    return { resource, requestedCount: ids.length, eligible: candidates.filter(candidate => !blocks.has(candidate.id)), blocked: candidates.filter(candidate => blocks.has(candidate.id)).map(candidate => ({ ...candidate, reason: `Ce produit ${PRODUCT_BLOCK_LABELS[blocks.get(candidate.id)!]}.` })), missingIds: ids.filter(id => !found.has(id)) };
  }
  if (resource === "suppliers") {
    const rows = await db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(and(inArray(suppliers.id, ids), companyScope(suppliers.companyId, companyId)));
    const found = new Set(rows.map((row: any) => row.id));
    const foundIds = rows.map((row: any) => row.id);
    const [productLinks, orderLinks] = foundIds.length ? await Promise.all([
      db.select({ supplierId: products.supplierId }).from(products).where(and(inArray(products.supplierId, foundIds), companyScope(products.companyId, companyId))),
      db.select({ supplierId: purchaseOrders.supplierId }).from(purchaseOrders).where(and(inArray(purchaseOrders.supplierId, foundIds), companyScope(purchaseOrders.companyId, companyId))),
    ]) : [[], []];
    const linkedProducts = new Set(productLinks.map((row: any) => row.supplierId));
    const linkedOrders = new Set(orderLinks.map((row: any) => row.supplierId));
    const candidates: BulkDeleteCandidate[] = rows.map((row: any) => ({ id: row.id, label: row.name }));
    const reasonFor = (id: number) => linkedProducts.has(id) ? "Ce fournisseur est encore rattaché à des produits." : linkedOrders.has(id) ? "Ce fournisseur possède un historique de bons de commande." : null;
    return { resource, requestedCount: ids.length, eligible: candidates.filter(candidate => !reasonFor(candidate.id)), blocked: candidates.filter(candidate => reasonFor(candidate.id)).map(candidate => ({ ...candidate, reason: reasonFor(candidate.id)! })), missingIds: ids.filter(id => !found.has(id)) };
  }
  const rows = await db.select({ id: customers.id, name: customers.name }).from(customers).where(and(inArray(customers.id, ids), companyScope(customers.companyId, companyId)));
  const found = new Set(rows.map((row: any) => row.id));
  const salesRows = rows.length ? await db.select({ customerId: sales.customerId }).from(sales).where(and(inArray(sales.customerId, rows.map((row: any) => row.id)), companyScope(sales.companyId, companyId))) : [];
  const protectedIds = new Set(salesRows.map((sale: any) => sale.customerId));
  const candidates: BulkDeleteCandidate[] = rows.map((row: any) => ({ id: row.id, label: row.name }));
  return { resource, requestedCount: ids.length, eligible: candidates.filter(candidate => !protectedIds.has(candidate.id)), blocked: candidates.filter(candidate => protectedIds.has(candidate.id)).map(candidate => ({ ...candidate, reason: "Ce client est lié à un historique de documents commerciaux." })), missingIds: ids.filter(id => !found.has(id)) };
}


export const appRouter = router({
  platform: platformRouter,
  syncHealth: syncHealthRouter,
  printingSettings: printingSettingsRouter,
  vatRates: vatRatesRouter,
  sellerDiscountPermissions: sellerDiscountPermissionsRouter,
  warehouses: warehousesRouter,
  stockTransfers: stockTransfersRouter,
  system: systemRouter,
  commerce: commerceRouter,
  inventory: inventoryRouter,
  payroll: payrollRouter,
  supplierBills: supplierBillsRouter,
  duplicates: duplicatesRouter,
  expiry: expiryRouter,
  authorizations: authorizationsRouter,
  containers: containersRouter,
  production: productionRouter,
  customerCredit: customerCreditRouter,
  installments: installmentsRouter,
  customerOrders: customerOrdersRouter,
  deliveryRuns: deliveryRunsRouter,
  profitability: profitabilityRouter,
  customerReminders: customerRemindersRouter,
  promotions: promotionsRouter,
  changeVouchers: changeVouchersRouter,
  attendance: attendanceRouter,
  staffContracts: staffContractsRouter,
  customerPortal: customerPortalRouter,
  notifications: notificationsRouter,
  productModels: productModelsRouter,
  serials: serialsRouter,
  packagings: packagingsRouter,
  treasury: treasuryRouter,
  finance: financeRouter,
  teamPhotos: teamPhotosRouter,
  myEarnings: myEarningsRouter,
  sellerSpace: sellerSpaceRouter,
  backups: backupRouter,
  transactions: transactionsRouter,
  expenses: expensesRouter,
  documents: documentsRouter,
  emailVerification: emailVerificationRouter,
  agentSpace: agentSpaceRouter,
  cashierSpace: cashierSpaceRouter,
  depotSpace: depotSpaceRouter,
  customRoles: customRolesRouter,
  posTickets: posTicketsRouter,
  companyLogin: router({
    /** Code entreprise à saisir à la connexion (attribué s'il manque). */
    get: protectedProcedure.query(async ({ ctx }) => {
      if (!ctx.user.companyId) return { code: null };
      return { code: await ensureCompanyLoginCode(await requireDb(), ctx.user.companyId) };
    }),
    update: adminProcedure.input(z.object({ code: z.string().trim().min(3).max(40) })).mutation(async ({ ctx, input }) => {
      if (!ctx.user.companyId) throw new TRPCError({ code: "FORBIDDEN", message: "Aucune entreprise associée." });
      const code = normalizeCompanyCode(input.code);
      if (!COMPANY_CODE_PATTERN.test(code)) throw new TRPCError({ code: "BAD_REQUEST", message: "Le code doit contenir 3 à 20 lettres, chiffres ou tirets." });
      const db = await requireDb();
      const taken = (await db.select({ id: companies.id }).from(companies).where(eq(companies.loginCode, code)).limit(1))[0];
      if (taken && taken.id !== ctx.user.companyId) throw new TRPCError({ code: "CONFLICT", message: "Ce code est déjà utilisé par une autre entreprise." });
      await db.update(companies).set({ loginCode: code }).where(eq(companies.id, ctx.user.companyId));
      await createAudit(ctx.user.id, "Modification", "Entreprise", ctx.user.companyId, `Code entreprise de connexion : ${code}`);
      return { code };
    }),
  }),
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    requestPasswordReset: publicProcedure.input(z.object({ email: z.string().trim().email().max(320) })).mutation(async ({ ctx, input }) => {
      const normalizedEmail = normalizeAuthEmail(input.email);
      const identity = requestIdentity(ctx.req);
      if (!consumeRateLimit(`auth:reset:ip:${identity}`, 10, 60 * 60 * 1000) || !consumeRateLimit(`auth:reset:account:${normalizedEmail ?? "invalid"}`, 3, 60 * 60 * 1000)) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Trop de demandes. Réessayez plus tard." });
      }
      const db = await getDb();
      if (db && normalizedEmail && accountMailerConfigured()) {
        // Une même adresse peut avoir un compte dans plusieurs entreprises : un lien par entreprise.
        const accounts = await db.select({ id: users.id, email: users.email, companyName: companies.name, companyCode: companies.loginCode }).from(users).leftJoin(companies, eq(companies.id, users.companyId)).where(and(or(eq(users.emailNormalized, normalizedEmail), and(isNull(users.emailNormalized), sql`lower(trim(${users.email})) = ${normalizedEmail}`)), eq(users.active, true), inArray(users.role, ROLES))).limit(10);
        for (const account of accounts) {
          if (!account.email) continue;
          const token = await issuePasswordResetToken(db, account.id);
          const link = `${appUrl(ctx.req)}/reinitialiser-mot-de-passe?token=${encodeURIComponent(token)}`;
          const companyLine = account.companyName ? `Entreprise : ${account.companyName}${account.companyCode ? ` (code ${account.companyCode})` : ""}\n\n` : "";
          await sendMail({ to: account.email, subject: `Réinitialisation de votre mot de passe KasoCaisse${account.companyName ? ` — ${account.companyName}` : ""}`, text: `${companyLine}Pour choisir un nouveau mot de passe, ouvrez ce lien valable une heure : ${link}\n\nSi vous n'êtes pas à l'origine de cette demande, ignorez ce message.` });
        }
      }
      return { success: true } as const;
    }),
    resetPassword: publicProcedure.input(z.object({ token: z.string().regex(PASSWORD_RESET_TOKEN_PATTERN), password: z.string().min(10).max(256) })).mutation(async ({ ctx, input }) => {
      if (!consumeRateLimit(`auth:reset:consume:${requestIdentity(ctx.req)}`, 10, 60 * 60 * 1000)) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Trop de tentatives. Réessayez plus tard." });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Le service est temporairement indisponible." });
      const passwordHash = await hashPassword(input.password);
      const updated = await db.transaction(async (tx: any) => {
        const userId = await consumePasswordResetToken(tx, input.token);
        if (!userId) return false;
        const account = (await tx.select().from(users).where(and(eq(users.id, userId), eq(users.active, true), inArray(users.role, ROLES))).limit(1))[0];
        if (!account) return false;
        const credential = await findPasswordHash(tx, account);
        if (!credential) return false;
        await storePasswordHash(tx, account, passwordHash, account.role, userId);
        await tx.update(userSessions).set({ revokedAt: new Date() }).where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)));
        return true;
      });
      if (!updated) throw new TRPCError({ code: "BAD_REQUEST", message: "Ce lien est invalide, expiré ou déjà utilisé. Demandez-en un nouveau." });
      return { success: true } as const;
    }),
    logout: publicProcedure.mutation(async ({ ctx }) => {
      if (ctx.user?.sessionId && ctx.user.id > 0) {
        const db = await getDb();
        if (db) await db.update(userSessions).set({ revokedAt: new Date() }).where(and(eq(userSessions.id, ctx.user.sessionId), eq(userSessions.userId, ctx.user.id)));
      }
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
    localLogin: publicProcedure.input(z.object({ companyCode: z.string().trim().max(40).optional(), username: z.string().trim().min(3).max(320), password: z.string().min(1).max(256) })).mutation(async ({ ctx, input }) => {
      assertLoginRateLimit(ctx.req, `${normalizeCompanyCode(input.companyCode)}:${input.username}`);
      const db = await requireDb();
      const { account } = await resolveLoginAccount(db, { companyCode: input.companyCode, identifier: input.username, password: input.password });
      const row = { id: account.id, openId: account.openId, name: account.name };
      const sessionId = randomUUID();
      const userAgent = typeof ctx.req.headers["user-agent"] === "string" ? ctx.req.headers["user-agent"].slice(0, 512) : undefined;
      await db.insert(userSessions).values({ id: sessionId, userId: row.id, deviceLabel: sessionDeviceLabel(userAgent), userAgent: userAgent ?? null, expiresAt: new Date(Date.now() + ONE_YEAR_MS) });
      const token = await sdk.createSessionToken(row.openId, { name: row.name || input.username, expiresInMs: ONE_YEAR_MS, sessionId });
      ctx.res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(ctx.req), maxAge: ONE_YEAR_MS });
      return { success: true } as const;
    }),
    passwordLogin: publicProcedure.input(z.object({ companyCode: z.string().trim().max(40).optional(), email: z.string().trim().min(3).max(320), password: z.string().min(1).max(256), rememberMe: z.boolean().optional().default(false) })).mutation(async ({ ctx, input }) => {
      assertLoginRateLimit(ctx.req, `${normalizeCompanyCode(input.companyCode)}:${input.email}`);
      const db = await requireDb();
      const { account, companyCode } = await resolveLoginAccount(db, { companyCode: input.companyCode, identifier: input.email, password: input.password });
      const sessionDurationMs = input.rememberMe ? REMEMBERED_AUTH_SESSION_MS : STANDARD_AUTH_SESSION_MS;
      const sessionId = randomUUID();
      const userAgent = typeof ctx.req.headers["user-agent"] === "string" ? ctx.req.headers["user-agent"].slice(0, 512) : undefined;
      await db.insert(userSessions).values({ id: sessionId, userId: account.id, deviceLabel: sessionDeviceLabel(userAgent), userAgent: userAgent ?? null, expiresAt: new Date(Date.now() + sessionDurationMs) });
      const token = await sdk.createSessionToken(account.openId, { name: account.name || account.email || "Utilisateur", expiresInMs: sessionDurationMs, sessionId });
      ctx.res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(ctx.req), maxAge: sessionDurationMs });
      console.info("[Auth password] Session issued", { role: account.role, remembered: input.rememberMe });
      return { success: true, role: account.role, companyCode } as const;
    }),
    emailAvailability: publicProcedure.input(z.object({ email: z.string().trim().email().max(320) })).query(async ({ ctx, input }) => {
      assertLoginRateLimit(ctx.req, input.email);
      const db = await requireDb();
      const normalizedEmail = normalizeAuthEmail(input.email);
      const account = normalizedEmail ? (await db.select({ id: users.id }).from(users).where(or(eq(users.emailNormalized, normalizedEmail), and(isNull(users.emailNormalized), sql`lower(trim(${users.email})) = ${normalizedEmail}`))).limit(1))[0] : undefined;
      // Une nouvelle entreprise peut réutiliser un e-mail déjà présent ailleurs : simple information.
      return { available: true, usedElsewhere: Boolean(account) } as const;
    }),
    registerCompany: publicProcedure.input(z.object({ companyName: z.string().trim().min(2).max(200), companyCountry: z.enum(COUNTRY_CODES).optional().default(DEFAULT_COUNTRY), administratorName: z.string().trim().min(2).max(160), email: z.string().trim().email().max(320), password: z.string().min(10).max(256), rememberMe: z.boolean().optional().default(true) })).mutation(async ({ ctx, input }) => {
      assertLoginRateLimit(ctx.req, input.email);
      const db = await requireDb();
      const email = normalizeAuthEmail(input.email);
      if (!email) throw new TRPCError({ code: "BAD_REQUEST", message: "Adresse e-mail invalide." });
      // Un même e-mail peut administrer plusieurs entreprises : chaque entreprise a son propre compte et son code de connexion.
      const loginCode = await availableCompanyCode(db, suggestCompanyCode(input.companyName));
      const sessionDurationMs = input.rememberMe ? REMEMBERED_AUTH_SESSION_MS : STANDARD_AUTH_SESSION_MS;
      const openId = `local_admin_${randomUUID()}`;
      const passwordHash = await hashPassword(input.password);
      const { companyId, administratorId } = await db.transaction(async tx => {
        const companyResult = await tx.insert(companies).values({ name: input.companyName, loginCode }).$returningId();
        const companyId = Number(companyResult[0]?.id);
        const userResult = await tx.insert(users).values({ openId, name: input.administratorName, email, emailNormalized: email, loginMethod: "password", role: "admin", active: true, companyId }).$returningId();
        const administratorId = Number(userResult[0]?.id);
        await tx.update(companies).set({ ownerUserId: administratorId }).where(eq(companies.id, companyId));
        await tx.insert(adminFallbackPasswords).values({ ownerOpenId: openId, passwordHash, updatedByUserId: administratorId });
        const country = countryProfile(input.companyCountry);
        await tx.insert(saleSettings).values({ companyId, companyName: input.companyName, companyEmail: email, companyCountry: input.companyCountry, currency: country.currency, timezone: country.timezone, updatedByUserId: administratorId });
        await tx.insert(warehouses).values({ companyId, name: "Entrepôt principal", code: "PRINCIPAL", active: true, isDefault: true, createdByUserId: administratorId });
        // Essai de l'offre Pro, puis retour automatique en Gratuit sans perte de données.
        const trialPlan = (await tx.select({ id: subscriptionPlans.id, trialDays: subscriptionPlans.trialDays }).from(subscriptionPlans).where(and(eq(subscriptionPlans.code, TRIAL_PLAN_CODE), eq(subscriptionPlans.active, true))).limit(1))[0];
        if (trialPlan) await tx.insert(companySubscriptions).values({ companyId, planId: trialPlan.id, status: "trial", trialEndsAt: new Date(Date.now() + (trialPlan.trialDays || TRIAL_DAYS) * 86_400_000), appliedPlanCode: TRIAL_PLAN_CODE });
        return { companyId, administratorId };
      });
      const sessionId = randomUUID();
      const userAgent = typeof ctx.req.headers["user-agent"] === "string" ? ctx.req.headers["user-agent"].slice(0, 512) : undefined;
      await db.insert(userSessions).values({ id: sessionId, userId: administratorId, deviceLabel: sessionDeviceLabel(userAgent), userAgent: userAgent ?? null, expiresAt: new Date(Date.now() + sessionDurationMs) });
      const token = await sdk.createSessionToken(openId, { name: input.administratorName, expiresInMs: sessionDurationMs, sessionId });
      ctx.res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(ctx.req), maxAge: sessionDurationMs });
      console.info("[Auth registration] Company administrator session issued", { companyId });
      return { success: true, companyId, companyCode: loginCode } as const;
    }),
    sessions: router({
      list: protectedProcedure.query(async ({ ctx }) => {
        const db = await requireDb();
        const now = new Date();
        const sessions = await db.select().from(userSessions).where(eq(userSessions.userId, ctx.user.id)).orderBy(desc(userSessions.lastSeenAt));
        const activeSessions = sessions.filter(session => !session.revokedAt && session.expiresAt > now).map(session => ({ id: session.id, deviceLabel: session.deviceLabel, createdAt: session.createdAt, lastSeenAt: session.lastSeenAt, expiresAt: session.expiresAt, isCurrent: session.id === ctx.user.sessionId }));
        if (ctx.user.sessionId) return activeSessions;
        const userAgent = typeof ctx.req.headers["user-agent"] === "string" ? ctx.req.headers["user-agent"] : undefined;
        return [{ id: "legacy-current", deviceLabel: sessionDeviceLabel(userAgent), createdAt: ctx.user.lastSignedIn, lastSeenAt: ctx.user.lastSignedIn, expiresAt: new Date(ctx.user.lastSignedIn.getTime() + ONE_YEAR_MS), isCurrent: true }, ...activeSessions];
      }),
      revoke: protectedProcedure.input(z.object({ sessionId: z.string().uuid() })).mutation(async ({ ctx, input }) => {
        if (input.sessionId === ctx.user.sessionId) throw new TRPCError({ code: "BAD_REQUEST", message: "Utilisez la déconnexion pour fermer la session de cet appareil." });
        const db = await requireDb();
        const session = (await db.select().from(userSessions).where(and(eq(userSessions.id, input.sessionId), eq(userSessions.userId, ctx.user.id))).limit(1))[0];
        if (!session || session.userId !== ctx.user.id || session.revokedAt) throw new TRPCError({ code: "NOT_FOUND", message: "Session introuvable." });
        await db.update(userSessions).set({ revokedAt: new Date() }).where(and(eq(userSessions.id, session.id), eq(userSessions.userId, ctx.user.id)));
        return { success: true } as const;
      }),
      revokeOthers: protectedProcedure.mutation(async ({ ctx }) => {
        if (!ctx.user.sessionId) throw new TRPCError({ code: "BAD_REQUEST", message: "Reconnectez-vous pour révoquer les autres sessions." });
        const db = await requireDb();
        const sessions = await db.select().from(userSessions).where(eq(userSessions.userId, ctx.user.id));
        const otherIds = sessions.filter(session => !session.revokedAt && session.id !== ctx.user.sessionId).map(session => session.id);
        await Promise.all(otherIds.map(sessionId => db.update(userSessions).set({ revokedAt: new Date() }).where(and(eq(userSessions.id, sessionId), eq(userSessions.userId, ctx.user.id)))));
        return { success: true, revokedCount: otherIds.length } as const;
      }),
    }),
    adminFallbackLogin: publicProcedure.input(z.object({ email: z.string().trim().email().max(320), password: z.string().min(1).max(256) })).mutation(async ({ ctx, input }) => {
      assertLoginRateLimit(ctx.req, input.email);
      const emailMatches = Boolean(ENV.adminFallbackEmail) && input.email.trim().toLowerCase() === ENV.adminFallbackEmail.trim().toLowerCase();
      if (!emailMatches) {
        console.info("[Auth fallback] Rejected credentials", { reason: "email" });
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Identifiants administrateur incorrects." });
      }
      const db = await requireDb();
      const adminOpenId = ENV.ownerOpenId;
      if (!adminOpenId) {
        console.info("[Auth fallback] Rejected credentials", { reason: "admin-account" });
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Identifiants administrateur incorrects." });
      }
      const configuredAdmin = (await db.select({ id: users.id, openId: users.openId, name: users.name, active: users.active, role: users.role }).from(users).where(eq(users.openId, adminOpenId)).limit(1))[0];
      if (!configuredAdmin || !configuredAdmin.active || configuredAdmin.role !== "admin") {
        console.info("[Auth fallback] Rejected credentials", { reason: "admin-account" });
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Identifiants administrateur incorrects." });
      }
      const override = (await db.select().from(adminFallbackPasswords).where(eq(adminFallbackPasswords.ownerOpenId, adminOpenId)).limit(1))[0];
      const passwordValid = override ? await verifyPassword(input.password, override.passwordHash) : legacyAdminFallbackEnabled() && matchesAdminFallbackCredentials(input, { email: ENV.adminFallbackEmail, password: ENV.adminFallbackPassword });
      if (!passwordValid) {
        console.info("[Auth fallback] Rejected credentials", { reason: "password" });
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Identifiants administrateur incorrects." });
      }
      const sessionId = randomUUID();
      const userAgent = typeof ctx.req.headers["user-agent"] === "string" ? ctx.req.headers["user-agent"].slice(0, 512) : undefined;
      await db.insert(userSessions).values({ id: sessionId, userId: configuredAdmin.id, deviceLabel: sessionDeviceLabel(userAgent), userAgent: userAgent ?? null, expiresAt: new Date(Date.now() + ONE_YEAR_MS) });
      const token = await sdk.createSessionToken(adminOpenId, { name: configuredAdmin.name || "Administrateur", expiresInMs: ONE_YEAR_MS, sessionId });
      ctx.res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(ctx.req), maxAge: ONE_YEAR_MS });
      console.info("[Auth fallback] Session issued", { overridePresent: Boolean(override) });
      return { success: true } as const;
    }),
    adminFallbackPasswordChange: adminProcedure.input(z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(10).max(256) })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const override = (await db.select().from(adminFallbackPasswords).where(eq(adminFallbackPasswords.ownerOpenId, ctx.user.openId)).limit(1))[0];
      const currentValid = override ? await verifyPassword(input.currentPassword, override.passwordHash) : legacyAdminFallbackEnabled() && matchesAdminFallbackCredentials({ email: ENV.adminFallbackEmail, password: input.currentPassword }, { email: ENV.adminFallbackEmail, password: ENV.adminFallbackPassword });
      if (!currentValid) throw new TRPCError({ code: "UNAUTHORIZED", message: "Le mot de passe actuel est incorrect." });
      const passwordHash = await hashPassword(input.newPassword);
      if (override) await db.update(adminFallbackPasswords).set({ passwordHash, updatedByUserId: ctx.user.id }).where(eq(adminFallbackPasswords.id, override.id));
      else await db.insert(adminFallbackPasswords).values({ ownerOpenId: ctx.user.openId, passwordHash, updatedByUserId: ctx.user.id });
      return { success: true } as const;
    }),
  }),

  dashboardPreferences: router({
    get: protectedProcedure.query(async ({ ctx }) => {
      const db = await requireDb();
      const row = (await db.select().from(userDashboardPreferences).where(eq(userDashboardPreferences.userId, ctx.user.id)).limit(1))[0];
      return { preferencesJson: row?.preferencesJson ?? null };
    }),
    save: protectedProcedure.input(z.object({ preferencesJson: z.string().min(2).max(2000) })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      try { JSON.parse(input.preferencesJson); } catch { throw new TRPCError({ code: "BAD_REQUEST", message: "Préférences de tableau de bord invalides." }); }
      const current = (await db.select().from(userDashboardPreferences).where(eq(userDashboardPreferences.userId, ctx.user.id)).limit(1))[0];
      if (current) await db.update(userDashboardPreferences).set({ preferencesJson: input.preferencesJson }).where(eq(userDashboardPreferences.id, current.id)); else await db.insert(userDashboardPreferences).values({ userId: ctx.user.id, preferencesJson: input.preferencesJson });
      return { success: true };
    }),
  }),

  dashboard: router({
    get: protectedProcedure.input(z.object({ warehouseId: z.number().int().positive().optional() }).optional()).query(async ({ ctx, input }) => {
      if (ctx.user.role === "agent" || ctx.user.role === "cashier") throw new TRPCError({ code: "FORBIDDEN", message: "Le tableau de bord général n’est pas disponible pour votre rôle." });
      const db = await requireDb();
      const companyId = ctx.user.companyId;
      if (ctx.user.role !== "admin") {
        const warehouseId = input?.warehouseId ?? (await warehousesRouter.createCaller(ctx).active()).warehouseId;
        if (!warehouseId) throw new TRPCError({ code: "FORBIDDEN", message: "Aucun entrepôt autorisé." });
        await assertSellerWarehouseAccess(db, ctx.user, warehouseId);
        input = { warehouseId };
      }
      if (input?.warehouseId) await getScopedWarehouse(db, companyId, input.warehouseId, { requireActive: true });
      const salesScope = input?.warehouseId ? and(companyScope(sales.companyId, companyId), eq(sales.warehouseId, input.warehouseId)) : companyScope(sales.companyId, companyId);
      const inventoryScope = input?.warehouseId ? and(companyScope(inventorySessions.companyId, companyId), eq(inventorySessions.warehouseId, input.warehouseId)) : companyScope(inventorySessions.companyId, companyId);
      const expenseScope = input?.warehouseId ? and(companyScope(expenses.companyId, companyId), eq(expenses.warehouseId, input.warehouseId)) : companyScope(expenses.companyId, companyId);
      const paymentScope = input?.warehouseId ? and(companyScope(agentPayments.companyId, companyId), eq(agentPayments.warehouseId, input.warehouseId)) : companyScope(agentPayments.companyId, companyId);
      const [productRows, movements, saleRows, customerRows, inventories, profiles, commissions, payments, expenseRows, budgetRows] = await Promise.all([listProducts(companyId, input?.warehouseId), listMovements(companyId, 250, input?.warehouseId), db.select().from(sales).where(salesScope), db.select().from(customers).where(companyScope(customers.companyId, companyId)), db.select().from(inventorySessions).where(inventoryScope), db.select().from(remunerationProfiles).where(companyScope(remunerationProfiles.companyId, companyId)), companyId === null ? db.select().from(saleCommissions) : Promise.resolve([]), db.select().from(agentPayments).where(paymentScope), db.select().from(expenses).where(expenseScope), db.select().from(expenseBudgets).where(companyScope(expenseBudgets.companyId, companyId))]);
      // Entrepôt affiché : seuls les produits réellement stockés ici peuvent être « sous le seuil »
      // (un entrepôt neuf ou remis à zéro ne signale pas tout le catalogue).
      const warehouseLow = input?.warehouseId ? (await warehouseLowStock(db, companyId, input.warehouseId)).low : null;
      const lowStock = productRows.filter(product => product.productType !== "service" && !product.soldByRecipe && (warehouseLow ? warehouseLow.has(product.id) : product.quantity <= product.minimumQuantity));
      // Valeur du stock de l'entrepôt affiché (ou de toute l'entreprise sans filtre) : au prix d'achat et au prix de vente.
      const stocked = productRows.filter(product => product.productType !== "service" && product.quantity > 0);
      const totalValueCents = stocked.reduce((sum, product) => sum + Math.round(product.quantity * product.purchasePriceCents), 0);
      const stockRetailValueCents = stocked.reduce((sum, product) => sum + Math.round(product.quantity * product.retailPriceCents), 0);
      // Administrateur sur un entrepôt : valeur de toute l'entreprise en complément.
      const companyStock = ctx.user.role === "admin" && input?.warehouseId
        ? (await db.select({ valueCents: sql<number>`coalesce(sum(round(${products.quantity} * ${products.purchasePriceCents})), 0)`, retailCents: sql<number>`coalesce(sum(round(${products.quantity} * ${products.retailPriceCents})), 0)` }).from(products).where(and(companyScope(products.companyId, companyId), ne(products.productType, "service"), gt(products.quantity, 0))))[0]
        : null;
      const activeWarehouseCount = (await db.select({ count: sql<number>`count(*)` }).from(warehouses).where(and(companyScope(warehouses.companyId, companyId), eq(warehouses.active, true))))[0]?.count ?? 1;
      const today = new Date().toISOString().slice(0, 10);
      const month = today.slice(0, 7);
      const paidSales = saleRows.filter(sale => sale.status === "paid");
      const monthlySales = paidSales.filter(sale => sale.createdAt.toISOString().slice(0, 7) === month);
      const todaySales = paidSales.filter(sale => sale.createdAt.toISOString().slice(0, 10) === today);
      const monthlyRevenueCents = monthlySales.reduce((sum, sale) => sum + sale.totalCents, 0);
      const monthlyMarginCents = monthlySales.reduce((sum, sale) => sum + sale.netProfitCents, 0);
      const agentExpenseRows = agentPaymentExpenseRows(payments);
      const monthlyManualExpenseCents = monthlyExpenseTotalCents(expenseRows, month);
      const monthlyAgentPaymentCents = monthlyExpenseTotalCents(agentExpenseRows, month);
      const monthlyExpenseCents = monthlyManualExpenseCents + monthlyAgentPaymentCents;
      const monthlyOperatingProfitCents = operatingNetProfitCents(monthlyMarginCents, monthlyExpenseCents);
      const currentBudget = budgetRows.find(budget => budget.yearMonth === month && (!input?.warehouseId || budget.warehouseId === input.warehouseId));
      const expenseBudget = budgetComparison(currentBudget?.amountCents ?? null, monthlyExpenseCents, currentBudget?.warningPercent ?? 80);
      const canSeeFinance = ["admin", "manager", "accountant"].includes(ctx.user.role) || (ctx.user.role === "custom" && can(ctx.user.role, "finance.notifications", ctx.user.permissions));
      // Paie à régler : même calcul que la page Agents (agents et vendeurs existants uniquement).
      const payroll = await loadPayrollOverview(db, companyId, month, input?.warehouseId);
      const duePayrollCents = payroll.balances.reduce((sum, balance) => sum + Math.max(0, balance.dueCents), 0);
      const dayKeys = Array.from({ length: 7 }, (_, index) => {
        const date = new Date();
        date.setDate(date.getDate() - (6 - index));
        return date.toISOString().slice(0, 10);
      });
      const trend = dayKeys.map(day => {
        const daily = movements.filter(movement => movement.occurredAt.toISOString().slice(0, 10) === day);
        return {
          day,
          entries: daily.filter(movement => movement.type === "entry").reduce((sum, movement) => roundQty(sum + Math.abs(movement.quantity)), 0),
          exits: daily.filter(movement => movement.type === "exit").reduce((sum, movement) => roundQty(sum + Math.abs(movement.quantity)), 0),
        };
      });
      const salesTrend = dayKeys.map(day => ({ day, revenueCents: paidSales.filter(sale => sale.createdAt.toISOString().slice(0, 10) === day).reduce((sum, sale) => sum + sale.totalCents, 0), invoices: paidSales.filter(sale => sale.createdAt.toISOString().slice(0, 10) === day).length }));
      const customerMap = new Map(customerRows.map(customer => [customer.id, customer]));
      // Accueil : comparaison au même nombre de jours du mois précédent, tendance sur 30 jours
      // (tickets et factures encaissés), meilleures ventes du mois et échéances proches.
      const now = new Date();
      const previousMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      const previousMonthCutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, now.getUTCDate(), 23, 59, 59, 999));
      const previousMonthToDateRevenueCents = paidSales.filter(sale => sale.createdAt >= previousMonthStart && sale.createdAt <= previousMonthCutoff && sale.createdAt.getUTCMonth() === previousMonthStart.getUTCMonth()).reduce((sum, sale) => sum + sale.totalCents, 0);
      const days30 = Array.from({ length: 30 }, (_, index) => { const date = new Date(); date.setDate(date.getDate() - (29 - index)); return date.toISOString().slice(0, 10); });
      const revenueByDay = new Map<string, { revenueCents: number; count: number }>();
      for (const sale of paidSales) { const day = sale.createdAt.toISOString().slice(0, 10); const current = revenueByDay.get(day) ?? { revenueCents: 0, count: 0 }; current.revenueCents += sale.totalCents; current.count += 1; revenueByDay.set(day, current); }
      const salesTrend30 = days30.map(day => ({ day, revenueCents: revenueByDay.get(day)?.revenueCents ?? 0, count: revenueByDay.get(day)?.count ?? 0 }));
      const monthlySaleIds = monthlySales.map(sale => sale.id);
      const monthlyItems = canSeeFinance && monthlySaleIds.length ? await db.select({ productId: saleItems.productId, productName: saleItems.productName, quantity: saleItems.quantity, returnedQuantity: saleItems.returnedQuantity, lineTotalCents: saleItems.lineTotalCents }).from(saleItems).where(inArray(saleItems.saleId, monthlySaleIds)) : [];
      const topByProduct = new Map<number, { productId: number; name: string; quantity: number; revenueCents: number }>();
      for (const item of monthlyItems) { const current = topByProduct.get(item.productId) ?? { productId: item.productId, name: item.productName, quantity: 0, revenueCents: 0 }; current.quantity = roundQty(current.quantity + item.quantity - (item.returnedQuantity ?? 0)); current.revenueCents += item.lineTotalCents; topByProduct.set(item.productId, current); }
      const topProducts = Array.from(topByProduct.values()).sort((a, b) => b.revenueCents - a.revenueCents).slice(0, 5);
      const receivables = saleRows.filter(isReceivableInvoice);
      const overdueLimit = Date.now() - 30 * 86_400_000;
      const receivableOverdueCount = receivables.filter(sale => sale.createdAt.getTime() < overdueLimit).length;
      const dueSoon = canSeeFinance ? await db.select({ amountCents: paymentDueOccurrences.amountCents, paidCents: paymentDueOccurrences.paidCents }).from(paymentDueOccurrences).where(and(companyScope(paymentDueOccurrences.companyId, companyId), input?.warehouseId ? eq(paymentDueOccurrences.warehouseId, input.warehouseId) : undefined, inArray(paymentDueOccurrences.status, ["upcoming", "due", "overdue", "partially_paid"]), lte(paymentDueOccurrences.dueAt, new Date(Date.now() + 7 * 86_400_000)))) : [];
      return {
        summary: {
          ...(canSeeFinance ? { totalValueCents, stockRetailValueCents, stockUnitsCount: stocked.length, warehouseCount: Number(activeWarehouseCount), ...(companyStock ? { companyStockValueCents: Number(companyStock.valueCents), companyStockRetailValueCents: Number(companyStock.retailCents) } : {}) } : {}),
          productCount: productRows.length,
          activeAlerts: lowStock.length,
          movementCount: movements.length,
          ...(canSeeFinance ? { monthlyRevenueCents, monthlyMarginCents, monthlyExpenseCents, monthlyOperatingProfitCents, expenseBreakdown: expenseBreakdownByCategory([...expenseRows, ...agentExpenseRows], month), monthlyManualExpenseCents, monthlyAgentPaymentCents, expenseBudget, duePayrollCents } : {}),
          ...(canSeeFinance ? { todaySaleCount: todaySales.length, previousMonthToDateRevenueCents, receivableOverdueCount, dueSoonCount: dueSoon.length, dueSoonCents: dueSoon.reduce((sum, row) => sum + Math.max(0, row.amountCents - row.paidCents), 0), receivableCount: saleRows.filter(isReceivableInvoice).length, receivableCents: saleRows.filter(isReceivableInvoice).reduce((sum, sale) => sum + Math.max(0, sale.totalCents - sale.amountPaidCents), 0), monthlyInvoiceCount: monthlySales.length, todayRevenueCents: todaySales.reduce((sum, sale) => sum + sale.totalCents, 0), averageBasketCents: monthlySales.length ? Math.round(monthlyRevenueCents / monthlySales.length) : 0 } : {}),
          draftInventories: inventories.filter(inventory => inventory.status === "draft").length,
        },
        lowStock: lowStock.slice(0, 6).map(product => can(ctx.user.role, "catalog.price", ctx.user.permissions) ? product : { ...product, purchasePriceCents: 0 }),
        recentMovements: movements.slice(0, 6),
        trend,
        ...(canSeeFinance ? { salesTrend, salesTrend30, topProducts,
        recentSales: paidSales.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 5).map(sale => { const customer = sale.customerId ? customerMap.get(sale.customerId) : undefined; return { id: sale.id, invoiceNumber: sale.invoiceNumber, channel: sale.channel, status: sale.status, totalCents: sale.totalCents, netProfitCents: sale.netProfitCents, createdAt: sale.createdAt, customerName: customer?.name ?? "Vente comptoir", customerType: customer?.type ?? "ordinary" }; }),
        unpaidInvoices: saleRows.filter(isReceivableInvoice).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 5).map(sale => { const customer = sale.customerId ? customerMap.get(sale.customerId) : undefined; return { id: sale.id, invoiceNumber: sale.invoiceNumber, totalCents: sale.totalCents, amountPaidCents: sale.amountPaidCents, balanceCents: Math.max(0, sale.totalCents - sale.amountPaidCents), status: sale.status, createdAt: sale.createdAt, customerName: customer?.name ?? "Client" }; }) } : {}),
      };
    }),
    compareWarehouses: permissionProcedure("audit.view").input(z.object({ yearMonth: z.string().regex(/^\d{4}-\d{2}$/).optional() }).optional()).query(async ({ ctx, input }) => {
      const db = await requireDb();
      const companyId = ctx.user.companyId;
      const yearMonth = input?.yearMonth ?? new Date().toISOString().slice(0, 7);
      const [warehouseRows, saleRows, expenseRows, paymentRows, budgetRows, catalog, stockRows] = await Promise.all([
        db.select().from(warehouses).where(and(companyScope(warehouses.companyId, companyId), eq(warehouses.active, true))).orderBy(warehouses.name),
        db.select().from(sales).where(companyScope(sales.companyId, companyId)),
        db.select().from(expenses).where(companyScope(expenses.companyId, companyId)),
        db.select().from(agentPayments).where(companyScope(agentPayments.companyId, companyId)),
        db.select().from(expenseBudgets).where(companyScope(expenseBudgets.companyId, companyId)),
        db.select({ id: products.id, purchasePriceCents: products.purchasePriceCents, minimumQuantity: products.minimumQuantity, productType: products.productType, soldByRecipe: products.soldByRecipe }).from(products).where(companyScope(products.companyId, companyId)),
        db.select().from(warehouseStocks).where(companyScope(warehouseStocks.companyId, companyId)),
      ]);
      const rows = warehouseRows.map(warehouse => {
        const monthlyPaidSales = saleRows.filter(sale => sale.warehouseId === warehouse.id && sale.status === "paid" && sale.createdAt.toISOString().slice(0, 7) === yearMonth);
        const monthlyExpenses = expenseRows.filter(expense => expense.warehouseId === warehouse.id && expense.spentAt.toISOString().slice(0, 7) === yearMonth).reduce((sum, expense) => sum + expense.amountCents, 0);
        const monthlyPayroll = paymentRows.filter(payment => payment.warehouseId === warehouse.id && payment.paidAt.toISOString().slice(0, 7) === yearMonth).reduce((sum, payment) => sum + payment.amountCents, 0);
        const localizedStocks = stockRows.filter(stock => stock.warehouseId === warehouse.id);
        const stockValueCents = localizedStocks.reduce((sum, stock) => sum + Math.round(stock.quantity * (catalog.find(product => product.id === stock.productId)?.purchasePriceCents ?? 0)), 0);
        const lowStockCount = localizedStocks.filter(stock => { const product = catalog.find(item => item.id === stock.productId); return product?.productType !== "service" && !product?.soldByRecipe && stock.quantity <= (product?.minimumQuantity ?? 0); }).length;
        const revenueCents = monthlyPaidSales.reduce((sum, sale) => sum + sale.totalCents, 0);
        const marginCents = monthlyPaidSales.reduce((sum, sale) => sum + sale.netProfitCents, 0);
        const expenseCents = monthlyExpenses + monthlyPayroll;
        const budget = budgetRows.find(item => item.warehouseId === warehouse.id && item.yearMonth === yearMonth);
        return { id: warehouse.id, name: warehouse.name, code: warehouse.code, isDefault: warehouse.isDefault, revenueCents, marginCents, expenseCents, operatingProfitCents: marginCents - expenseCents, invoiceCount: monthlyPaidSales.length, averageBasketCents: monthlyPaidSales.length ? Math.round(revenueCents / monthlyPaidSales.length) : 0, stockValueCents, lowStockCount, budgetCents: budget?.amountCents ?? null, budgetPercent: budget?.amountCents ? Math.round((expenseCents / budget.amountCents) * 100) : null };
      });
      const totals = rows.reduce((sum, row) => ({ revenueCents: sum.revenueCents + row.revenueCents, marginCents: sum.marginCents + row.marginCents, expenseCents: sum.expenseCents + row.expenseCents, operatingProfitCents: sum.operatingProfitCents + row.operatingProfitCents, invoiceCount: sum.invoiceCount + row.invoiceCount, stockValueCents: sum.stockValueCents + row.stockValueCents, lowStockCount: sum.lowStockCount + row.lowStockCount }), { revenueCents: 0, marginCents: 0, expenseCents: 0, operatingProfitCents: 0, invoiceCount: 0, stockValueCents: 0, lowStockCount: 0 });
      return { yearMonth, warehouses: rows.sort((left, right) => right.revenueCents - left.revenueCents || left.name.localeCompare(right.name)), totals };
    }),
  }),

  onboarding: router({
    status: protectedProcedure.query(async ({ ctx }) => {
      if (ctx.user.companyId === null) return { completed: true, steps: { product: true, customer: true, paymentMethod: true } };
      const db = await requireDb();
      const company = (await db.select().from(companies).where(eq(companies.id, ctx.user.companyId)).limit(1))[0];
      if (!company) throw new TRPCError({ code: "NOT_FOUND", message: "Entreprise introuvable." });
      const [productRows, customerRows, settings] = await Promise.all([
        db.select({ id: products.id }).from(products).where(companyScope(products.companyId, ctx.user.companyId)).limit(1),
        db.select({ id: customers.id }).from(customers).where(companyScope(customers.companyId, ctx.user.companyId)).limit(1),
        db.select().from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1),
      ]);
      const activePaymentMethod = Boolean(settings[0] && (settings[0].paymentCashEnabled || settings[0].paymentCardEnabled || settings[0].paymentMobileMoneyEnabled || settings[0].paymentBankTransferEnabled || settings[0].paymentCreditEnabled));
      return { completed: Boolean(company.onboardingCompletedAt || company.onboardingSkippedAt), skipped: Boolean(company.onboardingSkippedAt), steps: { product: productRows.length > 0, customer: customerRows.length > 0, paymentMethod: activePaymentMethod } };
    }),
    complete: adminProcedure.mutation(async ({ ctx }) => {
      if (ctx.user.companyId === null) return { success: true };
      const db = await requireDb();
      const [productRows, customerRows, settings] = await Promise.all([
        db.select({ id: products.id }).from(products).where(companyScope(products.companyId, ctx.user.companyId)).limit(1),
        db.select({ id: customers.id }).from(customers).where(companyScope(customers.companyId, ctx.user.companyId)).limit(1),
        db.select().from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1),
      ]);
      const activePaymentMethod = Boolean(settings[0] && (settings[0].paymentCashEnabled || settings[0].paymentCardEnabled || settings[0].paymentMobileMoneyEnabled || settings[0].paymentBankTransferEnabled || settings[0].paymentCreditEnabled));
      if (!productRows.length || !customerRows.length || !activePaymentMethod) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Terminez les trois étapes de démarrage avant de clôturer l’assistant." });
      await db.update(companies).set({ onboardingCompletedAt: new Date() }).where(eq(companies.id, ctx.user.companyId));
      return { success: true };
    }),
    skip: adminProcedure.mutation(async ({ ctx }) => {
      if (ctx.user.companyId === null) return { success: true };
      const db = await requireDb();
      await db.update(companies).set({ onboardingSkippedAt: new Date() }).where(eq(companies.id, ctx.user.companyId));
      return { success: true };
    }),
  }),

  products: router({
    ...productImagesRouter._def.record,
    list: permissionProcedure("catalog.view").input(z.object({ warehouseId: z.number().int().positive().optional(), /** Tout le catalogue, même hors des produits choisis du dépôt (entrées de stock). */ includeUnlisted: z.boolean().optional() }).optional()).query(async ({ ctx, input }) => {
      const db = await requireDb();
      if (input?.warehouseId) {
        await assertSellerWarehouseAccess(db, ctx.user, input.warehouseId, { requireActive: true });
      }
      const rows = await listProducts(ctx.user.companyId, input?.warehouseId, { includeUnlisted: input?.includeUnlisted });
      // Agent commercial : pas de prix d'achat.
      return (await hidesPurchaseCosts(db, ctx.user)) ? rows.map(row => ({ ...row, purchasePriceCents: 0, packagings: row.packagings.map(packaging => ({ ...packaging, purchasePriceCents: null })) })) : rows;
    }),
    detail: permissionProcedure("catalog.view").input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
      const db = await requireDb();
      const product = (await db.select().from(products).where(and(eq(products.id, input.id), companyScope(products.companyId, ctx.user.companyId))).limit(1))[0];
      if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Produit introuvable." });
      const [tiers, movements, lines, supplier, packagingRows] = await Promise.all([
        db.select().from(productPriceTiers).where(eq(productPriceTiers.productId, product.id)),
        db.select().from(stockMovements).where(eq(stockMovements.productId, product.id)).orderBy(desc(stockMovements.occurredAt)),
        db.select().from(saleItems).where(eq(saleItems.productId, product.id)),
        product.supplierId ? (await db.select().from(suppliers).where(eq(suppliers.id, product.supplierId)).limit(1))[0] ?? null : null,
        db.select().from(productPackagings).where(and(eq(productPackagings.productId, product.id), companyScope(productPackagings.companyId, ctx.user.companyId))).orderBy(productPackagings.unitsPerPackage),
      ]);
      const uniqueSaleIds = Array.from(new Set(lines.map(line => line.saleId)));
      const saleRows = (await Promise.all(uniqueSaleIds.map(async saleId => (await db.select().from(sales).where(eq(sales.id, saleId)).limit(1))[0] ?? null))).filter((sale): sale is NonNullable<typeof sale> => Boolean(sale)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const revenueCents = lines.reduce((sum, line) => sum + line.lineTotalCents, 0);
      const costCents = lines.reduce((sum, line) => sum + line.lineCostCents, 0);
      const unitsSold = lines.reduce((sum, line) => roundQty(sum + line.quantity), 0);
      const forAgent = await hidesPurchaseCosts(db, ctx.user);
      return { packagings: forAgent ? packagingRows.map(row => ({ ...row, purchasePriceCents: null })) : packagingRows, product: forAgent ? { ...product, purchasePriceCents: 0 } : product, supplier, tiers: { retail: tiers.filter(tier => tier.customerType === "retail"), wholesale: tiers.filter(tier => tier.customerType === "wholesale") }, movements: movements.slice(0, 12), sales: saleRows.slice(0, 8).map(sale => forAgent ? { ...sale, netProfitCents: 0, costCents: 0 } : sale), statistics: forAgent ? { revenueCents, costCents: 0, grossMarginCents: 0, marginRate: 0, unitsSold, saleCount: uniqueSaleIds.length, lastSaleAt: saleRows[0]?.createdAt ?? null } : { revenueCents, costCents, grossMarginCents: revenueCents - costCents, marginRate: revenueCents > 0 ? Math.round(((revenueCents - costCents) / revenueCents) * 1000) / 10 : 0, unitsSold, saleCount: uniqueSaleIds.length, lastSaleAt: saleRows[0]?.createdAt ?? null } };
    }),
    /** « variants » : le produit est créé directement avec ses variantes (il en devient la première). */
    create: permissionProcedure("catalog.manage").input(productInput.safeExtend({ variants: variantConversionInput.optional() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      try {
        const { priceTiers, retailPriceTiers, wholesalePriceTiers, warehouseId, categoryId, unitId, attributes, initialLot, initialSerials, variants, ...inputData } = input;
        if (variants && inputData.productType !== "standard" && inputData.productType !== "lot") throw new TRPCError({ code: "BAD_REQUEST", message: "Les variantes se créent ici pour les produits à quantité simple ou suivis par lot. Pour un produit à numéro de série, créez-le puis ajoutez ses variantes depuis sa fiche." });
        let variantIds: number[] = []; let modelId: number | null = null;
        await assertRegulationProfile(db, ctx.user.companyId, input.regulationProfileId);
        await assertContainer(db, ctx.user.companyId, input.containerId);
        if (inputData.productType === "serial" && inputData.quantity !== (initialSerials?.length ?? 0)) throw new TRPCError({ code: "BAD_REQUEST", message: `Saisissez un numéro de série par unité du stock initial (${inputData.quantity} attendu(s), ${initialSerials?.length ?? 0} saisi(s)).` });
        if (inputData.barcode !== undefined) inputData.barcode = checkedBarcode(inputData.barcode);
        if (inputData.barcode) await assertBarcodeAvailable(db, ctx.user.companyId, inputData.barcode);
        if (inputData.productType === "lot" && inputData.quantity > 0 && !initialLot) throw new TRPCError({ code: "BAD_REQUEST", message: "Indiquez le numéro de lot et la date de péremption du stock initial." });
        // Un service n'a ni stock ni seuil d'alerte.
        const productData = inputData.productType === "service" ? { ...inputData, quantity: 0, minimumQuantity: 0 } : inputData;
        const retailTiers = retailPriceTiers.length ? retailPriceTiers : priceTiers;
        const productId = await db.transaction(async tx => { await assertProductReferenceAvailable(tx, ctx.user.companyId, productData.reference); await assertSubscriptionQuota(tx, ctx.user.companyId, "products"); await assertProductTypeAllowed(tx, ctx.user.companyId, productData.productType); const refs = await resolveCatalogRefs(tx, ctx.user.companyId, productData, { categoryId, unitId }); const productAttributes = attributes === undefined ? null : await validatedProductAttributes(tx, ctx.user.companyId, refs.categoryId, attributes); const result = await tx.insert(products).values({ ...productData, attributes: productAttributes, category: refs.category, unit: refs.unit, categoryId: refs.categoryId, unitId: refs.unitId, companyId: ctx.user.companyId }); const id = Number(result[0].insertId); const targetWarehouse = warehouseId ? await getScopedWarehouse(tx, ctx.user.companyId, warehouseId, { requireActive: true }) : await getDefaultWarehouse(tx, ctx.user.companyId); await tx.insert(warehouseStocks).values({ companyId: ctx.user.companyId, warehouseId: targetWarehouse.id, productId: id, quantity: productData.quantity }); if (productData.productType === "lot" && initialLot && productData.quantity > 0) await creditLot(tx, ctx.user.companyId, targetWarehouse.id, id, { ...initialLot, quantity: productData.quantity, unitCostCents: productData.purchasePriceCents }); if (productData.productType === "serial" && initialSerials?.length) await receiveSerials(tx, { companyId: ctx.user.companyId!, productId: id, warehouseId: targetWarehouse.id, serialNumbers: initialSerials, expectedCount: productData.quantity, unitCostCents: productData.purchasePriceCents, supplierId: productData.supplierId, detail: "Stock initial", userId: ctx.user.id }); const tiers = [...retailTiers.map(tier => ({ ...tier, productId: id, customerType: "retail" as const })), ...wholesalePriceTiers.map(tier => ({ ...tier, productId: id, customerType: "wholesale" as const }))]; if (tiers.length) await tx.insert(productPriceTiers).values(tiers); if (variants) { const converted = await convertProductToVariants(tx, ctx.user.companyId!, ctx.user.id, id, variants, { warehouseId: targetWarehouse.id, lot: initialLot }); variantIds = converted.productIds.slice(1); modelId = converted.modelId; } return id; });
        for (const id of [productId, ...variantIds]) await syncStockAlert(id, ctx.user.companyId);
        await createAudit(ctx.user.id, "Création", "Produit", productId, `Produit ${input.reference} créé${variantIds.length ? ` avec ${variantIds.length + 1} variantes` : ""}`);
        return { success: true, id: productId, modelId };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        if (isDuplicateKeyError(error)) throw new TRPCError({ code: "CONFLICT", message: "Cette référence produit existe déjà dans cette entreprise.", cause: error });
        throw error;
      }
    }),
    update: permissionProcedure("catalog.manage").input(productInput.safeExtend({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { id, priceTiers, retailPriceTiers, wholesalePriceTiers, warehouseId, categoryId, unitId, quantity: requestedQuantity, attributes, initialLot: _initialLot, initialSerials: _initialSerials, ...inputValues } = input;
      const values = inputValues.productType === "service" ? { ...inputValues, minimumQuantity: 0 } : inputValues;
      await assertRegulationProfile(db, ctx.user.companyId, input.regulationProfileId);
      await assertContainer(db, ctx.user.companyId, input.containerId);
      const retailTiers = retailPriceTiers.length ? retailPriceTiers : priceTiers;
      const current = (await db.select({ id: products.id, productType: products.productType, quantity: products.quantity, modelId: products.modelId, name: products.name, soldByRecipe: products.soldByRecipe }).from(products).where(and(eq(products.id, id), companyScope(products.companyId, ctx.user.companyId))).limit(1))[0];
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Produit introuvable." });
      if (values.barcode !== undefined) values.barcode = checkedBarcode(values.barcode);
      if (values.barcode) await assertBarcodeAvailable(db, ctx.user.companyId, values.barcode, { productId: id });
      // Variante : son nom suit le modèle (« T-shirt — Noir / M ») et elle garde du stock.
      if (current.modelId) {
        values.name = current.name;
        if (values.productType === "service") throw new TRPCError({ code: "BAD_REQUEST", message: "Une variante ne peut pas devenir un service. Retirez-la d’abord du modèle." });
      }
      if (current.productType === "serial" && values.productType !== "serial") {
        const [tracked] = await db.select({ count: sql<number>`count(*)` }).from(productSerials).where(and(companyScope(productSerials.companyId, ctx.user.companyId), eq(productSerials.productId, id), inArray(productSerials.status, ["in_stock", "in_transit"])));
        if (Number(tracked?.count ?? 0) > 0) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Ce produit a encore ${tracked!.count} unité(s) numérotée(s) en stock : il reste suivi par numéro de série tant qu’elles ne sont pas sorties.` });
      }
      if (values.decimalQuantities === false) {
        const fractional = (await db.select({ quantity: warehouseStocks.quantity }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, ctx.user.companyId), eq(warehouseStocks.productId, id)))).find(row => !Number.isInteger(roundQty(row.quantity)));
        if (fractional) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Un entrepôt contient ${formatQuantity(fractional.quantity)} ${values.unit} de « ${current.name} » : ramenez le stock à un nombre entier (mouvement d'ajustement) avant de repasser ce produit à l'unité.` });
      }
      if (values.productType === "service" && current.productType !== "service" && current.quantity > 0) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Ce produit a encore ${current.quantity} en stock. Sortez ou transférez ce stock avant d'en faire un service.` });
      try {
        await db.transaction(async tx => { await assertProductReferenceAvailable(tx, ctx.user.companyId, values.reference, id); await assertProductTypeAllowed(tx, ctx.user.companyId, values.productType, current.productType); const refs = await resolveCatalogRefs(tx, ctx.user.companyId, values, { categoryId, unitId }); const productAttributes = attributes === undefined ? undefined : await validatedProductAttributes(tx, ctx.user.companyId, refs.categoryId, attributes); await tx.update(products).set({ ...values, ...(productAttributes !== undefined ? { attributes: productAttributes } : {}), category: refs.category, unit: refs.unit, categoryId: refs.categoryId, unitId: refs.unitId }).where(and(eq(products.id, id), companyScope(products.companyId, ctx.user.companyId))); await tx.delete(productPriceTiers).where(eq(productPriceTiers.productId, id)); const tiers = [...retailTiers.map(tier => ({ ...tier, productId: id, customerType: "retail" as const })), ...wholesalePriceTiers.map(tier => ({ ...tier, productId: id, customerType: "wholesale" as const }))]; if (tiers.length) await tx.insert(productPriceTiers).values(tiers);
        // Le stock saisi sur la fiche est celui de l'entrepôt actif : l'écart devient un ajustement tracé
        // (stock de l'entrepôt, total du produit et mouvement), comme une correction manuelle.
        const warehouse = warehouseId ? await getScopedWarehouse(tx, ctx.user.companyId, warehouseId, { requireActive: true }) : await getDefaultWarehouse(tx, ctx.user.companyId);
        const localQuantity = await warehouseStockQuantity(tx, ctx.user.companyId, warehouse.id, id);
        // Service : pas de stock. Lot : le stock passe par les entrées, réceptions et retraits (avec leurs lots).
        // Lot ou numéro de série : le stock ne se modifie pas depuis la fiche (entrée par Mouvements, avec lot ou numéros).
        const delta = values.productType === "service" || current.soldByRecipe || (values.productType === "lot" && current.productType === "lot") || (values.productType === "serial" && current.productType === "serial") ? 0 : roundQty(requestedQuantity - localQuantity);
        if (delta !== 0) {
          const localStock = delta > 0 ? await creditWarehouseStock(tx, ctx.user.companyId, warehouse.id, id, delta) : await debitWarehouseStock(tx, ctx.user.companyId, warehouse.id, id, -delta);
          // Total du produit = somme des stocks d'entrepôt (corrige aussi les totaux faussés par d'anciennes modifications).
          const [total] = await tx.select({ quantity: sql<number>`coalesce(sum(${warehouseStocks.quantity}), 0)` }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, ctx.user.companyId), eq(warehouseStocks.productId, id)));
          await tx.update(products).set({ quantity: roundQty(Number(total?.quantity ?? 0)) }).where(and(eq(products.id, id), companyScope(products.companyId, ctx.user.companyId)));
          await tx.insert(stockMovements).values({ companyId: ctx.user.companyId, productId: id, warehouseId: warehouse.id, supplierId: null, type: "adjustment", quantity: delta, previousQuantity: localStock.previousQuantity, resultingQuantity: localStock.resultingQuantity, reason: "Correction du stock depuis la fiche produit", createdByUserId: ctx.user.id });
        }
        });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        if (isDuplicateKeyError(error)) throw new TRPCError({ code: "CONFLICT", message: "Cette référence produit existe déjà dans cette entreprise.", cause: error });
        throw error;
      }
      await syncStockAlert(id, ctx.user.companyId);
      await createAudit(ctx.user.id, "Modification", "Produit", id, `Produit ${values.reference} modifié`);
      return { success: true };
    }),
    updatePurchasePrice: permissionProcedure("catalog.price").input(z.object({ id: z.number().int().positive(), purchasePriceCents: z.number().int().min(0) })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const product = (await db.select().from(products).where(and(eq(products.id, input.id), companyScope(products.companyId, ctx.user.companyId))).limit(1))[0];
      if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Produit introuvable." });
      if (ctx.user.role === "seller") {
        const settings = (await db.select().from(saleSettings).limit(1))[0];
        try { assertSellerSensitiveAction(settings, "purchase_price"); } catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Modification du coût d’achat non autorisée." }); }
      }
      await db.update(products).set({ purchasePriceCents: input.purchasePriceCents }).where(and(eq(products.id, product.id), companyScope(products.companyId, ctx.user.companyId)));
      await createAudit(ctx.user.id, "Coût d’achat modifié", "Produit", product.id, `${product.reference} : ${moneyLabel(product.purchasePriceCents)} → ${moneyLabel(input.purchasePriceCents)}`);
      return { success: true };
    }),
    remove: permissionProcedure("catalog.manage").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const product = (await db.select({ id: products.id, imageUrl: products.imageUrl, imageThumbUrl: products.imageThumbUrl }).from(products).where(and(eq(products.id, input.id), companyScope(products.companyId, ctx.user.companyId))).limit(1))[0];
      if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Produit introuvable." });
      // Les traces laissées par d'anciennes réinitialisations d'entrepôt ne comptent pas comme un historique.
      const resetTrace = resetTraceMovement();
      const blocking = await db.select({ warehouseId: stockMovements.warehouseId, count: sql<number>`count(*)` }).from(stockMovements).where(and(eq(stockMovements.productId, input.id), companyScope(stockMovements.companyId, ctx.user.companyId), not(resetTrace))).groupBy(stockMovements.warehouseId);
      const otherBlock = blocking.length ? undefined : (await productHistoryBlocks(db, ctx.user.companyId, [input.id])).get(input.id);
      if (otherBlock) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Ce produit ${PRODUCT_BLOCK_LABELS[otherBlock]} et ne peut pas être supprimé.` });
      if (blocking.length) {
        const warehouseRows = await db.select({ id: warehouses.id, name: warehouses.name }).from(warehouses).where(companyScope(warehouses.companyId, ctx.user.companyId));
        const names = blocking.map(row => row.warehouseId == null ? "historique antérieur aux entrepôts" : warehouseRows.find(w => w.id === row.warehouseId)?.name ?? `entrepôt n°${row.warehouseId}`);
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Ce produit a des mouvements de stock (${names.join(", ")}) et ne peut pas être supprimé. Réinitialisez l’entrepôt concerné ou conservez le produit.` });
      }
      await db.transaction(async (tx: any) => {
        const locked = (await tx.select({ id: products.id, imageUrl: products.imageUrl, imageThumbUrl: products.imageThumbUrl }).from(products).where(and(eq(products.id, input.id), companyScope(products.companyId, ctx.user.companyId))).for("update").limit(1))[0];
        if (!locked) throw new TRPCError({ code: "NOT_FOUND", message: "Produit introuvable." });
        await deleteProductsInTx(tx, ctx.user.companyId, [input.id]);
      });
      const { deleteProductImageFiles } = await import("./productImages");
      await deleteProductImageFiles([product.imageUrl, product.imageThumbUrl]);
      await createAudit(ctx.user.id, "Suppression", "Produit", input.id, "Produit supprimé");
      return { success: true };
    }),
  }),

  categories: router({
    list: permissionProcedure("catalog.view").query(async ({ ctx }) => (await requireDb()).select().from(productCategories).where(companyScope(productCategories.companyId, ctx.user.companyId)).orderBy(productCategories.name)),
    create: permissionProcedure("catalog.manage").input(categoryInput).mutation(async ({ ctx, input }) => { const db = await requireDb(); const attributes = checkedCategoryAttributes(input.attributes) ?? null; try { const result = await db.insert(productCategories).values({ name: input.name, attributes, expiryAlertDays: input.expiryAlertDays ?? null, companyId: ctx.user.companyId }); const id = Number(result[0].insertId); await createAudit(ctx.user.id, "Création", "Catégorie", id, `Catégorie ${input.name} créée`); return { id }; } catch (error) { throw new TRPCError({ code: "CONFLICT", message: "Cette catégorie existe déjà.", cause: error }); } }),
    update: permissionProcedure("catalog.manage").input(categoryInput.extend({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const current = (await db.select().from(productCategories).where(and(eq(productCategories.id, input.id), companyScope(productCategories.companyId, ctx.user.companyId))).limit(1))[0];
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Catégorie introuvable." });
      const attributes = checkedCategoryAttributes(input.attributes);
      try {
        await db.transaction(async tx => {
          await tx.update(productCategories).set({ name: input.name, ...(attributes !== undefined ? { attributes } : {}), ...(input.expiryAlertDays !== undefined ? { expiryAlertDays: input.expiryAlertDays } : {}) }).where(and(eq(productCategories.id, input.id), companyScope(productCategories.companyId, ctx.user.companyId)));
          await tx.update(products).set({ category: input.name, categoryId: input.id }).where(and(or(eq(products.categoryId, input.id), and(isNull(products.categoryId), eq(products.category, current.name))), companyScope(products.companyId, ctx.user.companyId)));
        });
        await createAudit(ctx.user.id, "Modification", "Catégorie", input.id, current.name === input.name ? `Catégorie ${input.name} modifiée${attributes !== undefined ? ` (${attributes?.length ?? 0} caractéristique(s))` : ""}` : `Catégorie ${current.name} renommée en ${input.name}`);
        return { success: true };
      } catch (error) { throw new TRPCError({ code: "CONFLICT", message: "Cette catégorie existe déjà.", cause: error }); }
    }),
    remove: permissionProcedure("catalog.manage").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const current = (await db.select().from(productCategories).where(and(eq(productCategories.id, input.id), companyScope(productCategories.companyId, ctx.user.companyId))).limit(1))[0];
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Catégorie introuvable." });
      const usedBy = await db.select({ id: products.id }).from(products).where(and(or(eq(products.categoryId, input.id), and(isNull(products.categoryId), eq(products.category, current.name))), companyScope(products.companyId, ctx.user.companyId))).limit(1);
      if (!categoryCanBeRemoved(usedBy.length)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette catégorie est utilisée par des produits et ne peut pas être supprimée." });
      await db.delete(productCategories).where(and(eq(productCategories.id, input.id), companyScope(productCategories.companyId, ctx.user.companyId)));
      await createAudit(ctx.user.id, "Suppression", "Catégorie", input.id, `Catégorie ${current.name} supprimée`);
      return { success: true };
    }),
  }),

  /** Paramètres › Types de produits : profils proposés dans la fiche produit. */
  productTypes: router({
    get: protectedProcedure.query(async ({ ctx }) => {
      const db = await requireDb();
      const row = (await db.select({ enabledProductTypes: saleSettings.enabledProductTypes, expiryAlertDays: saleSettings.expiryAlertDays, variantsEnabled: saleSettings.variantsEnabled }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
      const usage = await db.select({ productType: products.productType, count: sql<number>`count(*)` }).from(products).where(companyScope(products.companyId, ctx.user.companyId)).groupBy(products.productType);
      return { enabled: parseEnabledProductTypes(row?.enabledProductTypes), expiryAlertDays: row?.expiryAlertDays ?? DEFAULT_EXPIRY_ALERT_DAYS, variantsEnabled: Boolean(row?.variantsEnabled), modelCount: Number((await db.select({ count: sql<number>`count(*)` }).from(productModels).where(companyScope(productModels.companyId, ctx.user.companyId)))[0]?.count ?? 0), usage: Object.fromEntries(usage.map(item => [item.productType, Number(item.count)])) as Partial<Record<ProductType, number>> };
    }),
    save: adminProcedure.input(z.object({ enabled: z.array(z.enum(OPTIONAL_PRODUCT_TYPES)).max(OPTIONAL_PRODUCT_TYPES.length), expiryAlertDays: z.number().int().min(0).max(MAX_EXPIRY_ALERT_DAYS).optional(), variantsEnabled: z.boolean().optional() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const current = (await db.select({ enabledProductTypes: saleSettings.enabledProductTypes, variantsEnabled: saleSettings.variantsEnabled }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
      const previous = parseEnabledProductTypes(current?.enabledProductTypes);
      for (const type of input.enabled) if (!previous.includes(type)) await assertModuleAllowed(db, ctx.user.companyId, type as PlanModuleId);
      if (input.variantsEnabled && !current?.variantsEnabled) await assertModuleAllowed(db, ctx.user.companyId, "variants");
      const value = serializeEnabledProductTypes(input.enabled);
      const changes = { enabledProductTypes: value, ...(input.expiryAlertDays !== undefined ? { expiryAlertDays: input.expiryAlertDays } : {}), ...(input.variantsEnabled !== undefined ? { variantsEnabled: input.variantsEnabled } : {}), updatedByUserId: ctx.user.id };
      const row = (await db.select({ id: saleSettings.id }).from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
      if (row) await db.update(saleSettings).set(changes).where(eq(saleSettings.id, row.id));
      else await db.insert(saleSettings).values({ companyId: ctx.user.companyId!, ...changes });
      await createAudit(ctx.user.id, "Modification", "Paramètres", null, `Types de produits : ${input.enabled.length ? input.enabled.map(type => PRODUCT_TYPE_LABELS[type].label).join(", ") : "simple uniquement"}${input.variantsEnabled !== undefined ? ` · variantes ${input.variantsEnabled ? "activées" : "désactivées"}` : ""}${input.expiryAlertDays !== undefined ? ` · alerte péremption ${input.expiryAlertDays} j` : ""}`);
      return { enabled: parseEnabledProductTypes(value) };
    }),
  }),

  units: router({
    list: permissionProcedure("catalog.view").query(async ({ ctx }) => (await requireDb()).select().from(productUnits).where(companyScope(productUnits.companyId, ctx.user.companyId)).orderBy(productUnits.name)),
    create: permissionProcedure("catalog.manage").input(unitInput).mutation(async ({ ctx, input }) => { const db = await requireDb(); try { const result = await db.insert(productUnits).values({ ...input, companyId: ctx.user.companyId }); const id = Number(result[0].insertId); await createAudit(ctx.user.id, "Création", "Unité", id, `Unité ${input.name} créée`); return { id }; } catch (error) { throw new TRPCError({ code: "CONFLICT", message: "Cette unité existe déjà.", cause: error }); } }),
    update: permissionProcedure("catalog.manage").input(unitInput.extend({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const current = (await db.select().from(productUnits).where(and(eq(productUnits.id, input.id), companyScope(productUnits.companyId, ctx.user.companyId))).limit(1))[0];
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Unité introuvable." });
      try {
        await db.transaction(async tx => {
          await tx.update(productUnits).set({ name: input.name }).where(and(eq(productUnits.id, input.id), companyScope(productUnits.companyId, ctx.user.companyId)));
          await tx.update(products).set({ unit: input.name, unitId: input.id }).where(and(or(eq(products.unitId, input.id), and(isNull(products.unitId), eq(products.unit, current.name))), companyScope(products.companyId, ctx.user.companyId)));
        });
        await createAudit(ctx.user.id, "Modification", "Unité", input.id, `Unité ${current.name} renommée en ${input.name}`);
        return { success: true };
      } catch (error) { throw new TRPCError({ code: "CONFLICT", message: "Cette unité existe déjà.", cause: error }); }
    }),
    remove: permissionProcedure("catalog.manage").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const current = (await db.select().from(productUnits).where(and(eq(productUnits.id, input.id), companyScope(productUnits.companyId, ctx.user.companyId))).limit(1))[0];
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Unité introuvable." });
      const usedBy = await db.select({ id: products.id }).from(products).where(and(or(eq(products.unitId, input.id), and(isNull(products.unitId), eq(products.unit, current.name))), companyScope(products.companyId, ctx.user.companyId))).limit(1);
      if (usedBy.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Cette unité est utilisée par des produits et ne peut pas être supprimée." });
      await db.delete(productUnits).where(and(eq(productUnits.id, input.id), companyScope(productUnits.companyId, ctx.user.companyId)));
      await createAudit(ctx.user.id, "Suppression", "Unité", input.id, `Unité ${current.name} supprimée`);
      return { success: true };
    }),
  }),

  suppliers: router({
    list: protectedProcedure.query(({ ctx }) => listSuppliers(ctx.user.companyId)),
    create: permissionProcedure("purchasing.manage").input(supplierInput.extend(duplicateOptionsInput)).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { options, values } = splitDuplicateOptions(input);
      const existingRows = await db.select().from(suppliers).where(companyScope(suppliers.companyId, ctx.user.companyId));
      const plan = planCreation("supplier", values, existingRows, options);
      if (plan.reuse) {
        const existing = existingRows.find(row => row.id === plan.reuse!.id)!;
        const patch = options.onDuplicate === "complete" ? missingFields(existing, values, ["email", "phone", "address", "taxNumber", "notes", "otherReference"]) : {};
        if (Object.keys(patch).length) { await db.update(suppliers).set(patch).where(and(eq(suppliers.id, existing.id), companyScope(suppliers.companyId, ctx.user.companyId))); await createAudit(ctx.user.id, "Modification", "Fournisseur", existing.id, `Fournisseur ${existing.name} complété (import)`); }
        return { success: true, id: existing.id, duplicateOf: existing.id, action: Object.keys(patch).length ? "completed" as const : "skipped" as const };
      }
      const result = await db.insert(suppliers).values({ ...values, companyId: ctx.user.companyId });
      const supplierId = Number(result[0].insertId);
      await createAudit(ctx.user.id, "Création", "Fournisseur", supplierId, `Fournisseur ${values.name} créé${options.allowSharedPhone ? " (téléphone partagé confirmé)" : ""}`);
      return { success: true, id: supplierId, duplicateOf: null, action: "created" as const };
    }),
    update: adminProcedure.input(supplierInput.extend({ id: z.number().int().positive(), allowSharedPhone: z.boolean().optional() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { id, allowSharedPhone, ...values } = input;
      const rows = await db.select().from(suppliers).where(companyScope(suppliers.companyId, ctx.user.companyId));
      const current = rows.find(row => row.id === id);
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Fournisseur introuvable." });
      assertUpdateAllowed("supplier", id, current, values, rows, allowSharedPhone);
      await db.update(suppliers).set(values).where(and(eq(suppliers.id, id), companyScope(suppliers.companyId, ctx.user.companyId)));
      await createAudit(ctx.user.id, "Modification", "Fournisseur", id, `Fournisseur ${values.name} modifié`);
      return { success: true };
    }),
    remove: permissionProcedure("purchasing.manage").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const supplier = (await db.select().from(suppliers).where(and(eq(suppliers.id, input.id), companyScope(suppliers.companyId, ctx.user.companyId))).limit(1))[0];
      if (!supplier) throw new TRPCError({ code: "NOT_FOUND", message: "Fournisseur introuvable." });
      const linkedProduct = await db.select({ id: products.id }).from(products).where(and(eq(products.supplierId, input.id), companyScope(products.companyId, ctx.user.companyId))).limit(1);
      if (linkedProduct.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Ce fournisseur est rattaché à des produits. Détachez-les avant suppression." });
      const linkedOrder = await db.select({ id: purchaseOrders.id }).from(purchaseOrders).where(and(eq(purchaseOrders.supplierId, input.id), companyScope(purchaseOrders.companyId, ctx.user.companyId))).limit(1);
      if (linkedOrder.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Ce fournisseur possède un historique de bons de commande et ne peut pas être supprimé." });
      await db.delete(suppliers).where(and(eq(suppliers.id, input.id), companyScope(suppliers.companyId, ctx.user.companyId)));
      await createAudit(ctx.user.id, "Suppression", "Fournisseur", input.id, `Fournisseur ${supplier.name} supprimé`);
      return { success: true };
    }),
  }),

  purchaseOrders: router({
    /** Bons d'un entrepôt (ou de tous ceux de l'utilisateur sans filtre) ; les anciens bons sans entrepôt relèvent de l'entrepôt principal. */
    list: protectedProcedure.input(z.object({ warehouseId: z.number().int().positive().optional() }).optional()).query(async ({ ctx, input }) => {
      const db = await requireDb();
      const scope = await purchaseOrderWarehouseScope(db, ctx.user, input?.warehouseId);
      const orders = await db.select().from(purchaseOrders).where(and(companyScope(purchaseOrders.companyId, ctx.user.companyId), scope.where)).orderBy(desc(purchaseOrders.createdAt));
      if (!orders.length) return [];
      const orderIds = new Set(orders.map(order => order.id));
      const [rows, supplierRows] = await Promise.all([
        db.select().from(purchaseOrderItems).where(inArray(purchaseOrderItems.purchaseOrderId, orders.map(order => order.id))).then(items => withProductTypes(db, ctx.user.companyId, items)),
        db.select().from(suppliers).where(companyScope(suppliers.companyId, ctx.user.companyId)),
      ]);
      return orders.map(order => ({ ...order, warehouse: scope.warehouseOf(order.warehouseId), supplier: supplierRows.find(supplier => supplier.id === order.supplierId) ?? null, items: rows.filter(item => orderIds.has(item.purchaseOrderId) && item.purchaseOrderId === order.id) }));
    }),
    listBySupplier: protectedProcedure.input(z.object({ supplierId: z.number().int().positive() })).query(async ({ ctx, input }) => {
      const db = await requireDb();
      const supplier = (await db.select().from(suppliers).where(and(eq(suppliers.id, input.supplierId), companyScope(suppliers.companyId, ctx.user.companyId))).limit(1))[0];
      if (!supplier) return [];
      const scope = await purchaseOrderWarehouseScope(db, ctx.user);
      const orders = await db.select().from(purchaseOrders).where(and(eq(purchaseOrders.supplierId, input.supplierId), companyScope(purchaseOrders.companyId, ctx.user.companyId), scope.where)).orderBy(desc(purchaseOrders.createdAt));
      if (!orders.length) return [];
      const rows = await withProductTypes(db, ctx.user.companyId, await db.select().from(purchaseOrderItems).where(inArray(purchaseOrderItems.purchaseOrderId, orders.map(order => order.id))));
      return orders.map(order => ({ ...order, warehouse: scope.warehouseOf(order.warehouseId), items: rows.filter(item => item.purchaseOrderId === order.id) }));
    }),
    get: permissionProcedure("customers.view").input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
      const db = await requireDb();
      const order = (await db.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, input.id), companyScope(purchaseOrders.companyId, ctx.user.companyId))).limit(1))[0];
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Bon de commande introuvable." }); const orderWarehouse = await assertPurchaseOrderWarehouse(db, ctx.user, order);
      const [supplier, items] = await Promise.all([
        db.select().from(suppliers).where(and(eq(suppliers.id, order.supplierId), companyScope(suppliers.companyId, ctx.user.companyId))).limit(1),
        db.select().from(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, order.id)).then(rows => withProductTypes(db, ctx.user.companyId, rows)),
      ]);
      return { ...order, warehouse: { id: orderWarehouse.id, name: orderWarehouse.name, code: orderWarehouse.code }, supplier: supplier[0] ?? null, items };
    }),
    create: permissionProcedure("purchasing.manage").input(z.object({
      supplierId: z.number().int().positive(),
      warehouseId: z.number().int().positive().optional(),
      notes: z.string().trim().max(2000).nullable().optional(),
      expectedDeliveryDate: z.coerce.date().nullable().optional(),
      /** Ligne en conditionnement (carton…) : quantité en unités de base, prix = prix d'achat du conditionnement. */
      items: z.array(z.object({ productId: z.number().int().positive(), quantity: quantitySchema({ max: MAX_QUANTITY }), unitPriceCents: z.number().int().min(0).max(MAX_CENTS).optional(), packagingId: z.number().int().positive().nullable().optional() })).min(1).max(100),
      deliveryFeeCents: z.number().int().min(0).max(MAX_CENTS).default(0),
    })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const supplier = (await db.select().from(suppliers).where(and(eq(suppliers.id, input.supplierId), companyScope(suppliers.companyId, ctx.user.companyId))).limit(1))[0];
      if (!supplier) throw new TRPCError({ code: "NOT_FOUND", message: "Fournisseur introuvable." });
      const receivingWarehouse = await assertSellerWarehouseAccess(db, ctx.user, input.warehouseId ?? (await getDefaultWarehouse(db, ctx.user.companyId)).id, { requireActive: true });
      const settings = (await db.select().from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
      const catalog = await db.select().from(products).where(companyScope(products.companyId, ctx.user.companyId));
      const packagingIds = input.items.map(item => item.packagingId).filter((id): id is number => id != null);
      const packagingRows = packagingIds.length ? await db.select().from(productPackagings).where(and(inArray(productPackagings.id, packagingIds), companyScope(productPackagings.companyId, ctx.user.companyId))) : [];
      const selected = input.items.map(item => {
        const product = catalog.find(value => value.id === item.productId);
        if (!product) throw new TRPCError({ code: "BAD_REQUEST", message: "Produit introuvable." });
        assertStockTracked(product, "une commande fournisseur");
        const packaging = item.packagingId ? packagingRows.find(row => row.id === item.packagingId && row.productId === product.id) : null;
        if (item.packagingId && !packaging) throw new TRPCError({ code: "BAD_REQUEST", message: `Le conditionnement choisi pour ${product.name} n’existe plus.` });
        if (packaging) {
          if (!Number.isInteger(roundQty(item.quantity / packaging.unitsPerPackage))) throw new TRPCError({ code: "BAD_REQUEST", message: `${product.name} : commandez un nombre entier de « ${packaging.name} ».` });
          const packagePriceCents = item.unitPriceCents ?? packagingPrices(packaging, product).purchasePriceCents;
          const packs = item.quantity / packaging.unitsPerPackage;
          return { product, quantity: item.quantity, unitPriceCents: Math.round(packagePriceCents / packaging.unitsPerPackage), lineTotalCents: packs * packagePriceCents, packagingFields: { packagingName: packaging.name, unitsPerPackage: packaging.unitsPerPackage, packagePriceCents } };
        }
        const invalid = quantityError(product, item.quantity);
        if (invalid) throw new TRPCError({ code: "BAD_REQUEST", message: invalid });
        const unitPriceCents = item.unitPriceCents ?? product.purchasePriceCents;
        return { product, quantity: item.quantity, unitPriceCents, lineTotalCents: Math.round(item.quantity * unitPriceCents), packagingFields: {} };
      });
      // Produits réglementés : l'entreprise doit détenir une autorisation d'achat valide.
      await assertPurchaseAuthorizations(db, ctx.user.companyId, selected.map(item => item.product));
      const subtotalCents = selected.reduce((sum, item) => sum + item.lineTotalCents, 0);
      const totals = calculateCommercialTotals({ subtotalCents, vatRateBasisPoints: settings?.vatEnabled ? settings.vatRateBasisPoints : 0, deliveryFeeCents: input.deliveryFeeCents });
      const orderNumber = `BC-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const orderId = await db.transaction(async tx => {
        const result = await tx.insert(purchaseOrders).values({ companyId: ctx.user.companyId, orderNumber, supplierId: input.supplierId, warehouseId: receivingWarehouse.id, subtotalCents: totals.subtotalCents, vatRateBasisPoints: totals.vatRateBasisPoints, vatCents: totals.vatCents, deliveryFeeCents: totals.deliveryFeeCents, totalCents: totals.totalCents, notes: input.notes ?? null, expectedDeliveryDate: input.expectedDeliveryDate ?? null, createdByUserId: ctx.user.id });
        const id = Number(result[0].insertId);
        await tx.insert(purchaseOrderItems).values(selected.map(item => ({ ...item.packagingFields, purchaseOrderId: id, productId: item.product.id, productName: item.product.name, productReference: item.product.reference, unit: item.product.unit, quantity: item.quantity, purchasePriceCents: item.unitPriceCents, lineTotalCents: item.lineTotalCents })));
        return id;
      });
      await createAudit(ctx.user.id, "Création", "Bon de commande", orderId, `Bon ${orderNumber} créé pour ${supplier.name}`);
      return { id: orderId, orderNumber, totalCents: totals.totalCents, vatCents: totals.vatCents, deliveryFeeCents: totals.deliveryFeeCents };
    }),
    updateDetails: permissionProcedure("purchasing.manage").input(z.object({ id: z.number().int().positive(), notes: z.string().trim().max(2000).nullable(), expectedDeliveryDate: z.coerce.date().nullable(), deliveryFeeCents: z.number().int().min(0).max(MAX_CENTS).optional() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const order = (await db.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, input.id), companyScope(purchaseOrders.companyId, ctx.user.companyId))).limit(1))[0];
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Bon de commande introuvable." }); const orderWarehouse = await assertPurchaseOrderWarehouse(db, ctx.user, order);
      if (order.status === "received" || order.status === "cancelled") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Ce bon ne peut plus être modifié." });
      const update = input.deliveryFeeCents === undefined ? { notes: input.notes, expectedDeliveryDate: input.expectedDeliveryDate } : { notes: input.notes, expectedDeliveryDate: input.expectedDeliveryDate, deliveryFeeCents: input.deliveryFeeCents, totalCents: order.subtotalCents + order.vatCents + input.deliveryFeeCents };
      await db.update(purchaseOrders).set(update).where(and(eq(purchaseOrders.id, input.id), companyScope(purchaseOrders.companyId, ctx.user.companyId)));
      await createAudit(ctx.user.id, "Modification", "Bon de commande", input.id, `Bon ${order.orderNumber} mis à jour`);
      return { success: true };
    }),
    remove: permissionProcedure("purchasing.manage").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const order = (await db.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, input.id), companyScope(purchaseOrders.companyId, ctx.user.companyId))).limit(1))[0];
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Bon de commande introuvable." }); const orderWarehouse = await assertPurchaseOrderWarehouse(db, ctx.user, order);
      if (order.status !== "draft" && order.status !== "cancelled") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Seuls les bons en attente ou annulés peuvent être supprimés." });
      await db.transaction(async tx => {
        await tx.delete(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, input.id));
        await tx.delete(purchaseOrders).where(and(eq(purchaseOrders.id, input.id), companyScope(purchaseOrders.companyId, ctx.user.companyId)));
      });
      await createAudit(ctx.user.id, "Suppression", "Bon de commande", input.id, `Bon ${order.orderNumber} supprimé`);
      return { success: true };
    }),
    markSent: permissionProcedure("purchasing.manage").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const order = (await db.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, input.id), companyScope(purchaseOrders.companyId, ctx.user.companyId))).limit(1))[0];
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Bon de commande introuvable." }); const orderWarehouse = await assertPurchaseOrderWarehouse(db, ctx.user, order);
      if (order.status === "received" || order.status === "cancelled") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Ce bon ne peut plus être marqué comme envoyé." });
      if (order.status !== "sent") {
        await db.update(purchaseOrders).set({ status: "sent" }).where(and(eq(purchaseOrders.id, input.id), companyScope(purchaseOrders.companyId, ctx.user.companyId)));
        await createAudit(ctx.user.id, "Envoi", "Bon de commande", input.id, `Bon ${order.orderNumber} marqué comme envoyé`);
      }
      return { success: true, status: "sent" as const };
    }),
    cancel: permissionProcedure("purchasing.manage").input(z.object({ id: z.number().int().positive(), reason: z.string().trim().min(3).max(2000) })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const order = (await db.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, input.id), companyScope(purchaseOrders.companyId, ctx.user.companyId))).limit(1))[0];
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Bon de commande introuvable." }); const orderWarehouse = await assertPurchaseOrderWarehouse(db, ctx.user, order);
      if (order.status === "received") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Un bon entièrement reçu ne peut pas être annulé." });
      await db.update(purchaseOrders).set({ status: "cancelled", cancellationReason: input.reason, cancelledAt: new Date() }).where(and(eq(purchaseOrders.id, input.id), companyScope(purchaseOrders.companyId, ctx.user.companyId)));
      await createAudit(ctx.user.id, "Annulation", "Bon de commande", input.id, `Bon ${order.orderNumber} annulé : ${input.reason}`);
      return { success: true, status: "cancelled" as const };
    }),
    receive: permissionProcedure("purchasing.manage").input(z.object({ id: z.number().int().positive(), lines: z.array(z.object({ id: z.number().int().positive(), quantity: quantitySchema({ max: MAX_QUANTITY }), lotNumber: z.string().trim().min(1).max(80).optional(), expiryDate: z.string().refine(isIsoDateOnly, "Date invalide (AAAA-MM-JJ). ").nullable().optional(), serialNumbers: z.array(z.string().max(MAX_SERIAL_LENGTH)).max(MAX_SERIALS_PER_OPERATION).optional() })).min(1).max(100) })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const order = (await db.select().from(purchaseOrders).where(and(eq(purchaseOrders.id, input.id), companyScope(purchaseOrders.companyId, ctx.user.companyId))).limit(1))[0];
      if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Bon de commande introuvable." }); const orderWarehouse = await assertPurchaseOrderWarehouse(db, ctx.user, order);
      if (order.status === "cancelled") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Un bon annulé ne peut pas être réceptionné." });
      if (order.status === "received") return { success: true, alreadyReceived: true, status: "received" as const };
      const items = await db.select().from(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, input.id));
      if (!items.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Ce bon ne contient aucun produit à réceptionner." });
      const requestedByItemId = new Map(input.lines.map(line => [line.id, line.quantity]));
      const lotByItemId = new Map(input.lines.map(line => [line.id, line]));
      if (requestedByItemId.size !== input.lines.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Une ligne ne peut être réceptionnée qu’une seule fois dans la même opération." });
      for (const line of input.lines) {
        const item = items.find(value => value.id === line.id);
        if (!item) throw new TRPCError({ code: "BAD_REQUEST", message: "Une ligne sélectionnée n’appartient pas à ce bon." });
          if (line.quantity > roundQty(item.quantity - item.receivedQuantity)) throw new TRPCError({ code: "BAD_REQUEST", message: `La quantité reçue dépasse le reliquat de ${item.productName}.` });
          if (line.expiryDate && !line.lotNumber) throw new TRPCError({ code: "BAD_REQUEST", message: "Un numéro de lot est requis lorsqu’une date de péremption est renseignée." });
      }
      const result = await db.transaction(async tx => {
        const receivingWarehouse = await assertSellerWarehouseAccess(tx, ctx.user, order.warehouseId ?? (await getDefaultWarehouse(tx, ctx.user.companyId)).id, { requireActive: true });
        const containerLines: Array<{ productId: number; quantity: number }> = [];
        const containerProducts: Array<{ id: number; containerId: number | null; containerQuantity: number }> = [];
        for (const item of items.filter(value => requestedByItemId.has(value.id))) {
          const receivedNow = requestedByItemId.get(item.id) ?? 0;
          const product = (await tx.select().from(products).where(and(eq(products.id, item.productId), companyScope(products.companyId, ctx.user.companyId))).limit(1))[0];
          if (!product) throw new TRPCError({ code: "NOT_FOUND", message: `Produit ${item.productName} introuvable.` });
          assertStockTracked(product, "une réception");
          if (product.containerId && (requestedByItemId.get(item.id) ?? 0) > 0) { containerLines.push({ productId: product.id, quantity: requestedByItemId.get(item.id) ?? 0 }); containerProducts.push(product); }
          if (receivedNow > 0) await assertPurchaseAuthorizations(tx, ctx.user.companyId, [product]);
          { const invalid = Number.isInteger(item.quantity) ? quantityError(product, receivedNow) : null; if (invalid) throw new TRPCError({ code: "BAD_REQUEST", message: invalid }); }
          // Profil « Lot et péremption » : chaque entrée garde son lot et sa date.
          if (receivedNow > 0 && product.productType === "lot") { const lot = lotByItemId.get(item.id); if (!lot?.lotNumber || !lot.expiryDate) throw new TRPCError({ code: "BAD_REQUEST", message: `${item.productName} : le numéro de lot et la date de péremption sont obligatoires.` }); }
          const resultingQuantity = roundQty(product.quantity + receivedNow);
          if (receivedNow > 0 && product.productType === "serial" && (lotByItemId.get(item.id)?.serialNumbers?.length ?? 0) !== receivedNow) throw new TRPCError({ code: "BAD_REQUEST", message: `${item.productName} : saisissez un numéro de série par unité reçue (${receivedNow} attendu(s)).` });
          const localStock = await creditWarehouseStock(tx, ctx.user.companyId, receivingWarehouse.id, product.id, receivedNow, item.purchasePriceCents);
          if (receivedNow > 0 && product.productType === "serial") await receiveSerials(tx, { companyId: ctx.user.companyId!, productId: product.id, warehouseId: receivingWarehouse.id, serialNumbers: lotByItemId.get(item.id)?.serialNumbers ?? [], expectedCount: receivedNow, unitCostCents: item.purchasePriceCents, supplierId: order.supplierId, detail: `Réception ${order.orderNumber ?? `BC ${order.id}`}`, userId: ctx.user.id });
          const receiptLine = lotByItemId.get(item.id);
          const unitCostCents = item.purchasePriceCents;
          const updatedCost = weightedAverageCost(product.quantity, product.purchasePriceCents, receivedNow, unitCostCents);
          await tx.update(products).set({ quantity: resultingQuantity, purchasePriceCents: updatedCost }).where(and(eq(products.id, product.id), companyScope(products.companyId, ctx.user.companyId)));
          if (receiptLine?.lotNumber && product.productType === "lot") await tx.insert(stockLots).values({ companyId: ctx.user.companyId!, warehouseId: receivingWarehouse.id, productId: product.id, lotNumber: receiptLine.lotNumber, expiryDate: receiptLine.expiryDate ?? null, quantity: receivedNow, unitCostCents });
          const quantityUpdate = await tx.update(purchaseOrderItems).set({ receivedQuantity: roundQty(item.receivedQuantity + receivedNow) }).where(and(eq(purchaseOrderItems.id, item.id), eq(purchaseOrderItems.purchaseOrderId, input.id), eq(purchaseOrderItems.receivedQuantity, item.receivedQuantity)));
          const affected = Number((quantityUpdate as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0);
          if (!affected) throw new TRPCError({ code: "CONFLICT", message: "Ce bon a été modifié. Actualisez la page avant de poursuivre." });
          await tx.insert(stockMovements).values({ companyId: ctx.user.companyId, productId: product.id, warehouseId: receivingWarehouse.id, supplierId: order.supplierId, type: "entry", quantity: receivedNow, previousQuantity: localStock.previousQuantity, resultingQuantity: localStock.resultingQuantity, reason: `${roundQty(item.receivedQuantity + receivedNow) >= item.quantity ? "Réception" : "Réception partielle"} du bon ${order.orderNumber}`, createdByUserId: ctx.user.id });
        }
        // Emballages consignés reçus avec la marchandise : dus au fournisseur.
        await recordPurchaseContainers(tx, ctx.user, { purchaseOrderId: input.id, supplierId: order.supplierId, warehouseId: receivingWarehouse.id, lines: containerLines, productRows: containerProducts });
        const complete = items.every(item => roundQty(item.receivedQuantity + (requestedByItemId.get(item.id) ?? 0)) >= item.quantity);
        const status = complete ? "received" : "sent";
        await tx.update(purchaseOrders).set({ status, receivedAt: complete ? new Date() : null }).where(and(eq(purchaseOrders.id, input.id), companyScope(purchaseOrders.companyId, ctx.user.companyId)));
        return { status, complete };
      });
      await createAudit(ctx.user.id, "Réception", "Bon de commande", input.id, `${result.complete ? "Réception complète" : "Réception partielle"} du bon ${order.orderNumber}`);
      // Dette fournisseur : créée à la première réception, ajustée aux réceptions suivantes.
      await syncBillForPurchaseOrder(db, ctx.user.companyId!, input.id, ctx.user.id);
      return { success: true, alreadyReceived: false, status: result.status, complete: result.complete };
    }),
  }),

  movements: router({
    list: protectedProcedure.input(z.object({ warehouseId: z.number().int().positive().optional() }).optional()).query(async ({ ctx, input }) => {
      const db = await requireDb();
      if (input?.warehouseId) await assertSellerWarehouseAccess(db, ctx.user, input.warehouseId, { requireActive: true });
      return listMovements(ctx.user.companyId, 100, input?.warehouseId);
    }),
    create: permissionProcedure("stock.adjust").input(z.object({
      productId: z.number().int().positive(),
      warehouseId: z.number().int().positive().optional(),
      supplierId: z.number().int().positive().nullable(),
      type: z.enum(["entry", "exit", "adjustment"]),
      quantity: signedQuantitySchema(),
      reason: z.string().trim().min(3).max(255),
      /** Entrée d'un produit suivi par lot : numéro et date de péremption obligatoires. */
      lotNumber: z.string().trim().min(1).max(80).optional(),
      expiryDate: z.string().refine(isIsoDateOnly, "Date de péremption invalide.").optional(),
      /** Produit à numéros de série : numéros qui entrent (un par unité) ou qui sortent. */
      serialNumbers: z.array(z.string().max(MAX_SERIAL_LENGTH)).max(MAX_SERIALS_PER_OPERATION).optional(),
    })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      if (input.supplierId !== null) {
        const supplier = (await db.select({ id: suppliers.id }).from(suppliers).where(and(eq(suppliers.id, input.supplierId), companyScope(suppliers.companyId, ctx.user.companyId))).limit(1))[0];
        if (!supplier) throw new TRPCError({ code: "NOT_FOUND", message: "Fournisseur introuvable." });
      }
      if (ctx.user.role === "seller") {
        if (input.type !== "adjustment" || input.supplierId !== null) throw new TRPCError({ code: "FORBIDDEN", message: "Un vendeur ne peut enregistrer qu’une correction de stock sans fournisseur." });
        const settings = (await db.select().from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
        try { assertSellerSensitiveAction(settings, "stock_correction"); } catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Correction de stock non autorisée." }); }
      }
      await db.transaction(async tx => {
        const warehouse = await assertSellerWarehouseAccess(tx, ctx.user, input.warehouseId ?? (await getDefaultWarehouse(tx, ctx.user.companyId)).id, { requireActive: true });
        const row = await tx.select().from(products).where(and(eq(products.id, input.productId), companyScope(products.companyId, ctx.user.companyId))).limit(1);
        const product = row[0];
        if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Produit introuvable." });
        { const invalid = quantityError(product, Math.abs(input.quantity)); if (invalid) throw new TRPCError({ code: "BAD_REQUEST", message: invalid }); }
        const signedQuantity = signedMovementQuantity(input.type, input.quantity);
        let resultingQuantity: number;
        assertStockTracked(product, "un mouvement de stock");
        try {
          resultingQuantity = resultingStock(product.quantity, input.type, input.quantity);
        } catch (error) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Mouvement invalide." });
        }
        if (signedQuantity > 0 && product.productType === "lot" && (!input.lotNumber || !input.expiryDate)) throw new TRPCError({ code: "BAD_REQUEST", message: `${product.name} est suivi par lot : indiquez le numéro de lot et la date de péremption.` });
        if (signedQuantity > 0 && product.productType === "serial" && (input.serialNumbers?.length ?? 0) !== signedQuantity) throw new TRPCError({ code: "BAD_REQUEST", message: `${product.name} est suivi par numéro de série : saisissez un numéro par unité (${signedQuantity} attendu(s), ${input.serialNumbers?.length ?? 0} saisi(s)).` });
        const localStock = signedQuantity > 0
          ? await creditWarehouseStock(tx, ctx.user.companyId, warehouse.id, product.id, signedQuantity)
          : await debitWarehouseStock(tx, ctx.user.companyId, warehouse.id, product.id, Math.abs(signedQuantity), { label: product.name, serials: { mode: "explicit", preferred: input.serialNumbers, status: "removed", detail: input.reason, userId: ctx.user.id } });
        if (signedQuantity > 0 && product.productType === "serial") await receiveSerials(tx, { companyId: ctx.user.companyId!, productId: product.id, warehouseId: warehouse.id, serialNumbers: input.serialNumbers ?? [], expectedCount: signedQuantity, unitCostCents: product.purchasePriceCents, supplierId: input.supplierId, detail: input.reason, userId: ctx.user.id });
        const movedSerials: string[] = signedQuantity > 0 ? input.serialNumbers ?? [] : (localStock as { serialNumbers?: string[] }).serialNumbers ?? [];
        if (signedQuantity > 0 && input.lotNumber && product.productType === "lot") await creditLot(tx, ctx.user.companyId, warehouse.id, product.id, { lotNumber: input.lotNumber, expiryDate: input.expiryDate ?? null, quantity: signedQuantity, unitCostCents: product.purchasePriceCents });
        await tx.update(products).set({ quantity: resultingQuantity }).where(and(eq(products.id, product.id), companyScope(products.companyId, ctx.user.companyId)));
        await tx.insert(stockMovements).values({
          companyId: ctx.user.companyId,
          productId: product.id,
          warehouseId: warehouse.id,
          supplierId: input.supplierId,
          type: input.type,
          quantity: signedQuantity,
          previousQuantity: localStock.previousQuantity,
          resultingQuantity: localStock.resultingQuantity,
          reason: (movedSerials.length ? `${input.reason} — N° ${movedSerials.join(", ")}` : input.reason).slice(0, 255),
          createdByUserId: ctx.user.id,
        });
        await tx.insert(auditLogs).values({
          companyId: ctx.user.companyId,
          actorUserId: ctx.user.id,
          action: "Mouvement enregistré",
          entityType: "Mouvement de stock",
          entityId: String(product.id),
          detail: `${input.type} de ${Math.abs(signedQuantity)} ${product.unit} pour ${product.reference} dans ${warehouse.code} : ${input.reason}`,
        });
      });
      await syncStockAlert(input.productId, ctx.user.companyId);
      return { success: true };
    }),
  }),

  bulkDelete: router({
    preview: adminProcedure.input(bulkDeleteSelectionInput).query(async ({ ctx, input }) => inspectBulkDeleteSelection(await requireDb(), ctx.user.companyId, input.resource, input.ids)),
    execute: adminProcedure.input(bulkDeleteSelectionInput.extend({ confirmation: z.string().max(40) })).mutation(async ({ ctx, input }) => {
      if (!hasBulkDeleteConfirmation(input.confirmation)) throw new TRPCError({ code: "BAD_REQUEST", message: `Saisissez exactement « ${BULK_DELETE_CONFIRMATION} » pour confirmer cette suppression.` });
      const db = await requireDb();
      // Seuls les éléments sans historique sont supprimés ; les éléments protégés sont ignorés et comptés.
      let images: Array<string | null> = [];
      const outcome = await db.transaction(async tx => {
        const preview = await inspectBulkDeleteSelection(tx, ctx.user.companyId, input.resource, input.ids);
        const ids = preview.eligible.map(candidate => candidate.id);
        if (!ids.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Aucun élément de la sélection ne peut être supprimé : ils ont tous un historique." });
        if (input.resource === "products") images = await deleteProductsInTx(tx, ctx.user.companyId, ids);
        if (input.resource === "suppliers") await tx.delete(suppliers).where(and(inArray(suppliers.id, ids), companyScope(suppliers.companyId, ctx.user.companyId)));
        if (input.resource === "customers") await tx.delete(customers).where(and(inArray(customers.id, ids), companyScope(customers.companyId, ctx.user.companyId)));
        if (input.resource === "customers") await tx.delete(authorizations).where(and(eq(authorizations.holder, "customer"), inArray(authorizations.customerId, ids), companyScope(authorizations.companyId, ctx.user.companyId)));
        const labels = preview.eligible.map(candidate => candidate.label).join(" · ");
        await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Suppression groupée", entityType: input.resource === "products" ? "Produits" : input.resource === "suppliers" ? "Fournisseurs" : "Clients", entityId: null, detail: `${ids.length} élément(s) supprimé(s)${preview.blocked.length ? `, ${preview.blocked.length} conservé(s) (historique)` : ""} : ${labels.slice(0, 1400)}` });
        return { success: true, deletedCount: ids.length, skippedCount: preview.blocked.length + preview.missingIds.length };
      });
      if (images.length) { const { deleteProductImageFiles } = await import("./productImages"); await deleteProductImageFiles(images); }
      return outcome;
    }),
  }),

  audit: router({
    list: permissionProcedure("audit.view").query(({ ctx }) => listAuditLogs(ctx.user.companyId)),
    settings: permissionProcedure("audit.view").query(async ({ ctx }) => {
      const { isSettingsAuditEntry } = await import("./settingsAudit");
      return (await listAuditLogs(ctx.user.companyId)).filter(isSettingsAuditEntry);
    }),
  }),

  users: router({
    // Comptes de l’entreprise avec leur statut, leurs rôles de dépôt et leur fiche d’équipe, pour une lecture cohérente avec Équipe et paie.
    list: permissionProcedure("users.manage").query(async ({ ctx }) => {
      const db = await requireDb();
      const [rows, statusRows, depotRows, ficheRows] = await Promise.all([
        listUsers(ctx.user.companyId),
        db.select({ id: users.id, active: users.active }).from(users).where(companyScope(users.companyId, ctx.user.companyId)),
        db.select({ userId: sellerWarehouseAssignments.sellerUserId, role: sellerWarehouseAssignments.warehouseRole, warehouseName: warehouses.name }).from(sellerWarehouseAssignments).leftJoin(warehouses, eq(warehouses.id, sellerWarehouseAssignments.warehouseId)).where(companyScope(sellerWarehouseAssignments.companyId, ctx.user.companyId)),
        db.select({ userId: agents.userId, type: agents.type, jobTitle: agents.jobTitle, active: agents.active }).from(agents).where(companyScope(agents.companyId, ctx.user.companyId)),
      ]);
      return rows.map(row => ({
        ...row,
        active: statusRows.find(item => item.id === row.id)?.active ?? true,
        depotRoles: depotRows.filter(item => item.userId === row.id).map(item => ({ role: item.role, warehouseName: item.warehouseName ?? "Entrepôt" })),
        fiche: ficheRows.find(item => item.userId === row.id && item.active) ?? null,
      }));
    }),
    /** Modifie le nom et l’adresse e-mail d’un compte de l’entreprise. */
    update: adminProcedure.input(z.object({ id: z.number().int().positive(), name: z.string().trim().min(2).max(160), email: z.preprocess(value => typeof value === "string" && !value.trim() ? null : value, z.string().trim().email("Adresse e-mail invalide.").max(320).nullable()) })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const target = (await db.select({ id: users.id, role: users.role }).from(users).where(and(eq(users.id, input.id), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0];
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Utilisateur introuvable dans cette entreprise." });
      const normalized = normalizeAuthEmail(input.email);
      if (normalized) { const taken = (await db.select({ id: users.id }).from(users).where(and(companyScope(users.companyId, ctx.user.companyId), eq(users.emailNormalized, normalized))).limit(2)).find(row => row.id !== target.id); if (taken) throw new TRPCError({ code: "CONFLICT", message: "Cette adresse e-mail est déjà utilisée par un autre compte de l’entreprise." }); }
      if (target.role !== "admin" && target.role !== "manager" && !normalized && !(await db.select({ id: sellerCredentials.id }).from(sellerCredentials).where(eq(sellerCredentials.userId, target.id)).limit(1))[0]) throw new TRPCError({ code: "BAD_REQUEST", message: "Ce compte n’a pas d’identifiant : gardez une adresse e-mail pour qu’il puisse se connecter." });
      if ((target.role === "admin" || target.role === "manager") && !normalized) throw new TRPCError({ code: "BAD_REQUEST", message: "Un administrateur ou un gérant d’entreprise se connecte avec son adresse e-mail : elle est obligatoire." });
      await db.update(users).set({ name: input.name, email: input.email, emailNormalized: normalized }).where(eq(users.id, target.id));
      await db.update(agents).set({ name: input.name }).where(and(companyScope(agents.companyId, ctx.user.companyId), eq(agents.userId, target.id)));
      await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Compte modifié", entityType: "Utilisateur", entityId: String(target.id), detail: `Nom ou e-mail de ${input.name} modifié` });
      return { success: true };
    }),
    /** Retire l’accès d’un compte : il ne peut plus se connecter ; son historique est conservé (réactivable). */
    deactivate: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      if (input.id === ctx.user.id) throw new TRPCError({ code: "BAD_REQUEST", message: "Vous ne pouvez pas retirer votre propre compte." });
      const db = await requireDb();
      const target = (await db.select({ id: users.id, name: users.name, role: users.role }).from(users).where(and(eq(users.id, input.id), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0];
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Utilisateur introuvable dans cette entreprise." });
      const owner = (await db.select({ ownerUserId: companies.ownerUserId }).from(companies).where(eq(companies.id, ctx.user.companyId)).limit(1))[0];
      if (owner?.ownerUserId === target.id) throw new TRPCError({ code: "BAD_REQUEST", message: "Le propriétaire de l’entreprise ne peut pas être retiré." });
      if (target.role === "admin") { const admins = (await db.select({ id: users.id }).from(users).where(and(companyScope(users.companyId, ctx.user.companyId), eq(users.role, "admin"), eq(users.active, true)))).length; if (admins <= 1) throw new TRPCError({ code: "BAD_REQUEST", message: "Le dernier administrateur actif ne peut pas être retiré." }); }
      await db.update(users).set({ active: false }).where(eq(users.id, target.id));
      await db.update(userSessions).set({ revokedAt: new Date() }).where(and(eq(userSessions.userId, target.id), isNull(userSessions.revokedAt)));
      await db.update(agents).set({ active: false }).where(and(companyScope(agents.companyId, ctx.user.companyId), eq(agents.userId, target.id)));
      await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Compte retiré", entityType: "Utilisateur", entityId: String(target.id), detail: `${target.name ?? "Compte"} ne peut plus se connecter (historique conservé)` });
      return { success: true };
    }),
    /** Réactive un compte désactivé (ex. ancien vendeur) ; il réapparaît dans Équipe et paie selon son rôle. */
    reactivate: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const target = (await db.select({ id: users.id, name: users.name, role: users.role, active: users.active }).from(users).where(and(eq(users.id, input.id), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0];
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Utilisateur introuvable dans cette entreprise." });
      if (!target.active) await assertSubscriptionQuota(db, ctx.user.companyId, "users");
      await db.update(users).set({ active: true }).where(eq(users.id, target.id));
      await db.update(agents).set({ active: true }).where(and(companyScope(agents.companyId, ctx.user.companyId), eq(agents.userId, target.id)));
      await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Compte réactivé", entityType: "Utilisateur", entityId: String(target.id), detail: `${target.name ?? "Compte"} réactivé (${ROLE_LABELS[target.role as Role] ?? target.role})` });
      return { success: true };
    }),
    updateRole: adminProcedure.input(z.object({ id: z.number().int().positive(), role: z.enum(ROLES), customRoleId: z.number().int().positive().optional() })).mutation(async ({ ctx, input }) => {
      if (input.role === "agent" || input.role === "cashier") throw new TRPCError({ code: "BAD_REQUEST", message: "Les rôles Agent commercial et Caissier se donnent depuis la page Agents (bouton « Donner l’accès »)." });
      const db = await requireDb();
      // Rôle personnalisé : il doit exister dans l’entreprise.
      const customRole = input.role === "custom" ? (input.customRoleId ? (await db.select({ id: customRoles.id, name: customRoles.name }).from(customRoles).where(and(eq(customRoles.id, input.customRoleId), companyScope(customRoles.companyId, ctx.user.companyId))).limit(1))[0] : undefined) : null;
      if (input.role === "custom" && !customRole) throw new TRPCError({ code: "BAD_REQUEST", message: "Choisissez un rôle personnalisé existant." });
      const target = (await db.select({ id: users.id, openId: users.openId, role: users.role, active: users.active, customRoleId: users.customRoleId }).from(users).where(and(eq(users.id, input.id), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0];
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Utilisateur introuvable dans cette entreprise." });
      const owner = (await db.select({ ownerUserId: companies.ownerUserId }).from(companies).where(eq(companies.id, ctx.user.companyId)).limit(1))[0];
      const fallback = (await db.select({ id: adminFallbackPasswords.id }).from(adminFallbackPasswords).where(eq(adminFallbackPasswords.ownerOpenId, target.openId)).limit(1))[0];
      const adminCount = (await db.select({ id: users.id }).from(users).where(and(companyScope(users.companyId, ctx.user.companyId), eq(users.role, "admin"), eq(users.active, true)))).length;
      const refusal = roleChangeRefusal({ actorUserId: ctx.user.id, targetUserId: target.id, targetIsOwner: owner?.ownerUserId === target.id, targetIsFallbackAdmin: Boolean(fallback), activeAdminCount: adminCount, currentRole: target.role as Role, nextRole: input.role as Role });
      if (refusal) {
        const messages = { self: "Vous ne pouvez pas modifier votre propre rôle.", owner: "Le propriétaire de l’entreprise doit rester administrateur.", fallback_admin: "Le compte administrateur de secours doit rester administrateur.", last_admin: "Le dernier administrateur actif ne peut pas être rétrogradé." };
        throw new TRPCError({ code: "BAD_REQUEST", message: messages[refusal] });
      }
      if (target.role === input.role && (input.role !== "custom" || target.customRoleId === customRole?.id)) return { success: true, changed: false };
      await db.transaction(async tx => {
        const storedPassword = await findPasswordHash(tx, target);
        if (storedPassword) await storePasswordHash(tx, target, storedPassword.passwordHash, input.role, ctx.user.id);
        await tx.update(users).set({ role: input.role, customRoleId: customRole?.id ?? null }).where(and(eq(users.id, input.id), companyScope(users.companyId, ctx.user.companyId)));
        // Cohérence avec Équipe et paie : le membre reste visible quel que soit son rôle.
        const fiche = (await tx.select({ id: agents.id, active: agents.active }).from(agents).where(and(companyScope(agents.companyId, ctx.user.companyId), eq(agents.userId, target.id))).limit(1))[0];
        if (input.role === "seller") {
          // Devenu vendeur : il apparaît comme vendeur ; l’ancienne fiche est archivée et détachée du compte.
          if (fiche) await tx.update(agents).set({ active: false, userId: null }).where(eq(agents.id, fiche.id));
          const assignment = (await tx.select({ id: sellerWarehouseAssignments.id }).from(sellerWarehouseAssignments).where(and(companyScope(sellerWarehouseAssignments.companyId, ctx.user.companyId), eq(sellerWarehouseAssignments.sellerUserId, target.id))).limit(1))[0];
          if (!assignment) { const main = (await tx.select({ id: warehouses.id }).from(warehouses).where(and(companyScope(warehouses.companyId, ctx.user.companyId), eq(warehouses.active, true), eq(warehouses.isDefault, true))).limit(1))[0]; if (main) await tx.insert(sellerWarehouseAssignments).values({ companyId: ctx.user.companyId!, sellerUserId: target.id, warehouseId: main.id, createdByUserId: ctx.user.id }); }
        } else if (input.role !== "admin" && !fiche) {
          // Vendeur (ou compte sans fiche) devenu gérant, comptable, magasinier… : fiche d’équipe créée et liée, rémunération reprise.
          const account = (await tx.select({ name: users.name, email: users.email, phone: users.phone }).from(users).where(eq(users.id, target.id)).limit(1))[0];
          const jobTitle = customRole?.name ?? ROLE_LABELS[input.role];
          const result = await tx.insert(agents).values({ companyId: ctx.user.companyId!, name: account?.name || "Membre", type: "staff", jobTitle, email: account?.email ?? null, phone: account?.phone ?? null, userId: target.id, active: true });
          const createdId = Number(result[0].insertId);
          const previousProfile = (await tx.select().from(remunerationProfiles).where(and(companyScope(remunerationProfiles.companyId, ctx.user.companyId), eq(remunerationProfiles.beneficiaryType, "user"), eq(remunerationProfiles.beneficiaryId, target.id))).limit(1))[0];
          await tx.insert(remunerationProfiles).values({ companyId: ctx.user.companyId, beneficiaryType: "agent", beneficiaryId: createdId, remunerationMode: previousProfile?.remunerationMode ?? "fixed", fixedMonthlyCents: previousProfile?.fixedMonthlyCents ?? 0, commissionBasis: previousProfile?.commissionBasis ?? "revenue", rateBasisPoints: previousProfile?.rateBasisPoints ?? 0, active: true });
        } else if (fiche && input.role !== "admin") {
          await tx.update(agents).set({ jobTitle: customRole?.name ?? ROLE_LABELS[input.role], active: true }).where(and(eq(agents.id, fiche.id), eq(agents.type, "staff")));
        }
        await tx.update(userSessions).set({ revokedAt: new Date() }).where(and(eq(userSessions.userId, input.id), isNull(userSessions.revokedAt)));
        await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Rôle modifié", entityType: "Utilisateur", entityId: String(input.id), detail: `Rôle défini sur ${customRole ? `« ${customRole.name} » (personnalisé)` : ROLE_LABELS[input.role]}; sessions révoquées` });
      });
      return { success: true, changed: true };
    }),
  }),
  support: supportRouter,
  paymentDues: paymentDuesRouter,
  subscriptionBilling: subscriptionBillingRouter,
  accounting: accountingRouter,
});

export type AppRouter = typeof appRouter;
