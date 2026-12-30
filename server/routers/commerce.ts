import { HERO_STYLES } from "@shared/heroStyles";
import { syncLoyalty } from "./promotions";
import { TRPCError } from "@trpc/server";
import { assertSaleAuthorizations } from "./authorizations";
import { normalizeAuthEmail } from "../authEmail";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { randomUUID } from "crypto";
import { z } from "zod";
import { authorizations, changeVouchers } from "../../drizzle/schema";
import { customRoles,
  agentPayments, agents, auditLogs, customers, paymentDueSchedules, paymentDueSettlements, paymentDueTemplates, productPriceTiers, products, remunerationProfiles, saleCommissions, saleReturns, sellerCredentials,
  sellerWarehouseAssignments, salesAgentWarehouseAssignments, saleItems, salePayments, sales, saleSettings, stockAlerts, stockMovements, users, userSessions, warehouses,
  productSerials,
} from "../../drizzle/schema";
import { commissionCents, effectiveCustomerType, priceForCustomer, priceForQuantityTier } from "../commerceRules";
import { getDb } from "../db";
import { adminProcedure, permissionProcedure, protectedProcedure, router } from "../_core/trpc";
import { resultingStock, signedMovementQuantity } from "../stockRules";
import { hashPassword } from "../passwords";
import { storagePut } from "../storage";
import { customerCanBeRemoved } from "../customerRules";
import { assertUpdateAllowed, duplicateOptionsInput, missingFields, planCreation, splitDuplicateOptions } from "../partyDuplicates";
import { calculateCommercialTotals } from "../commercialTotals";
import { MAX_CENTS } from "../numericLimits";
import { companyScope } from "../companyScope";
import { warrantyEndDate } from "@shared/serials";
import { debitWarehouseStock, getDefaultWarehouse, getScopedWarehouse } from "../warehouseStock";
import { recordSaleContainers } from "./containers";
import { saleLineDetails } from "../productProfiles";
import { consumeRecipeIngredients } from "../recipeSales";
import { applyCreditPolicy, customerPriceMap } from "./customerCredit";
import { isStockless, serializeSoldLots, SERVICE_SELLABLE_QUANTITY } from "@shared/productTypes";
import { assertSellerWarehouseAccess } from "../sellerWarehouseAccess";
import { canCoordinateSaleFromWarehouse, hasValidCommercialScopeSelection, type SalesAgentWarehouseScope } from "../salesAgentWarehouseScope";
import { materializePaymentDueOccurrences } from "./paymentDues";
import { syncDailyAllowanceSchedule } from "./payrollRuns";
import { initialMonthlyDueAt, normalizeReminderDays } from "../paymentDueRules";
import { assertSubscriptionQuota } from "../subscriptionQuotas";
import { COUNTRY_CODES, CURRENCIES, countryProfile } from "@shared/countries";
import { forgetCompanyCurrency } from "../companyCurrency";
import { getEffectivePlan } from "../subscriptionPlan";
import { PRODUCT_BRAND } from "@shared/plans";

const optionalAlphaReference = z.string().trim().max(80).regex(/^[A-Za-z0-9]*$/, "La référence doit être alphanumérique.").nullable();
const customerInput = z.object({ name: z.string().trim().min(2).max(180), otherReference: optionalAlphaReference, type: z.enum(["ordinary", "wholesale"]), email: z.string().trim().email().max(320).nullable(), phone: z.string().trim().max(50).nullable(), address: z.string().trim().max(1000).nullable(), taxNumber: z.string().trim().max(100).nullable(), notes: z.string().trim().max(2000).nullable() });
const salaryScheduleInput = z.object({ templateId: z.number().int().positive().nullable().optional(), dueDay: z.number().int().min(1).max(31).nullable().optional() }).nullable().optional();
/** Dépôt d’affectation d’un nouveau vendeur : celui demandé s’il est actif et de l’entreprise, sinon le dépôt principal. */
async function assignableWarehouse(tx: any, companyId: Parameters<typeof companyScope>[1], requestedId?: number): Promise<{ id: number } | undefined> {
  if (requestedId) {
    const chosen = (await tx.select({ id: warehouses.id }).from(warehouses).where(and(companyScope(warehouses.companyId, companyId), eq(warehouses.active, true), eq(warehouses.id, requestedId))).limit(1))[0];
    if (!chosen) throw new TRPCError({ code: "BAD_REQUEST", message: "Le dépôt choisi est introuvable ou archivé." });
    return chosen;
  }
  return (await tx.select({ id: warehouses.id }).from(warehouses).where(and(companyScope(warehouses.companyId, companyId), eq(warehouses.active, true), eq(warehouses.isDefault, true))).limit(1))[0];
}
const agentInput = z.object({ name: z.string().trim().min(2).max(160), type: z.enum(["sales_agent", "cashier", "staff"]), jobTitle: z.string().trim().max(80).nullable().optional(), email: z.string().trim().email().max(320).nullable(), phone: z.string().trim().max(50).nullable(), active: z.boolean(), salarySchedule: salaryScheduleInput });
const remunerationInput = z.object({ remunerationMode: z.enum(["fixed", "commission", "fixed_plus_commission"]), fixedMonthlyCents: z.number().int().min(0), commissionBasis: z.enum(["revenue", "net_profit"]), rateBasisPoints: z.number().int().min(0).max(10000), active: z.boolean(), /** Indemnité journalière (repas, transport…). */ dailyAllowanceCents: z.number().int().min(0).max(100_000_000).optional(), allowanceWeekdays: z.number().int().min(1).max(227).optional(), allowancePayout: z.enum(["daily", "monthly"]).optional() });
const optionalLoginEmail = z.preprocess(value => typeof value === "string" && !value.trim() ? null : value, z.string().trim().email().max(320).nullable().optional());
const sellerInput = z.object({ name: z.string().trim().min(2).max(160), email: optionalLoginEmail, phone: z.string().trim().max(50).nullable().optional(), username: z.string().trim().min(3).max(80).regex(/^[a-zA-Z0-9._-]+$/), password: z.string().min(8).max(128), remuneration: remunerationInput, salarySchedule: salaryScheduleInput, /** Dépôt d’affectation choisi à la création ; sinon le dépôt principal. */ warehouseId: z.number().int().positive().optional() });
const vatSettingsInput = z.object({ vatEnabled: z.boolean().optional(), vatRateBasisPoints: z.number().int().min(0).max(10000).optional() });
const companyIdentityInput = z.object({ companyName: z.string().trim().min(2).max(200).optional(), companyLogoUrl: z.string().max(1024).nullable().optional(), companySignatureUrl: z.string().max(1024).nullable().optional(), companySignatureLabel: z.string().trim().min(2).max(120).optional(), companyAgreementLabel: z.string().trim().min(2).max(120).optional(), companySignatureAlignment: z.enum(["left", "center", "right"]).optional(), companyAddress: z.string().trim().max(1500).nullable().optional(), companyPhone: z.string().trim().max(50).nullable().optional(), companyEmail: z.string().trim().email().max(320).nullable().optional(), companyFooter: z.string().trim().max(1000).nullable().optional(), companyCountry: z.enum(COUNTRY_CODES).optional(), companyRccm: z.string().trim().max(80).nullable().optional(), companyIfu: z.string().trim().max(40).nullable().optional(), companyTaxRegime: z.string().trim().max(80).nullable().optional(), companyTaxOffice: z.string().trim().max(120).nullable().optional(), ticketHeader: z.string().trim().min(2).max(160).optional(), ticketFooter: z.string().trim().min(2).max(240).optional(), ticketWidthMm: z.enum(["58", "80"]).optional() });

async function dbOrThrow() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

export async function companySettings(db: any, companyId: number) {
  const query = db.select().from(saleSettings);
  if (typeof query.where !== "function") return query[0] ?? null;
  return (await query.where(companyScope(saleSettings.companyId, companyId)).limit(1))[0] ?? null;
}

async function audit(actorUserId: number, action: string, entityType: string, entityId: string | number | null, detail: string) {
  const db = await dbOrThrow();
  const actor = (await db.select({ companyId: users.companyId }).from(users).where(eq(users.id, actorUserId)).limit(1))[0];
  if (!actor || actor.companyId == null) throw new TRPCError({ code: "FORBIDDEN", message: "Aucune entreprise active n’est associée à cet acteur." });
  await db.insert(auditLogs).values({ companyId: actor.companyId, actorUserId, action, entityType, entityId: entityId === null ? null : String(entityId), detail });
}

/** Fonction libre obligatoire pour « autre fonction », effacée pour les autres types. */
function normalizeJobTitle<T extends { type: string; jobTitle?: string | null }>(data: T): T {
  const jobTitle = data.jobTitle?.trim() || null;
  if (data.type === "staff" && !jobTitle) throw new TRPCError({ code: "BAD_REQUEST", message: "Indiquez la fonction de ce membre (ex. Magasinier, Livreur)." });
  return { ...data, jobTitle: data.type === "staff" ? jobTitle : null };
}

/** Rôles qu’on peut donner à un membre « autre fonction » (vendeurs, caissiers et agents ont leur propre accès). */
export const STAFF_ACCESS_ROLES = ["admin", "manager", "accountant", "viewer", "storekeeper", "purchaser", "custom"] as const;
/** Rôle du compte attendu pour un type de fiche ; pour « autre fonction », le rôle choisi doit faire partie de la liste. */
function accountRoleFits(type: string, role: string | null | undefined) {
  if (type === "sales_agent") return role === "agent";
  if (type === "cashier") return role === "cashier";
  return (STAFF_ACCESS_ROLES as readonly string[]).includes(role ?? "");
}

/** Identifiant de connexion libre dans l’entreprise (sans tenir compte de la casse). */
async function ensureUsernameAvailable(db: Awaited<ReturnType<typeof dbOrThrow>>, companyId: number | null, username: string, exceptUserId?: number) {
  const wanted = username.trim().toLowerCase();
  const taken = (await db.select({ userId: sellerCredentials.userId, username: sellerCredentials.username, companyId: users.companyId }).from(sellerCredentials).innerJoin(users, eq(users.id, sellerCredentials.userId))).find(row => row.companyId === companyId && row.username.toLowerCase() === wanted);
  if (taken && taken.userId !== exceptUserId) throw new TRPCError({ code: "CONFLICT", message: "Cet identifiant est déjà utilisé dans votre entreprise. Choisissez-en un autre." });
}

async function ensureLoginEmailAvailable(db: Awaited<ReturnType<typeof dbOrThrow>>, companyId: number | null, email: string, exceptUserId?: number) {
  const normalizedEmail = email.trim().toLowerCase();
  const accounts = await db.select().from(users);
  const conflict = accounts.find(account => account.id !== exceptUserId && account.companyId === companyId && account.email?.trim().toLowerCase() === normalizedEmail);
  if (conflict) throw new TRPCError({ code: "CONFLICT", message: "Cette adresse e-mail est déjà utilisée par un compte de votre entreprise." });
}

async function attachSalaryScheduleFromTemplate(db: any, input: { templateId?: number | null; dueDay?: number | null } | null | undefined, companyId: number, actorUserId: number, beneficiary: { type: "agent" | "user"; id: number; name: string }) {
  if (!input?.templateId) return null;
  const template = (await db.select().from(paymentDueTemplates).where(and(eq(paymentDueTemplates.id, input.templateId), companyScope(paymentDueTemplates.companyId, companyId), eq(paymentDueTemplates.active, true), eq(paymentDueTemplates.scheduleType, "salary"))).limit(1))[0];
  if (!template) throw new TRPCError({ code: "BAD_REQUEST", message: "Le modèle salarial sélectionné est introuvable ou indisponible." });
  if (template.recurrence !== "monthly") throw new TRPCError({ code: "BAD_REQUEST", message: "Le modèle associé à un agent doit être mensuel." });
  const dueDay = input.dueDay ?? template.dueDay;
  if (!dueDay || dueDay < 1 || dueDay > 31) throw new TRPCError({ code: "BAD_REQUEST", message: "Le jour mensuel du salaire est invalide." });
  const warehouse = template.warehouseId ? await getScopedWarehouse(db, companyId, template.warehouseId, { requireActive: true }) : await getDefaultWarehouse(db, companyId);
  const result = await db.insert(paymentDueSchedules).values({ companyId, warehouseId: warehouse.id, scheduleType: "salary", title: `${template.name} — ${beneficiary.name}`, beneficiaryType: beneficiary.type, beneficiaryId: beneficiary.id, templateId: template.id, amountCents: template.amountCents, recurrence: "monthly", dueDay, startsAt: initialMonthlyDueAt(dueDay), reminderDaysJson: template.reminderDaysJson, responsibleUserId: template.responsibleUserId, createdByUserId: actorUserId });
  const scheduleId = Number(result[0].insertId);
  const schedule = (await db.select().from(paymentDueSchedules).where(eq(paymentDueSchedules.id, scheduleId)).limit(1))[0]!;
  await materializePaymentDueOccurrences(db, schedule);
  return scheduleId;
}

async function runAtomically<T>(db: any, operation: (transaction: any) => Promise<T>) {
  return typeof db.transaction === "function" ? db.transaction(operation) : operation(db);
}

async function listSales(companyId: number, limit = 100) {
  const db = await dbOrThrow();
  return db.select({ id: sales.id, invoiceNumber: sales.invoiceNumber, status: sales.status, paymentMethod: sales.paymentMethod, totalCents: sales.totalCents, netProfitCents: sales.netProfitCents, createdAt: sales.createdAt, customerName: customers.name, customerType: customers.type, sellerName: users.name, salesAgentName: agents.name })
    .from(sales).innerJoin(customers, eq(sales.customerId, customers.id)).leftJoin(users, eq(sales.sellerUserId, users.id)).leftJoin(agents, eq(sales.salesAgentId, agents.id)).where(companyScope(sales.companyId, companyId)).orderBy(desc(sales.createdAt)).limit(limit);
}

export const commerceRouter = router({
  customers: router({
    list: permissionProcedure("customers.view").query(async ({ ctx }) => (await dbOrThrow()).select().from(customers).where(companyScope(customers.companyId, ctx.user.companyId)).orderBy(customers.name)),
    invoiceContext: permissionProcedure("customers.view").input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
      const db = await dbOrThrow();
      const customer = (await db.select().from(customers).where(and(eq(customers.id, input.id), companyScope(customers.companyId, ctx.user.companyId))).limit(1))[0];
      if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
      const saleRows = await db.select({ id: sales.id, status: sales.status, createdAt: sales.createdAt, deliveryAddress: sales.deliveryAddress }).from(sales).where(and(eq(sales.customerId, input.id), companyScope(sales.companyId, ctx.user.companyId))).orderBy(desc(sales.createdAt)).limit(100);
      const completedSales = saleRows.filter(sale => sale.status !== "void");
      const saleIds = completedSales.map(sale => sale.id);
      const items = saleIds.length ? await db.select().from(saleItems).where(inArray(saleItems.saleId, saleIds)) : [];
      const productIds = Array.from(new Set(items.map(item => item.productId)));
      const productRows = productIds.length ? await db.select().from(products).where(and(inArray(products.id, productIds), companyScope(products.companyId, ctx.user.companyId))) : [];
      const saleDates = new Map(completedSales.map(sale => [sale.id, sale.createdAt]));
      const grouped = new Map<number, { productId: number; purchaseCount: number; quantity: number; lastBoughtAt: Date; product: typeof productRows[number] }>();
      for (const item of items) {
        const product = productRows.find(row => row.id === item.productId);
        const lastBoughtAt = saleDates.get(item.saleId);
        if (!product || !lastBoughtAt || product.quantity <= 0) continue;
        const current = grouped.get(item.productId);
        if (current) { current.purchaseCount += 1; current.quantity += item.quantity; if (lastBoughtAt > current.lastBoughtAt) current.lastBoughtAt = lastBoughtAt; }
        else grouped.set(item.productId, { productId: product.id, purchaseCount: 1, quantity: item.quantity, lastBoughtAt, product });
      }
      const suggestions = Array.from(grouped.values()).sort((a, b) => b.purchaseCount - a.purchaseCount || b.lastBoughtAt.getTime() - a.lastBoughtAt.getTime()).slice(0, 6).map(item => ({ productId: item.productId, name: item.product.name, reference: item.product.reference, availableQuantity: isStockless(item.product) ? SERVICE_SELLABLE_QUANTITY : item.product.quantity, purchaseCount: item.purchaseCount, quantity: item.quantity, lastBoughtAt: item.lastBoughtAt }));
      return { deliveryAddress: completedSales.find(sale => sale.deliveryAddress?.trim())?.deliveryAddress ?? customer.address ?? null, suggestions };
    }),
    get: permissionProcedure("customers.view").input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
      const db = await dbOrThrow();
      const customer = (await db.select().from(customers).where(and(eq(customers.id, input.id), companyScope(customers.companyId, ctx.user.companyId))).limit(1))[0];
      if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
      const invoices = await db.select({ id: sales.id, invoiceNumber: sales.invoiceNumber, status: sales.status, totalCents: sales.totalCents, amountPaidCents: sales.amountPaidCents, createdAt: sales.createdAt }).from(sales).where(and(eq(sales.customerId, input.id), companyScope(sales.companyId, ctx.user.companyId))).orderBy(desc(sales.createdAt)).limit(30);
      const totalSalesCents = invoices.reduce((sum, invoice) => sum + invoice.totalCents, 0);
      const outstandingCents = invoices.reduce((sum, invoice) => sum + Math.max(0, invoice.totalCents - invoice.amountPaidCents), 0);
      return { customer, invoices, summary: { invoiceCount: invoices.length, totalSalesCents, outstandingCents, lastInvoiceAt: invoices[0]?.createdAt ?? null } };
    }),
    create: permissionProcedure("customers.manage").input(customerInput.extend(duplicateOptionsInput)).mutation(async ({ ctx, input }) => {
      const db = await dbOrThrow();
      const { options, values } = splitDuplicateOptions(input);
      const existingRows = await db.select().from(customers).where(companyScope(customers.companyId, ctx.user.companyId));
      // Doublon : refus clair à la saisie ; à l'import et à la synchronisation, la fiche existante est réutilisée (et complétée si demandé).
      const plan = planCreation("customer", values, existingRows, options);
      if (plan.reuse) {
        const existing = existingRows.find(row => row.id === plan.reuse!.id)!;
        const patch = options.onDuplicate === "complete" ? missingFields(existing, values, ["email", "phone", "address", "taxNumber", "notes", "otherReference"]) : {};
        if (Object.keys(patch).length) { await db.update(customers).set(patch).where(and(eq(customers.id, existing.id), companyScope(customers.companyId, ctx.user.companyId))); await audit(ctx.user.id, "Modification", "Client", existing.id, `Client ${existing.name} complété (import)`); }
        return { id: existing.id, duplicateOf: existing.id, action: Object.keys(patch).length ? "completed" as const : "skipped" as const };
      }
      const result = await db.insert(customers).values({ ...values, companyId: ctx.user.companyId });
      const id = Number(result[0].insertId);
      await audit(ctx.user.id, "Création", "Client", id, `Client ${values.name} créé${options.allowSharedPhone ? " (téléphone partagé confirmé)" : ""}`);
      return { id, duplicateOf: null, action: "created" as const };
    }),
    update: permissionProcedure("customers.manage").input(customerInput.extend({ id: z.number().int().positive(), allowSharedPhone: z.boolean().optional() })).mutation(async ({ ctx, input }) => {
      const db = await dbOrThrow();
      const { id, allowSharedPhone, ...data } = input;
      const rows = await db.select().from(customers).where(companyScope(customers.companyId, ctx.user.companyId));
      const current = rows.find(row => row.id === id);
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
      assertUpdateAllowed("customer", id, current, data, rows, allowSharedPhone);
      await db.update(customers).set(data).where(and(eq(customers.id, id), companyScope(customers.companyId, ctx.user.companyId)));
      await audit(ctx.user.id, "Modification", "Client", id, `Client ${data.name} modifié`);
      return { success: true };
    }),
    remove: permissionProcedure("customers.manage").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => { const db = await dbOrThrow(); const current = (await db.select().from(customers).where(and(eq(customers.id, input.id), companyScope(customers.companyId, ctx.user.companyId))).limit(1))[0]; if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." }); const invoices = await db.select({ id: sales.id }).from(sales).where(and(eq(sales.customerId, input.id), companyScope(sales.companyId, ctx.user.companyId))).limit(1); if (!customerCanBeRemoved(invoices.length)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Ce client est lié à des factures et ne peut pas être supprimé." }); await db.delete(customers).where(and(eq(customers.id, input.id), companyScope(customers.companyId, ctx.user.companyId))); await db.delete(authorizations).where(and(eq(authorizations.holder, "customer"), eq(authorizations.customerId, input.id), companyScope(authorizations.companyId, ctx.user.companyId))); await audit(ctx.user.id, "Suppression", "Client", input.id, `Client ${current.name} supprimé`); return { success: true }; }),
  }),
  documentParticipants: permissionProcedure("team.view").input(z.object({ warehouseId: z.number().int().positive().optional() }).optional()).query(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    if (input?.warehouseId) await getScopedWarehouse(db, ctx.user.companyId, input.warehouseId, { requireActive: true });
    const [sellerRows, agentRows, commercialAssignments] = await Promise.all([
      db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.role, "seller"), companyScope(users.companyId, ctx.user.companyId))).orderBy(users.name),
      db.select({ id: agents.id, name: agents.name, type: agents.type, jobTitle: agents.jobTitle, warehouseScope: agents.warehouseScope }).from(agents).where(companyScope(agents.companyId, ctx.user.companyId)).orderBy(agents.name),
      db.select({ agentId: salesAgentWarehouseAssignments.agentId, warehouseId: salesAgentWarehouseAssignments.warehouseId }).from(salesAgentWarehouseAssignments).where(companyScope(salesAgentWarehouseAssignments.companyId, ctx.user.companyId)),
    ]);
    return [
      ...sellerRows.map(seller => ({ key: `seller:${seller.id}` as const, name: seller.name || "Vendeur", role: "Vendeur" as const })),
      ...agentRows.filter(agent => agent.type !== "staff").filter(agent => agent.type !== "sales_agent" || !input?.warehouseId || canCoordinateSaleFromWarehouse(agent.warehouseScope as SalesAgentWarehouseScope, commercialAssignments.filter(assignment => assignment.agentId === agent.id).map(assignment => assignment.warehouseId), input.warehouseId)).map(agent => ({ key: `agent:${agent.id}` as const, name: agent.name, role: agent.type === "cashier" ? ("Caissier" as const) : ("Agent commercial" as const) })),
    ];
  }),
  agents: router({
    list: permissionProcedure("team.view").input(z.object({ warehouseId: z.number().int().positive().optional() }).optional()).query(async ({ ctx, input }) => {
      const db = await dbOrThrow();
      if (input?.warehouseId) await getScopedWarehouse(db, ctx.user.companyId, input.warehouseId, { requireActive: true });
      const agentRows = await db.select().from(agents).where(companyScope(agents.companyId, ctx.user.companyId)).orderBy(agents.name);
      if (!input?.warehouseId) return agentRows;
      const assignments = await db.select({ agentId: salesAgentWarehouseAssignments.agentId, warehouseId: salesAgentWarehouseAssignments.warehouseId }).from(salesAgentWarehouseAssignments).where(companyScope(salesAgentWarehouseAssignments.companyId, ctx.user.companyId));
      return agentRows.filter(agent => agent.type !== "sales_agent" || canCoordinateSaleFromWarehouse(agent.warehouseScope as SalesAgentWarehouseScope, assignments.filter(assignment => assignment.agentId === agent.id).map(assignment => assignment.warehouseId), input.warehouseId!));
    }),
    detail: permissionProcedure("payroll.manage").input(z.object({ beneficiaryType: z.enum(["user", "agent"]), id: z.number().int().positive(), warehouseId: z.number().int().positive().optional() })).query(async ({ ctx, input }) => {
      const db = await dbOrThrow();
      if (input.warehouseId) await getScopedWarehouse(db, ctx.user.companyId, input.warehouseId, { requireActive: true });
      const isSeller = input.beneficiaryType === "user";
      const [source] = isSeller ? await db.select().from(users).where(and(eq(users.id, input.id), eq(users.role, "seller"), companyScope(users.companyId, ctx.user.companyId))).limit(1) : await db.select().from(agents).where(and(eq(agents.id, input.id), companyScope(agents.companyId, ctx.user.companyId))).limit(1);
      if (!source) throw new TRPCError({ code: "NOT_FOUND", message: "Agent introuvable." });
      const credential = isSeller ? (await db.select().from(sellerCredentials).where(eq(sellerCredentials.userId, input.id)).limit(1))[0] ?? null : null;
      const [profile] = await db.select().from(remunerationProfiles).where(and(eq(remunerationProfiles.beneficiaryType, input.beneficiaryType), eq(remunerationProfiles.beneficiaryId, input.id), companyScope(remunerationProfiles.companyId, ctx.user.companyId))).limit(1);
      const [commissionRows, paymentRows, saleRows] = await Promise.all([
        db.select().from(saleCommissions).where(and(eq(saleCommissions.beneficiaryType, input.beneficiaryType), eq(saleCommissions.beneficiaryId, input.id))).orderBy(desc(saleCommissions.createdAt)),
        db.select().from(agentPayments).where(and(eq(agentPayments.beneficiaryType, input.beneficiaryType), eq(agentPayments.beneficiaryId, input.id), companyScope(agentPayments.companyId, ctx.user.companyId))).orderBy(desc(agentPayments.paidAt)),
        isSeller ? db.select().from(sales).where(and(eq(sales.sellerUserId, input.id), companyScope(sales.companyId, ctx.user.companyId), ...(input.warehouseId ? [eq(sales.warehouseId, input.warehouseId)] : []))).orderBy(desc(sales.createdAt)).limit(40) : db.select().from(sales).where(and(or(eq(sales.salesAgentId, input.id), eq(sales.cashierId, input.id)), companyScope(sales.companyId, ctx.user.companyId), ...(input.warehouseId ? [eq(sales.warehouseId, input.warehouseId)] : []))).orderBy(desc(sales.createdAt)).limit(40),
      ]);
      const customerIds = Array.from(new Set(saleRows.map(sale => sale.customerId).filter((id): id is number => id !== null)));
      const customerRows = customerIds.length ? await db.select().from(customers).where(inArray(customers.id, customerIds)) : [];
      const saleById = new Map(saleRows.map(sale => [sale.id, sale]));
      const currentPeriod = new Date().toISOString().slice(0, 7);
      const activeSales = saleRows.filter(sale => sale.status !== "void");
      const commissionCents = commissionRows.reduce((sum, item) => sum + item.commissionCents, 0);
      const paidCents = paymentRows.reduce((sum, item) => sum + item.amountCents, 0);
      const monthlyCommissionCents = commissionRows.filter(item => item.createdAt.toISOString().slice(0, 7) === currentPeriod).reduce((sum, item) => sum + item.commissionCents, 0);
      const monthlyPaidCents = paymentRows.filter(item => item.periodLabel === currentPeriod).reduce((sum, item) => sum + item.amountCents, 0);
      const agentSource = isSeller ? null : (source as typeof agents.$inferSelect);
      // Vendeur : son rôle dans les dépôts (gérant, caissier) est affiché, comme dans Équipe et paie.
      const depotRoles = isSeller ? await db.select({ role: sellerWarehouseAssignments.warehouseRole, warehouseName: warehouses.name }).from(sellerWarehouseAssignments).leftJoin(warehouses, eq(warehouses.id, sellerWarehouseAssignments.warehouseId)).where(and(companyScope(sellerWarehouseAssignments.companyId, ctx.user.companyId), eq(sellerWarehouseAssignments.sellerUserId, source.id))) : [];
      const depotLabels: Record<string, string> = { manager: "Gérant", cashier: "Caissier", seller: "Vendeur" };
      const mainDepot = depotRoles.find(item => item.role === "manager") ?? depotRoles.find(item => item.role === "cashier") ?? depotRoles[0];
      // Le nom du dépôt n’est utile que si l’entreprise en a plusieurs.
      const activeWarehouseCount = isSeller ? (await db.select({ id: warehouses.id }).from(warehouses).where(and(companyScope(warehouses.companyId, ctx.user.companyId), eq(warehouses.active, true)))).length : 0;
      const sellerRole = mainDepot ? (activeWarehouseCount > 1 ? `${depotLabels[mainDepot.role] ?? "Vendeur"} · ${mainDepot.warehouseName ?? "Entrepôt"}` : depotLabels[mainDepot.role] ?? "Vendeur") : "Vendeur";
      const role = isSeller ? sellerRole : agentSource!.type === "cashier" ? "Caissier" : agentSource!.type === "staff" ? (agentSource!.jobTitle || "Autre fonction") : "Agent commercial";
      return {
        agent: { id: source.id, beneficiaryType: input.beneficiaryType, name: source.name || "Agent", role, kind: isSeller ? "seller" as const : agentSource!.type, jobTitle: agentSource?.jobTitle ?? null, email: source.email, phone: isSeller ? source.phone : source.phone, username: credential?.username ?? null, active: source.active, avatarUrl: source.avatarUrl ?? null, createdAt: source.createdAt },
        profile: profile ?? null,
        summary: { salesCount: activeSales.length, revenueCents: activeSales.reduce((sum, sale) => sum + sale.totalCents, 0), netProfitCents: activeSales.reduce((sum, sale) => sum + sale.netProfitCents, 0), commissionCents, paidCents, dueCents: Math.max(0, (profile?.fixedMonthlyCents ?? 0) + monthlyCommissionCents - monthlyPaidCents), monthlyCommissionCents, monthlyPaidCents },
        sales: activeSales.map(sale => ({ id: sale.id, invoiceNumber: sale.invoiceNumber, status: sale.status, totalCents: sale.totalCents, netProfitCents: sale.netProfitCents, createdAt: sale.createdAt, customerName: customerRows.find(customer => customer.id === sale.customerId)?.name ?? "Vente comptoir" })),
        commissions: commissionRows.slice(0, 30).map(item => ({ ...item, invoiceNumber: saleById.get(item.saleId)?.invoiceNumber ?? "Facture supprimée" })),
        payments: await (async () => { const shown = paymentRows.slice(0, 30); const ids = shown.map(row => row.id); const linked = ids.length ? new Set((await db.select({ agentPaymentId: paymentDueSettlements.agentPaymentId }).from(paymentDueSettlements).where(and(companyScope(paymentDueSettlements.companyId, ctx.user.companyId), inArray(paymentDueSettlements.agentPaymentId, ids)))).map(row => row.agentPaymentId)) : new Set<number | null>(); return shown.map(row => ({ ...row, linkedToDue: linked.has(row.id) })); })(),
      };
    }),
    create: permissionProcedure("team.manage").input(agentInput.extend({ remuneration: remunerationInput })).mutation(async ({ ctx, input }) => { const db = await dbOrThrow(); const { remuneration, salarySchedule, ...rawAgentData } = input; const agentData = normalizeJobTitle(rawAgentData); const id = await runAtomically(db, async tx => { const result = await tx.insert(agents).values({ ...agentData, companyId: ctx.user.companyId }); const createdId = Number(result[0].insertId); await tx.insert(remunerationProfiles).values({ beneficiaryType: "agent", beneficiaryId: createdId, companyId: ctx.user.companyId, ...remuneration }); await attachSalaryScheduleFromTemplate(tx, salarySchedule, ctx.user.companyId, ctx.user.id, { type: "agent", id: createdId, name: input.name }); return createdId; }); await audit(ctx.user.id, "Création", "Agent", id, `Agent ${input.name} créé avec rémunération${salarySchedule?.templateId ? " et échéance liée" : ""}`); await syncDailyAllowanceSchedule(db, ctx.user.companyId!, ctx.user.id, { type: "agent", id: id, name: input.name }, remuneration); return { id }; }),
    update: permissionProcedure("team.manage").input(agentInput.extend({ id: z.number().int().positive(), remuneration: remunerationInput })).mutation(async ({ ctx, input }) => { const db = await dbOrThrow(); const { id, remuneration, salarySchedule: _salarySchedule, ...rawData } = input; const data = normalizeJobTitle(rawData); await db.update(agents).set(data).where(and(eq(agents.id, id), companyScope(agents.companyId, ctx.user.companyId))); const profile = (await db.select().from(remunerationProfiles).where(companyScope(remunerationProfiles.companyId, ctx.user.companyId))).find(item => item.beneficiaryType === "agent" && item.beneficiaryId === id); if (profile) await db.update(remunerationProfiles).set(remuneration).where(eq(remunerationProfiles.id, profile.id)); else await db.insert(remunerationProfiles).values({ beneficiaryType: "agent", beneficiaryId: id, companyId: ctx.user.companyId, ...remuneration }); const linked = (await db.select({ userId: agents.userId }).from(agents).where(and(eq(agents.id, id), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0]; if (linked?.userId) { const account = (await db.select({ role: users.role }).from(users).where(eq(users.id, linked.userId)).limit(1))[0]; const roleMatches = accountRoleFits(data.type, account?.role); await db.update(users).set({ name: data.name, ...(data.active === false || !roleMatches ? { active: false } : {}) }).where(and(eq(users.id, linked.userId), companyScope(users.companyId, ctx.user.companyId))); } await audit(ctx.user.id, "Modification", "Agent", id, `Agent ${data.name} modifié`); await syncDailyAllowanceSchedule(db, ctx.user.companyId!, ctx.user.id, { type: "agent", id: id, name: input.name }, remuneration); return { success: true }; }),
    scope: router({
      get: adminProcedure.input(z.object({ agentId: z.number().int().positive() })).query(async ({ ctx, input }) => { const db = await dbOrThrow(); const agent = (await db.select({ id: agents.id, type: agents.type, warehouseScope: agents.warehouseScope }).from(agents).where(and(eq(agents.id, input.agentId), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0]; if (!agent) throw new TRPCError({ code: "NOT_FOUND", message: "Membre introuvable." }); const assignments = await db.select({ warehouseId: salesAgentWarehouseAssignments.warehouseId }).from(salesAgentWarehouseAssignments).where(and(companyScope(salesAgentWarehouseAssignments.companyId, ctx.user.companyId), eq(salesAgentWarehouseAssignments.agentId, input.agentId))); return { type: agent.type, warehouseScope: agent.warehouseScope, warehouseIds: assignments.map(assignment => assignment.warehouseId) }; }),
      save: permissionProcedure("team.manage").input(z.object({ agentId: z.number().int().positive(), warehouseScope: z.enum(["all", "selected", "attribution_only"]), warehouseIds: z.array(z.number().int().positive()).max(100) })).mutation(async ({ ctx, input }) => { const db = await dbOrThrow(); const warehouseIds = input.warehouseIds.filter((id, index, values) => values.indexOf(id) === index); if (!hasValidCommercialScopeSelection(input.warehouseScope, warehouseIds)) throw new TRPCError({ code: "BAD_REQUEST", message: "Sélectionnez au moins un entrepôt pour une portée limitée." }); await db.transaction(async tx => { const agent = (await tx.select({ id: agents.id, type: agents.type }).from(agents).where(and(eq(agents.id, input.agentId), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0]; if (!agent) throw new TRPCError({ code: "NOT_FOUND", message: "Membre introuvable." }); if (agent.type !== "sales_agent" && input.warehouseScope === "attribution_only") throw new TRPCError({ code: "BAD_REQUEST", message: "L’attribution commerciale seule concerne uniquement les agents commerciaux." }); const selected = warehouseIds.length ? await tx.select({ id: warehouses.id }).from(warehouses).where(and(companyScope(warehouses.companyId, ctx.user.companyId), eq(warehouses.active, true), inArray(warehouses.id, warehouseIds))) : []; if (selected.length !== warehouseIds.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Sélectionnez uniquement des entrepôts actifs de votre entreprise." }); await tx.update(agents).set({ warehouseScope: input.warehouseScope }).where(eq(agents.id, agent.id)); await tx.delete(salesAgentWarehouseAssignments).where(and(companyScope(salesAgentWarehouseAssignments.companyId, ctx.user.companyId), eq(salesAgentWarehouseAssignments.agentId, agent.id))); if (input.warehouseScope === "selected") await tx.insert(salesAgentWarehouseAssignments).values(warehouseIds.map(warehouseId => ({ companyId: ctx.user.companyId!, agentId: agent.id, warehouseId, createdByUserId: ctx.user.id }))); }); await audit(ctx.user.id, "Portée commerciale", "Agent", input.agentId, `${input.warehouseScope} : ${warehouseIds.length} entrepôt(s) sélectionné(s).`); return { success: true, warehouseScope: input.warehouseScope, warehouseIds: input.warehouseScope === "selected" ? warehouseIds : [] }; }),
    }),
    remove: permissionProcedure("team.manage").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => { const db = await dbOrThrow(); await db.update(agents).set({ active: false }).where(and(eq(agents.id, input.id), companyScope(agents.companyId, ctx.user.companyId))); const linked = (await db.select({ userId: agents.userId }).from(agents).where(and(eq(agents.id, input.id), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0]; if (linked?.userId) await db.update(users).set({ active: false }).where(and(eq(users.id, linked.userId), companyScope(users.companyId, ctx.user.companyId))); await audit(ctx.user.id, "Suppression", "Agent", input.id, "Agent désactivé et conservé dans l’historique"); return { success: true }; }),
    // Agent → vendeur : si la fiche a déjà un compte, ce même compte devient vendeur (pas de doublon dans Utilisateurs et rôles).
    convertToSeller: permissionProcedure("team.manage").input(z.object({ id: z.number().int().positive(), email: optionalLoginEmail, username: z.string().trim().min(3).max(80).regex(/^[a-zA-Z0-9._-]+$/), password: z.string().min(8).max(128), remuneration: remunerationInput, warehouseId: z.number().int().positive().optional() })).mutation(async ({ ctx, input }) => {
      const db = await dbOrThrow();
      const source = (await db.select().from(agents).where(and(eq(agents.id, input.id), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0];
      if (!source || !source.active) throw new TRPCError({ code: "NOT_FOUND", message: "Agent actif introuvable." });
      const linked = source.userId ? (await db.select().from(users).where(and(eq(users.id, source.userId), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0] : undefined;
      if (linked && ["admin", "manager"].includes(linked.role) && linked.active) throw new TRPCError({ code: "BAD_REQUEST", message: "Ce membre est administrateur ou gérant d’entreprise : changez son rôle dans Utilisateurs et rôles." });
      if (input.email) await ensureLoginEmailAvailable(db, ctx.user.companyId, input.email, linked?.id);
      await ensureUsernameAvailable(db, ctx.user.companyId, input.username, linked?.id);
      const passwordHash = await hashPassword(input.password);
      try {
        const userId = await runAtomically(db, async tx => {
          let userId: number;
          if (linked) {
            userId = linked.id;
            await tx.update(users).set({ role: "seller", customRoleId: null, active: true, avatarUrl: source.avatarUrl ?? null, name: source.name, email: input.email ?? null, emailNormalized: normalizeAuthEmail(input.email) }).where(eq(users.id, userId));
            const credential = (await tx.select({ id: sellerCredentials.id }).from(sellerCredentials).where(eq(sellerCredentials.userId, userId)).limit(1))[0];
            if (credential) await tx.update(sellerCredentials).set({ username: input.username, passwordHash, companyId: ctx.user.companyId }).where(eq(sellerCredentials.id, credential.id));
            else await tx.insert(sellerCredentials).values({ userId, companyId: ctx.user.companyId, username: input.username, passwordHash });
            await tx.update(userSessions).set({ revokedAt: new Date() }).where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)));
          } else {
            const result = await tx.insert(users).values({ openId: `local_seller_${randomUUID()}`, name: source.name, email: input.email ?? null, emailNormalized: normalizeAuthEmail(input.email), phone: source.phone ?? null, loginMethod: "password", role: "seller", active: true, avatarUrl: source.avatarUrl ?? null, companyId: ctx.user.companyId });
            userId = Number(result[0].insertId);
            await tx.insert(sellerCredentials).values({ userId, companyId: ctx.user.companyId, username: input.username, passwordHash });
          }
          const profile = (await tx.select({ id: remunerationProfiles.id }).from(remunerationProfiles).where(and(companyScope(remunerationProfiles.companyId, ctx.user.companyId), eq(remunerationProfiles.beneficiaryType, "user"), eq(remunerationProfiles.beneficiaryId, userId))).limit(1))[0];
          if (profile) await tx.update(remunerationProfiles).set(input.remuneration).where(eq(remunerationProfiles.id, profile.id));
          else await tx.insert(remunerationProfiles).values({ beneficiaryType: "user", beneficiaryId: userId, companyId: ctx.user.companyId, ...input.remuneration });
          // Entrepôts : ceux de la fiche agent, sinon le dépôt choisi, sinon l’entrepôt principal.
          const scoped = source.warehouseScope === "selected" ? await tx.select({ warehouseId: salesAgentWarehouseAssignments.warehouseId }).from(salesAgentWarehouseAssignments).where(eq(salesAgentWarehouseAssignments.agentId, source.id)) : [];
          const already = await tx.select({ warehouseId: sellerWarehouseAssignments.warehouseId }).from(sellerWarehouseAssignments).where(and(companyScope(sellerWarehouseAssignments.companyId, ctx.user.companyId), eq(sellerWarehouseAssignments.sellerUserId, userId)));
          let targets = scoped.map((row: { warehouseId: number }) => row.warehouseId);
          if (!targets.length && !already.length) { const defaultWarehouse = await assignableWarehouse(tx, ctx.user.companyId, input.warehouseId); if (defaultWarehouse) targets = [defaultWarehouse.id]; }
          for (const warehouseId of targets.filter((id: number) => !already.some((row: { warehouseId: number }) => row.warehouseId === id))) await tx.insert(sellerWarehouseAssignments).values({ companyId: ctx.user.companyId!, sellerUserId: userId, warehouseId, createdByUserId: ctx.user.id });
          await tx.update(agents).set({ active: false, userId: null }).where(and(eq(agents.id, source.id), companyScope(agents.companyId, ctx.user.companyId)));
          return userId;
        });
        await audit(ctx.user.id, "Conversion", "Agent", source.id, `${source.name} converti en vendeur${linked ? " (même compte)" : ""}`);
        return { id: userId };
      } catch (error) { if (error instanceof TRPCError) throw error; throw new TRPCError({ code: "CONFLICT", message: "Cette adresse e-mail ou cet identifiant interne est déjà utilisé.", cause: error }); }
    }),
    /** Comptes de connexion liés aux fiches d'agents (identifiant affiché sur la page Agents). */
    accessList: permissionProcedure("team.view").query(async ({ ctx }) => {
      const db = await dbOrThrow();
      const rows = await db.select({ agentId: agents.id, userId: agents.userId, username: sellerCredentials.username, active: users.active, role: users.role, customRoleId: users.customRoleId }).from(agents).innerJoin(users, eq(users.id, agents.userId)).leftJoin(sellerCredentials, eq(sellerCredentials.userId, users.id)).where(companyScope(agents.companyId, ctx.user.companyId));
      return rows.filter(row => row.active);
    }),
    /** Comptes de connexion actifs sans fiche d’équipe (ex. fiche effacée par une ancienne réinitialisation d’entrepôt) : invisibles sinon. */
    /** Agents commerciaux et caissiers actifs (nom seulement), pour les champs de rattachement à l’encaissement et sur les factures. */
    options: permissionProcedure("sales.create").query(async ({ ctx }) => { const db = await dbOrThrow(); return db.select({ id: agents.id, name: agents.name, type: agents.type, active: agents.active }).from(agents).where(and(companyScope(agents.companyId, ctx.user.companyId), eq(agents.active, true), inArray(agents.type, ["sales_agent", "cashier"]))).orderBy(agents.name); }),
    orphanAccounts: permissionProcedure("team.view").query(async ({ ctx }) => {
      const db = await dbOrThrow();
      const [accountRows, linked, roleRows] = await Promise.all([
        db.select({ id: users.id, name: users.name, email: users.email, role: users.role, customRoleId: users.customRoleId, username: sellerCredentials.username }).from(users).leftJoin(sellerCredentials, eq(sellerCredentials.userId, users.id)).where(and(companyScope(users.companyId, ctx.user.companyId), eq(users.active, true), inArray(users.role, ["manager", "agent", "cashier", "accountant", "viewer", "storekeeper", "purchaser", "custom"]))),
        db.select({ userId: agents.userId }).from(agents).where(companyScope(agents.companyId, ctx.user.companyId)),
        db.select({ id: customRoles.id, name: customRoles.name }).from(customRoles).where(companyScope(customRoles.companyId, ctx.user.companyId)),
      ]);
      const linkedIds = new Set(linked.map(row => row.userId).filter((id): id is number => id !== null));
      return accountRows.filter(row => !linkedIds.has(row.id)).map(row => ({ ...row, username: row.username?.startsWith("rolelogin-") ? null : row.username, customRoleName: roleRows.find(role => role.id === row.customRoleId)?.name ?? null }));
    }),
    /** Recrée la fiche d’équipe d’un compte orphelin, liée au même compte (identifiant et mot de passe inchangés). */
    restoreOrphan: permissionProcedure("team.manage").input(z.object({ userId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await dbOrThrow();
      const account = (await db.select().from(users).where(and(eq(users.id, input.userId), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0];
      if (!account || ["admin", "seller"].includes(account.role)) throw new TRPCError({ code: "NOT_FOUND", message: "Compte introuvable." });
      const already = (await db.select({ id: agents.id }).from(agents).where(eq(agents.userId, account.id)).limit(1))[0];
      if (already) return { agentId: already.id };
      const customRole = account.customRoleId ? (await db.select({ name: customRoles.name }).from(customRoles).where(eq(customRoles.id, account.customRoleId)).limit(1))[0] : undefined;
      const type = account.role === "agent" ? "sales_agent" as const : account.role === "cashier" ? "cashier" as const : "staff" as const;
      const jobTitles: Record<string, string> = { manager: "Gérant d’entreprise", accountant: "Comptable", viewer: "Lecture seule", storekeeper: "Magasinier", purchaser: "Responsable achats" };
      const jobTitle = type === "staff" ? (customRole?.name ?? jobTitles[account.role] ?? "Membre") : null;
      const agentId = await runAtomically(db, async tx => {
        const result = await tx.insert(agents).values({ companyId: ctx.user.companyId, name: account.name || "Membre", type, jobTitle, email: account.email ?? null, phone: account.phone ?? null, userId: account.id, active: true });
        const createdId = Number(result[0].insertId);
        await tx.insert(remunerationProfiles).values({ beneficiaryType: "agent", beneficiaryId: createdId, companyId: ctx.user.companyId, remunerationMode: type === "staff" ? "fixed" : "commission", fixedMonthlyCents: 0, commissionBasis: "revenue", rateBasisPoints: 0, active: true });
        return createdId;
      });
      await audit(ctx.user.id, "Fiche recréée", "Agent", agentId, `Fiche d’équipe recréée pour le compte existant de ${account.name ?? "membre"}.`);
      return { agentId };
    }),
    /** Donne à un agent commercial l'accès à son espace : compte lié à sa fiche, historique conservé. */
    grantAccess: permissionProcedure("team.manage").input(z.object({ id: z.number().int().positive(), role: z.enum(STAFF_ACCESS_ROLES).optional(), customRoleId: z.number().int().positive().optional(), email: optionalLoginEmail, username: z.string().trim().min(3).max(80).regex(/^[a-zA-Z0-9._-]+$/, "L’identifiant ne peut contenir que des lettres, chiffres, points, tirets et tirets bas."), password: z.string().min(8).max(128) })).mutation(async ({ ctx, input }) => {
      const db = await dbOrThrow();
      const agent = (await db.select().from(agents).where(and(eq(agents.id, input.id), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0];
      if (!agent || !agent.active) throw new TRPCError({ code: "NOT_FOUND", message: "Agent actif introuvable." });
      if (agent.type === "staff" && !input.role) throw new TRPCError({ code: "BAD_REQUEST", message: "Choisissez le rôle de ce membre dans l’application." });
      const accountRole = agent.type === "cashier" ? "cashier" : agent.type === "sales_agent" ? "agent" : input.role!;
      const customRole = accountRole === "custom" ? (input.customRoleId ? (await db.select({ id: customRoles.id }).from(customRoles).where(and(eq(customRoles.id, input.customRoleId), companyScope(customRoles.companyId, ctx.user.companyId))).limit(1))[0] : undefined) : null;
      if (accountRole === "custom" && !customRole) throw new TRPCError({ code: "BAD_REQUEST", message: "Choisissez un rôle personnalisé existant." });
      const customRoleId = customRole?.id ?? null;
      if (input.email) await ensureLoginEmailAvailable(db, ctx.user.companyId, input.email);
      await ensureUsernameAvailable(db, ctx.user.companyId, input.username);
      const passwordHash = await hashPassword(input.password);
      const existing = agent.userId ? (await db.select().from(users).where(and(eq(users.id, agent.userId), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0] : undefined;
      let userId: number;
      if (existing) {
        // Accès retiré puis redonné : même compte réactivé, nouveaux identifiants.
        userId = existing.id;
        if (!existing.active) await assertSubscriptionQuota(db, ctx.user.companyId, "users");
        await db.update(users).set({ active: true, name: agent.name, email: input.email ?? null, emailNormalized: normalizeAuthEmail(input.email), role: accountRole, customRoleId }).where(eq(users.id, userId));
        const credential = (await db.select().from(sellerCredentials).where(eq(sellerCredentials.userId, userId)).limit(1))[0];
        if (credential) await db.update(sellerCredentials).set({ username: input.username, passwordHash, companyId: ctx.user.companyId }).where(eq(sellerCredentials.id, credential.id));
        else await db.insert(sellerCredentials).values({ userId, companyId: ctx.user.companyId, username: input.username, passwordHash });
      } else {
        const result = await db.insert(users).values({ openId: `local_${accountRole}_${randomUUID()}`, name: agent.name, email: input.email ?? null, emailNormalized: normalizeAuthEmail(input.email), phone: agent.phone ?? null, loginMethod: "password", role: accountRole, customRoleId, active: true, avatarUrl: agent.avatarUrl ?? null, companyId: ctx.user.companyId });
        userId = Number(result[0].insertId);
        await db.insert(sellerCredentials).values({ userId, companyId: ctx.user.companyId, username: input.username, passwordHash });
        await db.update(agents).set({ userId }).where(and(eq(agents.id, agent.id), companyScope(agents.companyId, ctx.user.companyId)));
      }
      await audit(ctx.user.id, "Accès accordé", "Agent", agent.id, `${agent.name} peut se connecter (rôle ${accountRole}, identifiant ${input.username}).`);
      return { userId };
    }),
    /** Nouveau mot de passe pour le compte d'un agent. */
    resetAccessPassword: permissionProcedure("team.manage").input(z.object({ id: z.number().int().positive(), password: z.string().min(8).max(128) })).mutation(async ({ ctx, input }) => {
      const db = await dbOrThrow();
      const agent = (await db.select().from(agents).where(and(eq(agents.id, input.id), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0];
      if (!agent?.userId) throw new TRPCError({ code: "NOT_FOUND", message: "Cet agent n’a pas d’accès à l’application." });
      await db.update(sellerCredentials).set({ passwordHash: await hashPassword(input.password) }).where(eq(sellerCredentials.userId, agent.userId));
      await audit(ctx.user.id, "Mot de passe", "Agent", agent.id, `Nouveau mot de passe défini pour ${agent.name}.`);
      return { success: true };
    }),
    /** Retire l'accès : le compte est désactivé, la fiche et son historique restent. */
    revokeAccess: permissionProcedure("team.manage").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await dbOrThrow();
      const agent = (await db.select().from(agents).where(and(eq(agents.id, input.id), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0];
      if (!agent?.userId) throw new TRPCError({ code: "NOT_FOUND", message: "Cet agent n’a pas d’accès à l’application." });
      await db.update(users).set({ active: false }).where(and(eq(users.id, agent.userId), companyScope(users.companyId, ctx.user.companyId)));
      await audit(ctx.user.id, "Accès retiré", "Agent", agent.id, `${agent.name} ne peut plus se connecter.`);
      return { success: true };
    }),
    // Vendeur → agent commercial ou caissier : même compte de connexion (identifiant et mot de passe conservés), fiche d’équipe liée.
    convertSellerToAgent: permissionProcedure("team.manage").input(z.object({ id: z.number().int().positive(), type: z.enum(["sales_agent", "cashier"]), phone: z.string().trim().max(50).nullable(), remuneration: remunerationInput })).mutation(async ({ ctx, input }) => {
      if (ctx.user.id === input.id) throw new TRPCError({ code: "BAD_REQUEST", message: "Vous ne pouvez pas convertir votre propre compte vendeur." });
      const db = await dbOrThrow();
      const source = (await db.select().from(users).where(and(eq(users.id, input.id), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0];
      if (!source || source.role !== "seller" || !source.active) throw new TRPCError({ code: "NOT_FOUND", message: "Vendeur actif introuvable." });
      const agentId = await runAtomically(db, async tx => {
        const assignments = await tx.select({ warehouseId: sellerWarehouseAssignments.warehouseId }).from(sellerWarehouseAssignments).where(and(companyScope(sellerWarehouseAssignments.companyId, ctx.user.companyId), eq(sellerWarehouseAssignments.sellerUserId, source.id)));
        const previous = (await tx.select({ id: agents.id }).from(agents).where(eq(agents.userId, source.id)).limit(1))[0];
        if (previous) await tx.update(agents).set({ userId: null }).where(eq(agents.id, previous.id));
        const result = await tx.insert(agents).values({ companyId: ctx.user.companyId, name: source.name || "Agent", type: input.type, email: source.email, phone: input.phone ?? source.phone ?? null, active: true, avatarUrl: source.avatarUrl ?? null, userId: source.id, warehouseScope: assignments.length ? "selected" : "all" });
        const createdId = Number(result[0].insertId);
        if (assignments.length) await tx.insert(salesAgentWarehouseAssignments).values(assignments.map((row: { warehouseId: number }) => ({ companyId: ctx.user.companyId!, agentId: createdId, warehouseId: row.warehouseId, createdByUserId: ctx.user.id })));
        await tx.insert(remunerationProfiles).values({ companyId: ctx.user.companyId, beneficiaryType: "agent", beneficiaryId: createdId, ...input.remuneration });
        await tx.update(users).set({ role: input.type === "cashier" ? "cashier" : "agent", customRoleId: null }).where(and(eq(users.id, source.id), companyScope(users.companyId, ctx.user.companyId)));
        await tx.delete(sellerWarehouseAssignments).where(and(companyScope(sellerWarehouseAssignments.companyId, ctx.user.companyId), eq(sellerWarehouseAssignments.sellerUserId, source.id)));
        await tx.update(userSessions).set({ revokedAt: new Date() }).where(and(eq(userSessions.userId, source.id), isNull(userSessions.revokedAt)));
        return createdId;
      });
      await audit(ctx.user.id, "Conversion", "Vendeur", source.id, `${source.name || "Vendeur"} converti en ${input.type === "cashier" ? "caissier" : "agent commercial"} (même identifiant)`);
      return { id: agentId };
    }),
  }),
  sellers: router({
    list: permissionProcedure("team.view").query(async ({ ctx }) => { const db = await dbOrThrow(); const [sellerRows, assignments] = await Promise.all([db.select({ id: users.id, name: users.name, email: users.email, phone: users.phone, active: users.active, avatarUrl: users.avatarUrl, username: sellerCredentials.username }).from(users).leftJoin(sellerCredentials, eq(sellerCredentials.userId, users.id)).where(and(eq(users.role, "seller"), companyScope(users.companyId, ctx.user.companyId))).orderBy(users.name), db.select({ sellerUserId: sellerWarehouseAssignments.sellerUserId, warehouseId: sellerWarehouseAssignments.warehouseId, warehouseRole: sellerWarehouseAssignments.warehouseRole, warehouseName: warehouses.name }).from(sellerWarehouseAssignments).leftJoin(warehouses, eq(warehouses.id, sellerWarehouseAssignments.warehouseId)).where(companyScope(sellerWarehouseAssignments.companyId, ctx.user.companyId))]); return sellerRows.map(seller => { const own = assignments.filter(assignment => assignment.sellerUserId === seller.id); return { ...seller, username: seller.username?.startsWith("rolelogin-") ? null : seller.username, warehouseIds: own.map(assignment => assignment.warehouseId), warehouseRoles: own.map(assignment => ({ warehouseId: assignment.warehouseId, warehouseName: assignment.warehouseName ?? "Entrepôt", role: assignment.warehouseRole })) }; }); }),
    assignments: router({
      get: permissionProcedure("team.view").input(z.object({ sellerId: z.number().int().positive() })).query(async ({ ctx, input }) => { const db = await dbOrThrow(); const seller = (await db.select({ id: users.id }).from(users).where(and(eq(users.id, input.sellerId), eq(users.role, "seller"), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0]; if (!seller) throw new TRPCError({ code: "NOT_FOUND", message: "Vendeur introuvable." }); return db.select({ warehouseId: sellerWarehouseAssignments.warehouseId }).from(sellerWarehouseAssignments).where(and(companyScope(sellerWarehouseAssignments.companyId, ctx.user.companyId), eq(sellerWarehouseAssignments.sellerUserId, seller.id))); }),
      save: permissionProcedure("team.manage").input(z.object({ sellerId: z.number().int().positive(), warehouseIds: z.array(z.number().int().positive()).max(100) })).mutation(async ({ ctx, input }) => { const db = await dbOrThrow(); const ids = input.warehouseIds.filter((warehouseId, index, values) => values.indexOf(warehouseId) === index); await db.transaction(async tx => { const seller = (await tx.select({ id: users.id }).from(users).where(and(eq(users.id, input.sellerId), eq(users.role, "seller"), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0]; if (!seller) throw new TRPCError({ code: "NOT_FOUND", message: "Vendeur introuvable." }); const selected = ids.length ? await tx.select({ id: warehouses.id }).from(warehouses).where(and(companyScope(warehouses.companyId, ctx.user.companyId), eq(warehouses.active, true), inArray(warehouses.id, ids))) : []; if (selected.length !== ids.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Sélectionnez uniquement des entrepôts actifs de votre entreprise." }); // Les dépôts conservés gardent leur rôle (gérant, caissier) : on ne retire que les dépôts décochés et on n’ajoute que les nouveaux.
        const existing = await tx.select({ warehouseId: sellerWarehouseAssignments.warehouseId }).from(sellerWarehouseAssignments).where(and(companyScope(sellerWarehouseAssignments.companyId, ctx.user.companyId), eq(sellerWarehouseAssignments.sellerUserId, seller.id)));
        const removed = existing.map(row => row.warehouseId).filter(id => !ids.includes(id));
        const added = ids.filter(id => !existing.some(row => row.warehouseId === id));
        if (removed.length) await tx.delete(sellerWarehouseAssignments).where(and(companyScope(sellerWarehouseAssignments.companyId, ctx.user.companyId), eq(sellerWarehouseAssignments.sellerUserId, seller.id), inArray(sellerWarehouseAssignments.warehouseId, removed)));
        if (added.length) await tx.insert(sellerWarehouseAssignments).values(added.map(warehouseId => ({ companyId: ctx.user.companyId!, sellerUserId: seller.id, warehouseId, createdByUserId: ctx.user.id }))); }); await audit(ctx.user.id, "Affectations entrepôts", "Vendeur", input.sellerId, `${ids.length} entrepôt(s) attribué(s).`); return { success: true, warehouseIds: ids }; }),
    }),
    create: permissionProcedure("team.manage").input(sellerInput).mutation(async ({ ctx, input }) => { const db = await dbOrThrow(); const openId = `local_seller_${randomUUID()}`; if (input.email) await ensureLoginEmailAvailable(db, ctx.user.companyId, input.email); await ensureUsernameAvailable(db, ctx.user.companyId, input.username); try { const userId = await runAtomically(db, async tx => { await assertSubscriptionQuota(tx, ctx.user.companyId, "users"); const result = await tx.insert(users).values({ openId, name: input.name, email: input.email ?? null, emailNormalized: normalizeAuthEmail(input.email), phone: input.phone ?? null, loginMethod: "password", role: "seller", active: true, companyId: ctx.user.companyId }); const createdId = Number(result[0].insertId); await tx.insert(sellerCredentials).values({ userId: createdId, companyId: ctx.user.companyId, username: input.username, passwordHash: await hashPassword(input.password) }); await tx.insert(remunerationProfiles).values({ beneficiaryType: "user", beneficiaryId: createdId, companyId: ctx.user.companyId, ...input.remuneration }); const defaultWarehouse = await assignableWarehouse(tx, ctx.user.companyId, input.warehouseId); if (defaultWarehouse) await tx.insert(sellerWarehouseAssignments).values({ companyId: ctx.user.companyId!, sellerUserId: createdId, warehouseId: defaultWarehouse.id, createdByUserId: ctx.user.id }); await attachSalaryScheduleFromTemplate(tx, input.salarySchedule, ctx.user.companyId, ctx.user.id, { type: "user", id: createdId, name: input.name }); return createdId; }); await audit(ctx.user.id, "Création", "Vendeur", userId, `Vendeur ${input.name} créé avec accès et dépôt attribué${input.salarySchedule?.templateId ? ", et échéance liée" : ""}.`); await syncDailyAllowanceSchedule(db, ctx.user.companyId!, ctx.user.id, { type: "user", id: userId, name: input.name }, input.remuneration); return { id: userId }; } catch (error) { if (error instanceof TRPCError) throw error; throw new TRPCError({ code: "CONFLICT", message: "Cette adresse e-mail ou cet identifiant interne est déjà utilisé.", cause: error }); } }),
    update: permissionProcedure("team.manage").input(sellerInput.extend({ id: z.number().int().positive(), password: z.string().min(8).max(128).optional() })).mutation(async ({ ctx, input }) => { const db = await dbOrThrow(); const { id, username, password, remuneration, salarySchedule: _salarySchedule, ...userData } = input; const seller = (await db.select().from(users).where(and(eq(users.id, id), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0]; if (!seller || seller.role !== "seller") throw new TRPCError({ code: "NOT_FOUND", message: "Vendeur introuvable." }); if (userData.email) await ensureLoginEmailAvailable(db, ctx.user.companyId, userData.email, id); await ensureUsernameAvailable(db, ctx.user.companyId, username, id); await db.update(users).set({ name: userData.name, email: userData.email ?? null, emailNormalized: normalizeAuthEmail(userData.email), phone: userData.phone ?? null }).where(and(eq(users.id, id), companyScope(users.companyId, ctx.user.companyId))); const credential = (await db.select().from(sellerCredentials).where(eq(sellerCredentials.userId, id)).limit(1))[0]; if (!credential) throw new TRPCError({ code: "NOT_FOUND", message: "Identifiants vendeur introuvables." }); const credentialData: { username: string; passwordHash?: string } = { username }; if (password) credentialData.passwordHash = await hashPassword(password); await db.update(sellerCredentials).set(credentialData).where(eq(sellerCredentials.id, credential.id)); const profile = (await db.select().from(remunerationProfiles).where(companyScope(remunerationProfiles.companyId, ctx.user.companyId))).find(item => item.beneficiaryType === "user" && item.beneficiaryId === id); if (profile) await db.update(remunerationProfiles).set(remuneration).where(eq(remunerationProfiles.id, profile.id)); else await db.insert(remunerationProfiles).values({ beneficiaryType: "user", beneficiaryId: id, companyId: ctx.user.companyId, ...remuneration }); await audit(ctx.user.id, "Modification", "Vendeur", id, `Vendeur ${input.name} modifié`); await syncDailyAllowanceSchedule(db, ctx.user.companyId!, ctx.user.id, { type: "user", id: input.id, name: input.name }, input.remuneration); return { success: true }; }),
    remove: permissionProcedure("team.manage").input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => { if (ctx.user.id === input.id) throw new TRPCError({ code: "BAD_REQUEST", message: "Vous ne pouvez pas désactiver votre propre compte." }); const db = await dbOrThrow(); await db.update(users).set({ active: false }).where(and(eq(users.id, input.id), companyScope(users.companyId, ctx.user.companyId))); await audit(ctx.user.id, "Suppression", "Vendeur", input.id, "Vendeur désactivé et conservé dans l’historique"); return { success: true }; }),
  }),
  settings: router({
    // Lisible par tous les comptes de l’entreprise (identité, devise, couleur, règles du comptoir) : aucune donnée secrète ; seule la modification est réservée.
    get: protectedProcedure.query(async ({ ctx }) => { const db = await dbOrThrow(); const [settings, plan] = await Promise.all([companySettings(db, ctx.user.companyId), getEffectivePlan(db, ctx.user.companyId)]); return { ...settings, poweredBy: plan.branding ? `Géré avec ${PRODUCT_BRAND}` : null }; }),
    /** Réglages utiles à l’encaissement et à la facturation, lisibles par tout poste de vente (sans données sensibles). */
    checkout: permissionProcedure("sales.create").query(async ({ ctx }) => { const db = await dbOrThrow(); const pick = ((await companySettings(db, ctx.user.companyId)) ?? {}) as Record<string, unknown>; const keys = ["defaultSalesAgentId", "defaultCashierId", "requireSalesAgent", "requireCashier", "paymentCashEnabled", "paymentCardEnabled", "paymentMobileMoneyEnabled", "paymentBankTransferEnabled", "paymentCreditEnabled", "companyName", "companyLogoUrl", "companyAddress", "companyPhone", "companyEmail", "companyFooter", "ticketHeader", "ticketFooter", "ticketWidthMm", "receiptPrintMode", "companyCountry", "companyRccm", "companyIfu", "companyTaxRegime", "companyTaxOffice", "showWholesaleToSellers", "changeVouchersEnabled", "changeVoucherOnReturns", "changeVoucherCustomerMode"]; return Object.fromEntries(keys.map(key => [key, pick[key] ?? null])) as { receiptPrintMode: "ask" | "auto" | "never" | null; defaultSalesAgentId: number | null; defaultCashierId: number | null; requireSalesAgent: boolean | null; requireCashier: boolean | null; paymentCashEnabled: boolean | null; paymentCardEnabled: boolean | null; paymentMobileMoneyEnabled: boolean | null; paymentBankTransferEnabled: boolean | null; paymentCreditEnabled: boolean | null; companyName: string | null; companyLogoUrl: string | null; companyAddress: string | null; companyPhone: string | null; companyEmail: string | null; companyFooter: string | null; ticketHeader: string | null; ticketFooter: string | null; ticketWidthMm: "58" | "80" | null; changeVouchersEnabled: boolean | null; changeVoucherOnReturns: boolean | null; changeVoucherCustomerMode: "anonymous" | "optional" | "required" | null }; }),
    save: permissionProcedure("team.manage").input(z.object({ defaultSalesAgentId: z.number().int().positive().nullable(), defaultCashierId: z.number().int().positive().nullable(), requireSalesAgent: z.boolean(), requireCashier: z.boolean(), currency: z.enum(CURRENCIES).default("XOF"), primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "La couleur principale doit être au format hexadécimal.").optional(), paymentCashEnabled: z.boolean().optional(), paymentCardEnabled: z.boolean().optional(), paymentMobileMoneyEnabled: z.boolean().optional(), paymentBankTransferEnabled: z.boolean().optional(), paymentCreditEnabled: z.boolean().optional(), showWholesaleToSellers: z.boolean().optional(), sellerCanOverridePrice: z.boolean().optional(), sellerCanSellBelowPrice: z.boolean().optional(), sellerMaxDiscountPercent: z.number().int().min(0).max(100).optional(), sellerCanCancelInvoice: z.boolean().optional(), sellerCanRefund: z.boolean().optional(), sellerCanCorrectStock: z.boolean().optional(), sellerCanEditPurchasePrice: z.boolean().optional(), vatEnabled: z.boolean().optional(), vatRateBasisPoints: z.number().int().min(0).max(10000).optional(), defaultDeliveryFeeCents: z.number().int().min(0).max(MAX_CENTS).optional(), customerSuggestionsEnabled: z.boolean().optional(), customerSuggestionsLimit: z.number().int().min(1).max(12).optional(), receiptPrintMode: z.enum(["ask", "auto", "never"]).optional(), heroStyle: z.enum(HERO_STYLES).optional() }).merge(vatSettingsInput).merge(companyIdentityInput)).mutation(async ({ ctx, input }) => { const db = await dbOrThrow(); forgetCompanyCurrency(ctx.user.companyId!); const current = (await db.select().from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0]; const data = { ...input, companyId: ctx.user.companyId, primaryColor: input.primaryColor?.toUpperCase() ?? current?.primaryColor ?? "#0B6E76", ...(input.companyCountry && input.companyCountry !== current?.companyCountry ? { timezone: countryProfile(input.companyCountry).timezone } : {}), companyName: input.companyName ?? current?.companyName ?? "KasoCaisse", companyLogoUrl: input.companyLogoUrl ?? current?.companyLogoUrl ?? null, companySignatureUrl: input.companySignatureUrl ?? current?.companySignatureUrl ?? null, companySignatureLabel: input.companySignatureLabel ?? current?.companySignatureLabel ?? "Signature & cachet", companyAgreementLabel: input.companyAgreementLabel ?? current?.companyAgreementLabel ?? "Bon pour accord", companySignatureAlignment: input.companySignatureAlignment ?? current?.companySignatureAlignment ?? "right", companyAddress: input.companyAddress ?? current?.companyAddress ?? null, companyPhone: input.companyPhone ?? current?.companyPhone ?? null, companyEmail: input.companyEmail ?? current?.companyEmail ?? null, companyFooter: input.companyFooter ?? current?.companyFooter ?? null, ticketHeader: input.ticketHeader ?? current?.ticketHeader ?? "Merci de votre achat", ticketFooter: input.ticketFooter ?? current?.ticketFooter ?? "À bientôt", ticketWidthMm: input.ticketWidthMm ?? current?.ticketWidthMm ?? "80", paymentCashEnabled: input.paymentCashEnabled ?? current?.paymentCashEnabled ?? true, paymentCardEnabled: input.paymentCardEnabled ?? current?.paymentCardEnabled ?? true, paymentMobileMoneyEnabled: input.paymentMobileMoneyEnabled ?? current?.paymentMobileMoneyEnabled ?? true, paymentBankTransferEnabled: input.paymentBankTransferEnabled ?? current?.paymentBankTransferEnabled ?? true, paymentCreditEnabled: input.paymentCreditEnabled ?? current?.paymentCreditEnabled ?? true, sellerCanOverridePrice: input.sellerCanOverridePrice ?? current?.sellerCanOverridePrice ?? false, sellerCanSellBelowPrice: input.sellerCanSellBelowPrice ?? current?.sellerCanSellBelowPrice ?? false, sellerMaxDiscountPercent: input.sellerMaxDiscountPercent ?? current?.sellerMaxDiscountPercent ?? 0, sellerCanCancelInvoice: input.sellerCanCancelInvoice ?? current?.sellerCanCancelInvoice ?? false, sellerCanRefund: input.sellerCanRefund ?? current?.sellerCanRefund ?? false, sellerCanCorrectStock: input.sellerCanCorrectStock ?? current?.sellerCanCorrectStock ?? false, sellerCanEditPurchasePrice: input.sellerCanEditPurchasePrice ?? current?.sellerCanEditPurchasePrice ?? false, vatEnabled: input.vatEnabled ?? current?.vatEnabled ?? false, vatRateBasisPoints: input.vatRateBasisPoints ?? current?.vatRateBasisPoints ?? 0, defaultDeliveryFeeCents: input.defaultDeliveryFeeCents ?? current?.defaultDeliveryFeeCents ?? 0, customerSuggestionsEnabled: input.customerSuggestionsEnabled ?? current?.customerSuggestionsEnabled ?? true, customerSuggestionsLimit: input.customerSuggestionsLimit ?? current?.customerSuggestionsLimit ?? 4, receiptPrintMode: input.receiptPrintMode ?? current?.receiptPrintMode ?? "ask", heroStyle: input.heroStyle ?? current?.heroStyle ?? "brand", updatedByUserId: ctx.user.id }; if (current) await db.update(saleSettings).set(data).where(eq(saleSettings.id, current.id)); else await db.insert(saleSettings).values(data); await audit(ctx.user.id, "Paramètres mis à jour", "Entreprise", null, `Paramètres et identité ${data.companyName} mis à jour`); return { success: true }; }),
    uploadLogo: adminProcedure.input(z.object({ dataUrl: z.string().min(30).max(4_000_000), filename: z.string().trim().min(1).max(120) })).mutation(async ({ ctx, input }) => { const match = input.dataUrl.match(/^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/); if (!match) throw new TRPCError({ code: "BAD_REQUEST", message: "Le logo doit être une image PNG, JPEG, WEBP ou SVG." }); const mimeType = match[1]; const buffer = Buffer.from(match[2], "base64"); if (buffer.byteLength > 2 * 1024 * 1024) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "Le logo ne doit pas dépasser 2 Mo." }); const extension = mimeType === "image/jpeg" ? "jpg" : mimeType === "image/svg+xml" ? "svg" : mimeType.split("/")[1]; const { url } = await storagePut(`company/${ctx.user.companyId ?? "legacy"}/logo.${extension}`, buffer, mimeType); const db = await dbOrThrow(); const current = await companySettings(db, ctx.user.companyId); if (current) await db.update(saleSettings).set({ companyLogoUrl: url, updatedByUserId: ctx.user.id }).where(eq(saleSettings.id, current.id)); else await db.insert(saleSettings).values({ companyId: ctx.user.companyId, companyLogoUrl: url, updatedByUserId: ctx.user.id }); await audit(ctx.user.id, "Logo mis à jour", "Entreprise", null, `Logo ${input.filename} enregistré`); return { url}; }),
    /** Retire le logo de l’entreprise (factures, devis et tickets s’impriment sans logo). */
    removeLogo: adminProcedure.mutation(async ({ ctx }) => { const db = await dbOrThrow(); const current = await companySettings(db, ctx.user.companyId); if (current?.companyLogoUrl) await db.update(saleSettings).set({ companyLogoUrl: null, updatedByUserId: ctx.user.id }).where(eq(saleSettings.id, current.id)); await audit(ctx.user.id, "Logo retiré", "Entreprise", null, "Logo de l’entreprise retiré"); return { success: true }; }),
    uploadSignature: adminProcedure.input(z.object({ dataUrl: z.string().min(30).max(4_000_000), filename: z.string().trim().min(1).max(120) })).mutation(async ({ ctx, input }) => { const match = input.dataUrl.match(/^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/); if (!match) throw new TRPCError({ code: "BAD_REQUEST", message: "La signature doit être une image PNG, JPEG, WEBP ou SVG." }); const mimeType = match[1]; const buffer = Buffer.from(match[2], "base64"); if (buffer.byteLength > 2 * 1024 * 1024) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "La signature ne doit pas dépasser 2 Mo." }); const extension = mimeType === "image/jpeg" ? "jpg" : mimeType === "image/svg+xml" ? "svg" : mimeType.split("/")[1]; const { url } = await storagePut(`company/${ctx.user.companyId ?? "legacy"}/signature.${extension}`, buffer, mimeType); const db = await dbOrThrow(); const current = await companySettings(db, ctx.user.companyId); if (current) await db.update(saleSettings).set({ companySignatureUrl: url, updatedByUserId: ctx.user.id }).where(eq(saleSettings.id, current.id)); else await db.insert(saleSettings).values({ companyId: ctx.user.companyId, companySignatureUrl: url, updatedByUserId: ctx.user.id }); await audit(ctx.user.id, "Signature mise à jour", "Entreprise", null, `Signature ou cachet ${input.filename} enregistré`); return { url }; }),
  }),
  remuneration: router({
    list: permissionProcedure("payroll.manage").query(async ({ ctx }) => (await dbOrThrow()).select().from(remunerationProfiles).where(companyScope(remunerationProfiles.companyId, ctx.user.companyId)).orderBy(desc(remunerationProfiles.updatedAt))),
    save: permissionProcedure("team.manage").input(z.object({ beneficiaryType: z.enum(["user", "agent"]), beneficiaryId: z.number().int().positive(), remunerationMode: z.enum(["fixed", "commission", "fixed_plus_commission"]), fixedMonthlyCents: z.number().int().min(0), commissionBasis: z.enum(["revenue", "net_profit"]), rateBasisPoints: z.number().int().min(0).max(10000), active: z.boolean() })).mutation(async ({ ctx, input }) => { const db = await dbOrThrow(); const beneficiary = input.beneficiaryType === "user" ? (await db.select().from(users).where(and(eq(users.id, input.beneficiaryId), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0] : (await db.select().from(agents).where(and(eq(agents.id, input.beneficiaryId), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0]; if (!beneficiary) throw new TRPCError({ code: "NOT_FOUND", message: "Bénéficiaire introuvable." }); const current = (await db.select().from(remunerationProfiles).where(companyScope(remunerationProfiles.companyId, ctx.user.companyId))).find(item => item.beneficiaryType === input.beneficiaryType && item.beneficiaryId === input.beneficiaryId); if (current) await db.update(remunerationProfiles).set(input).where(eq(remunerationProfiles.id, current.id)); else await db.insert(remunerationProfiles).values({ ...input, companyId: ctx.user.companyId }); await audit(ctx.user.id, "Rémunération configurée", "Agent", input.beneficiaryId, "Profil de rémunération mis à jour"); return { success: true }; }),
  }),
  sales: router({
    list: permissionProcedure("sales.view").query(({ ctx }) => listSales(ctx.user.companyId)),
    detail: permissionProcedure("sales.view").input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => { const db = await dbOrThrow(); const sale = (await db.select().from(sales).where(and(eq(sales.id, input.id), companyScope(sales.companyId, ctx.user.companyId))).limit(1))[0]; if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Facture introuvable." }); if (sale.warehouseId != null) await assertSellerWarehouseAccess(db, ctx.user, sale.warehouseId); const [customer, items, payments, commissions, seller, salesAgent, cashier, returns] = await Promise.all([sale.customerId ? (await db.select().from(customers).where(and(eq(customers.id, sale.customerId), companyScope(customers.companyId, ctx.user.companyId))).limit(1))[0] ?? null : null, db.select().from(saleItems).where(eq(saleItems.saleId, sale.id)), db.select().from(salePayments).where(eq(salePayments.saleId, sale.id)), db.select().from(saleCommissions).where(eq(saleCommissions.saleId, sale.id)), (await db.select().from(users).where(and(eq(users.id, sale.sellerUserId), companyScope(users.companyId, ctx.user.companyId))).limit(1))[0] ?? null, sale.salesAgentId ? (await db.select().from(agents).where(and(eq(agents.id, sale.salesAgentId), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0] ?? null : null, sale.cashierId ? (await db.select().from(agents).where(and(eq(agents.id, sale.cashierId), companyScope(agents.companyId, ctx.user.companyId))).limit(1))[0] ?? null : null, db.select().from(saleReturns).where(and(eq(saleReturns.saleId, sale.id), companyScope(saleReturns.companyId, ctx.user.companyId)))]); const changeVoucherRows = await db.select({ code: changeVouchers.code, source: changeVouchers.source, initialCents: changeVouchers.initialCents, balanceCents: changeVouchers.balanceCents, expiresAt: changeVouchers.expiresAt, status: changeVouchers.status, customerId: changeVouchers.customerId }).from(changeVouchers).where(and(companyScope(changeVouchers.companyId, ctx.user.companyId), eq(changeVouchers.saleId, sale.id))); return { sale, customer, items, payments, changeVouchers: changeVoucherRows, commissions, returns: returns.sort((a: any, b: any) => b.createdAt.getTime() - a.createdAt.getTime()), participants: { seller: seller ? { id: seller.id, name: seller.name || seller.email || "Vendeur", role: "Vendeur" } : null, salesAgent: salesAgent ? { id: salesAgent.id, name: salesAgent.name, role: "Agent commercial" } : null, cashier: cashier ? { id: cashier.id, name: cashier.name, role: "Caissier" } : null } }; }),
    create: permissionProcedure("sales.create").input(z.object({ customerId: z.number().int().positive(), warehouseId: z.number().int().positive().optional(), salesAgentId: z.number().int().positive().nullable(), cashierId: z.number().int().positive().nullable(), paymentMethod: z.enum(["cash", "card", "mobile_money", "bank_transfer", "credit"]), note: z.string().trim().max(1000).nullable(), deliveryFeeCents: z.number().int().min(0).max(MAX_CENTS).default(0), items: z.array(z.object({ productId: z.number().int().positive(), quantity: z.number().int().positive() })).min(1) })).mutation(async ({ ctx, input }) => { if (ctx.user.role === "cashier") throw new TRPCError({ code: "FORBIDDEN", message: "Le caissier ne crée que des tickets de caisse." });
      const db = await dbOrThrow();
      const invoiceNumber = `FAC-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${Date.now().toString().slice(-7)}`;
      await db.transaction(async tx => {
        const [customer] = await tx.select().from(customers).where(and(eq(customers.id, input.customerId), companyScope(customers.companyId, ctx.user.companyId))).limit(1);
        if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "Client introuvable." });
        const settings = (await tx.select().from(saleSettings).where(companyScope(saleSettings.companyId, ctx.user.companyId)).limit(1))[0];
        const salesAgentId = input.salesAgentId ?? settings?.defaultSalesAgentId ?? null;
        const cashierId = input.cashierId ?? settings?.defaultCashierId ?? null;
        if (settings?.requireCashier && !cashierId) throw new TRPCError({ code: "BAD_REQUEST", message: "Un caissier est requis pour cette vente." });
        const associatedIds = [salesAgentId, cashierId].filter((id): id is number => id !== null);
        const selectedAgents = associatedIds.length ? await tx.select().from(agents).where(and(inArray(agents.id, associatedIds), companyScope(agents.companyId, ctx.user.companyId))) : [];
        if (salesAgentId && !selectedAgents.some(agent => agent.id === salesAgentId && agent.type === "sales_agent" && agent.active)) throw new TRPCError({ code: "BAD_REQUEST", message: "Agent commercial invalide." });
        if (cashierId && !selectedAgents.some(agent => agent.id === cashierId && agent.type === "cashier" && agent.active)) throw new TRPCError({ code: "BAD_REQUEST", message: "Caissier invalide." });
        const productIds = input.items.map(item => item.productId);
        const productRows = await tx.select().from(products).where(and(inArray(products.id, productIds), companyScope(products.companyId, ctx.user.companyId)));
        if (productRows.length !== productIds.length) throw new TRPCError({ code: "NOT_FOUND", message: "Un produit de la vente est introuvable." });
        const authorizationsJson = await assertSaleAuthorizations(tx, ctx.user, { customerId: customer.id, products: productRows });
        const defaultWarehouse = input.warehouseId ? null : await getDefaultWarehouse(tx, ctx.user.companyId);
        const warehouse = input.warehouseId ? await assertSellerWarehouseAccess(tx, ctx.user, input.warehouseId, { requireActive: true }) : ctx.user.role === "seller" ? await assertSellerWarehouseAccess(tx, ctx.user, defaultWarehouse!.id, { requireActive: true }) : defaultWarehouse!;
        const selectedSalesAgent = selectedAgents.find(agent => agent.id === salesAgentId);
        if (salesAgentId && selectedSalesAgent?.warehouseScope === "selected") {
          const assignments = await tx.select({ warehouseId: salesAgentWarehouseAssignments.warehouseId }).from(salesAgentWarehouseAssignments).where(and(companyScope(salesAgentWarehouseAssignments.companyId, ctx.user.companyId), eq(salesAgentWarehouseAssignments.agentId, salesAgentId)));
          if (!canCoordinateSaleFromWarehouse("selected", assignments.map(assignment => assignment.warehouseId), warehouse.id)) throw new TRPCError({ code: "FORBIDDEN", message: "Cet agent commercial n’est pas autorisé pour l’entrepôt sélectionné." });
        }
        const tierRows = productIds.length ? await tx.select().from(productPriceTiers).where(inArray(productPriceTiers.productId, productIds)) : [];
        const negotiated = await customerPriceMap(tx, ctx.user.companyId, customer.id, productIds);
        const lines = input.items.map(item => { const product = productRows.find(row => row.id === item.productId)!; const pricingType = effectiveCustomerType(customer.type, warehouse.wholesaleEnabled); const isWholesale = pricingType === "wholesale"; const negotiatedPrice = negotiated.get(product.id); const basePriceCents = negotiatedPrice ?? priceForCustomer(pricingType, product.retailPriceCents, product.wholesalePriceCents); const unitPriceCents = negotiatedPrice ?? priceForQuantityTier(basePriceCents, item.quantity, tierRows.filter(tier => tier.productId === product.id && tier.customerType === (isWholesale ? "wholesale" : "retail"))); const lineTotalCents = unitPriceCents * item.quantity; const lineCostCents = product.purchasePriceCents * item.quantity; const resultingQuantity = isStockless(product) ? product.quantity : resultingStock(product.quantity, "exit", item.quantity); return { product, quantity: item.quantity, unitPriceCents, lineTotalCents, lineCostCents, resultingQuantity }; });
        const subtotalCents = lines.reduce((sum, line) => sum + line.lineTotalCents, 0); const commercialTotals = calculateCommercialTotals({ subtotalCents, vatRateBasisPoints: settings?.vatEnabled ? settings.vatRateBasisPoints : 0, deliveryFeeCents: input.deliveryFeeCents }); const totalCents = commercialTotals.totalCents; const totalCostCents = lines.reduce((sum, line) => sum + line.lineCostCents, 0); const netProfitCents = totalCents - totalCostCents;
        const result = await tx.insert(sales).values({ authorizationsJson, companyId: ctx.user.companyId, invoiceNumber, channel: "invoice", customerId: customer.id, warehouseId: warehouse.id, sellerUserId: ctx.user.id, salesAgentId, cashierId, paymentMethod: input.paymentMethod, status: "paid", amountPaidCents: totalCents, subtotalCents, vatRateBasisPoints: commercialTotals.vatRateBasisPoints, vatCents: commercialTotals.vatCents, deliveryFeeCents: commercialTotals.deliveryFeeCents, totalCents, totalCostCents, netProfitCents, note: input.note });
        const saleId = Number(result[0].insertId);
        // Vente réglée « à crédit » : plafond, suspension et retards du client, puis échéance.
        if (input.paymentMethod === "credit") await applyCreditPolicy(tx, ctx.user, { sale: { id: saleId, customerId: customer.id }, newCreditCents: totalCents });
        const lineDetails = await saleLineDetails(tx, ctx.user.companyId, productRows);
        for (const line of lines) { const saleLine = { saleId, productId: line.product.id, productName: line.product.name, productReference: line.product.reference, productDetails: lineDetails.get(line.product.id) ?? null, quantity: line.quantity, unitPriceCents: line.unitPriceCents, purchasePriceCents: line.product.purchasePriceCents, lineTotalCents: line.lineTotalCents, lineCostCents: line.lineCostCents }; if (isStockless(line.product)) { await tx.insert(saleItems).values(saleLine); continue; } const localStock = await debitWarehouseStock(tx, ctx.user.companyId, warehouse.id, line.product.id, line.quantity, { excludeExpired: true, label: line.product.name, serials: { mode: "auto", status: "sold", saleId, customerId: customer.id, warrantyEndsAt: warrantyEndDate(new Date(), line.product.warrantyMonths), detail: `Vente ${invoiceNumber}`, userId: ctx.user.id } }); const itemResult = await tx.insert(saleItems).values({ ...saleLine, lotsJson: serializeSoldLots(localStock.lotAllocations), serialsJson: localStock.serialNumbers.length ? JSON.stringify(localStock.serialNumbers) : null, warrantyEndsAt: localStock.serialNumbers.length ? warrantyEndDate(new Date(), line.product.warrantyMonths) : null }); if (localStock.serialNumbers.length) await tx.update(productSerials).set({ saleItemId: Number(itemResult[0].insertId) }).where(and(eq(productSerials.saleId, saleId), eq(productSerials.productId, line.product.id), eq(productSerials.status, "sold"))); await tx.update(products).set({ quantity: line.resultingQuantity }).where(and(eq(products.id, line.product.id), companyScope(products.companyId, ctx.user.companyId))); await tx.insert(stockMovements).values({ companyId: ctx.user.companyId, productId: line.product.id, warehouseId: warehouse.id, type: "exit", quantity: signedMovementQuantity("exit", line.quantity), previousQuantity: localStock.previousQuantity, resultingQuantity: localStock.resultingQuantity, reason: `Vente ${invoiceNumber}`, createdByUserId: ctx.user.id }); const existingAlert = (await tx.select().from(stockAlerts).where(and(eq(stockAlerts.productId, line.product.id), companyScope(stockAlerts.companyId, ctx.user.companyId))).limit(1))[0]; if (line.resultingQuantity <= line.product.minimumQuantity) { if (existingAlert) await tx.update(stockAlerts).set({ threshold: line.product.minimumQuantity, observedQuantity: line.resultingQuantity, status: "active", resolvedAt: null }).where(eq(stockAlerts.id, existingAlert.id)); else await tx.insert(stockAlerts).values({ companyId: ctx.user.companyId, productId: line.product.id, threshold: line.product.minimumQuantity, observedQuantity: line.resultingQuantity }); } }
        // Plats et menus vendus selon leur recette : leurs ingrédients sortent du stock.
        await consumeRecipeIngredients(tx, ctx.user, { saleId, invoiceNumber, warehouseId: warehouse.id, warehouseName: warehouse.name, items: await tx.select({ id: saleItems.id, productId: saleItems.productId, quantity: saleItems.quantity, productName: saleItems.productName }).from(saleItems).where(eq(saleItems.saleId, saleId)), productRows });
        const profiles = await tx.select().from(remunerationProfiles).where(and(eq(remunerationProfiles.active, true), companyScope(remunerationProfiles.companyId, ctx.user.companyId)));
        const beneficiaries = [{ type: "user" as const, id: ctx.user.id }, ...(salesAgentId ? [{ type: "agent" as const, id: salesAgentId }] : []), ...(cashierId ? [{ type: "agent" as const, id: cashierId }] : [])];
        for (const beneficiary of beneficiaries) { const profile = profiles.find(item => item.beneficiaryType === beneficiary.type && item.beneficiaryId === beneficiary.id); if (profile) { const amount = commissionCents({ remunerationMode: profile.remunerationMode, commissionBasis: profile.commissionBasis, rateBasisPoints: profile.rateBasisPoints, invoiceRevenueCents: totalCents, invoiceNetProfitCents: netProfitCents }); if (amount > 0) await tx.insert(saleCommissions).values({ saleId, beneficiaryType: beneficiary.type, beneficiaryId: beneficiary.id, commissionBasis: profile.commissionBasis, rateBasisPoints: profile.rateBasisPoints, commissionCents: amount }); } }
        await recordSaleContainers(tx, ctx.user, { saleId, customerId: customer.id, warehouseId: warehouse.id, items: lines.map(line => ({ productId: line.product.id, quantity: line.quantity })), productRows });
        await syncLoyalty(tx, ctx.user.companyId, saleId, ctx.user.id);
        await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Vente créée", entityType: "Facture", entityId: String(saleId), detail: `Facture ${invoiceNumber} créée pour ${customer.name}` });
      });
      return { success: true, invoiceNumber };
    }),
  }),
});
