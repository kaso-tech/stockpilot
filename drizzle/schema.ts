import { boolean, decimal, index, int, json, mysqlEnum, mysqlTable, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";
import type { CategoryAttribute, ProductAttributes } from "../shared/productTypes";

/**
 * Quantité de stock : décimale (3 chiffres après la virgule) pour vendre au poids ou à la mesure
 * (2,5 kg, 1,75 m) ; lue comme un nombre JavaScript. Les produits « à l'unité » gardent des entiers.
 */
const qty = (name: string) => decimal(name, { precision: 14, scale: 3, mode: "number" });
import type { VariantAxis, VariantValues } from "../shared/variants";
/** Coordonnée GPS (degrés décimaux). */
const geo = (name: string) => decimal(name, { precision: 10, scale: 7, mode: "number" });

export const companies = mysqlTable("companies", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 200 }).notNull(),
  /** Code entreprise saisi à la connexion (ex. KASOTECH) : unique, en majuscules. */
  loginCode: varchar("loginCode", { length: 32 }).unique(),
  ownerUserId: int("ownerUserId"),
  platformStatus: mysqlEnum("platformStatus", ["active", "suspended"]).notNull().default("active"),
  suspendedAt: timestamp("suspendedAt"),
  suspensionReason: varchar("suspensionReason", { length: 400 }),
  onboardingCompletedAt: timestamp("onboardingCompletedAt"),
  onboardingSkippedAt: timestamp("onboardingSkippedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  /** Unique au sein d’une entreprise : une même personne peut avoir un compte dans plusieurs entreprises. */
  emailNormalized: varchar("emailNormalized", { length: 320 }),
  emailVerifiedAt: timestamp("emailVerifiedAt"),
  phone: varchar("phone", { length: 50 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["admin", "manager", "seller", "accountant", "viewer", "agent", "cashier", "storekeeper", "purchaser", "custom"]).default("seller").notNull(),
  /** Rôle personnalisé de l’entreprise (quand role = « custom »). */
  customRoleId: int("customRoleId"),
  active: boolean("active").notNull().default(true),
  /** Photo de profil (carrée, compressée), affichée dans l’équipe et le menu utilisateur. */
  avatarUrl: varchar("avatarUrl", { length: 1024 }),
  companyId: int("companyId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
}, table => [index("users_company_active_idx").on(table.companyId, table.active), uniqueIndex("users_company_email_unique").on(table.companyId, table.emailNormalized)]);

/** Rôles créés par l’administrateur d’une entreprise : nom et liste de permissions cochées. */
export const customRoles = mysqlTable("customRoles", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  name: varchar("name", { length: 80 }).notNull(),
  description: varchar("description", { length: 300 }),
  /** Permissions accordées (JSON : liste de clés de la matrice, ex. ["sales.view","cash.close"]). */
  permissions: text("permissions").notNull(),
  createdByUserId: int("createdByUserId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("custom_roles_company_name_unique").on(table.companyId, table.name)]);

/** Opérateurs explicitement autorisés à administrer la plateforme SaaS. */
export const platformAdminUsers = mysqlTable("platformAdminUsers", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  platformRole: mysqlEnum("platformRole", ["super_admin", "operator", "operations", "support", "billing"]).notNull().default("operator"),
  active: boolean("active").notNull().default(true),
  createdByUserId: int("createdByUserId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/** Journal append-only des actions de l’administration SaaS. */
export const platformAuditLogs = mysqlTable("platformAuditLogs", {
  id: int("id").autoincrement().primaryKey(),
  actorUserId: int("actorUserId").notNull(),
  action: varchar("action", { length: 120 }).notNull(),
  entityType: varchar("entityType", { length: 80 }).notNull(),
  entityId: int("entityId"),
  companyId: int("companyId"),
  reason: varchar("reason", { length: 400 }),
  metadataJson: text("metadataJson"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [
  index("platform_audit_company_created_idx").on(table.companyId, table.createdAt),
  index("platform_audit_actor_created_idx").on(table.actorUserId, table.createdAt),
]);

/** Événements réversibles du cycle de vie d’une entreprise sur la plateforme. */
export const companyLifecycleEvents = mysqlTable("companyLifecycleEvents", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  action: mysqlEnum("action", ["activated", "suspended"]).notNull(),
  reason: varchar("reason", { length: 400 }),
  actorUserId: int("actorUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("company_lifecycle_company_created_idx").on(table.companyId, table.createdAt)]);

/** État agrégé de synchronisation remonté par l’application d’une entreprise, sans contenu d’opération. */
export const companySyncHealth = mysqlTable("companySyncHealth", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull().unique(),
  status: mysqlEnum("status", ["healthy", "pending", "failed", "offline"]).notNull().default("healthy"),
  pendingOperations: int("pendingOperations").notNull().default(0),
  failedOperations: int("failedOperations").notNull().default(0),
  lastSyncedAt: timestamp("lastSyncedAt"),
  reportedByUserId: int("reportedByUserId"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("company_sync_health_status_updated_idx").on(table.status, table.updatedAt)]);

/** Métadonnées de supervision des traitements planifiés, sans contenu de données métier. */
export const automationJobRuns = mysqlTable("automationJobRuns", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  jobType: mysqlEnum("jobType", ["backup", "payment_due_reminders", "customer_reminders"]).notNull(),
  periodKey: varchar("periodKey", { length: 48 }).notNull(),
  correlationId: varchar("correlationId", { length: 64 }).notNull(),
  status: mysqlEnum("status", ["running", "success", "failed", "skipped"]).notNull().default("running"),
  startedAt: timestamp("startedAt").defaultNow().notNull(),
  completedAt: timestamp("completedAt"),
  durationMs: int("durationMs"),
  errorCode: varchar("errorCode", { length: 80 }),
}, table => [
  uniqueIndex("automation_job_runs_idempotency_unique").on(table.jobType, table.companyId, table.periodKey),
  index("automation_job_runs_status_started_idx").on(table.status, table.startedAt),
  index("automation_job_runs_company_started_idx").on(table.companyId, table.startedAt),
]);

/** Offre SaaS configurée par la plateforme ; aucun tarif ou paiement n’est activé sans prestataire validé. */
export const subscriptionPlans = mysqlTable("subscriptionPlans", {
  id: int("id").autoincrement().primaryKey(),
  code: varchar("code", { length: 48 }).notNull().unique(),
  name: varchar("name", { length: 120 }).notNull(),
  description: varchar("description", { length: 500 }),
  active: boolean("active").notNull().default(true),
  sortOrder: int("sortOrder").notNull().default(0),
  trialDays: int("trialDays").notNull().default(0),
  monthlyPriceCents: int("monthlyPriceCents").notNull().default(0),
  priceCents: int("priceCents").notNull().default(0),
  currency: varchar("currency", { length: 3 }).notNull().default("XOF"),
  billingInterval: mysqlEnum("billingInterval", ["monthly", "annual", "lifetime"]).notNull().default("monthly"),
  limitsJson: varchar("limitsJson", { length: 4000 }).notNull().default("{}"),
  /** Grille commerciale (FCFA) : prix annuel et prix bloqués de l'offre Fondateur ; 0 = non proposé. */
  annualPriceXof: int("annualPriceXof").notNull().default(0),
  founderPriceXof: int("founderPriceXof").notNull().default(0),
  founderAnnualPriceXof: int("founderAnnualPriceXof").notNull().default(0),
  /** Modules autorisés (JSON) ; vide = tous. */
  modulesJson: varchar("modulesJson", { length: 600 }),
  /** Mention « Géré avec … » obligatoire sur les tickets et factures. */
  branding: boolean("branding").notNull().default(false),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("subscription_plans_active_sort_idx").on(table.active, table.sortOrder)]);

/** Souscription de l’entreprise, administrée côté serveur et indépendante des paiements métier du client. */
export const companySubscriptions = mysqlTable("companySubscriptions", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull().unique(),
  planId: int("planId"),
  status: mysqlEnum("status", ["trial", "active", "past_due", "suspended", "cancelled", "manual"]).notNull().default("manual"),
  trialEndsAt: timestamp("trialEndsAt"),
  currentPeriodEndsAt: timestamp("currentPeriodEndsAt"),
  graceEndsAt: timestamp("graceEndsAt"),
  cancelledAt: timestamp("cancelledAt"),
  /** Prix Fondateur acquis au premier paiement, conservé à chaque renouvellement. */
  founder: boolean("founder").notNull().default(false),
  billingInterval: mysqlEnum("billingInterval", ["monthly", "annual"]).notNull().default("monthly"),
  /** Dernière offre dont les modules ont été appliqués (désactivation au passage en Gratuit). */
  appliedPlanCode: varchar("appliedPlanCode", { length: 48 }),
  updatedByPlatformUserId: int("updatedByPlatformUserId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("company_subscriptions_status_ends_idx").on(table.status, table.currentPeriodEndsAt)]);

/** Événements de paiement SaaS reçus, minimisés et dédupliqués avant réconciliation explicite. */
export const saasPaymentEvents = mysqlTable("saasPaymentEvents", {
  id: int("id").autoincrement().primaryKey(),
  provider: mysqlEnum("provider", ["yengapay"]).notNull().default("yengapay"),
  companyId: int("companyId"),
  eventType: varchar("eventType", { length: 96 }).notNull(),
  providerReference: varchar("providerReference", { length: 180 }),
  payloadSha256: varchar("payloadSha256", { length: 64 }).notNull(),
  signatureVerified: boolean("signatureVerified").notNull().default(false),
  status: mysqlEnum("status", ["received", "ignored", "processed", "rejected"]).notNull().default("received"),
  receivedAt: timestamp("receivedAt").defaultNow().notNull(),
  processedAt: timestamp("processedAt"),
}, table => [
  uniqueIndex("saas_payment_events_provider_payload_unique").on(table.provider, table.payloadSha256),
  index("saas_payment_events_status_received_idx").on(table.status, table.receivedAt),
  index("saas_payment_events_company_received_idx").on(table.companyId, table.receivedAt),
]);

/** Intention PayIn SaaS, créée côté serveur et réconciliée avant toute activation d’abonnement. */
export const saasPaymentIntents = mysqlTable("saasPaymentIntents", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  planId: int("planId").notNull(),
  createdByUserId: int("createdByUserId").notNull(),
  requestKey: varchar("requestKey", { length: 64 }).notNull(),
  reference: varchar("reference", { length: 180 }).notNull().unique(),
  amountCents: int("amountCents").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  billingInterval: mysqlEnum("billingInterval", ["monthly", "annual", "lifetime"]).notNull().default("monthly"),
  provider: mysqlEnum("provider", ["yengapay"]).notNull().default("yengapay"),
  providerIntentId: varchar("providerIntentId", { length: 180 }),
  providerPaymentId: varchar("providerPaymentId", { length: 180 }),
  providerStatus: varchar("providerStatus", { length: 80 }),
  checkoutUrl: varchar("checkoutUrl", { length: 1600 }),
  status: mysqlEnum("status", ["created", "pending", "confirmed", "failed", "expired", "cancelled", "reconciliation_required"]).notNull().default("created"),
  paymentEventId: int("paymentEventId"),
  confirmedAt: timestamp("confirmedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("saas_payment_intents_company_request_unique").on(table.companyId, table.requestKey),
  index("saas_payment_intents_company_status_created_idx").on(table.companyId, table.status, table.createdAt),
  index("saas_payment_intents_provider_intent_idx").on(table.provider, table.providerIntentId),
]);

/** Demande d’assistance interne créée par un utilisateur de l’entreprise. */
export const supportRequests = mysqlTable("supportRequests", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  requesterUserId: int("requesterUserId").notNull(),
  warehouseId: int("warehouseId"),
  subject: varchar("subject", { length: 180 }).notNull(),
  message: text("message").notNull(),
  status: mysqlEnum("status", ["open", "in_progress", "closed"]).notNull().default("open"),
  attachmentKey: varchar("attachmentKey", { length: 720 }),
  attachmentUrl: varchar("attachmentUrl", { length: 1024 }),
  attachmentName: varchar("attachmentName", { length: 180 }),
  attachmentMimeType: varchar("attachmentMimeType", { length: 80 }),
  handledByUserId: int("handledByUserId"),
  resolvedAt: timestamp("resolvedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  index("support_requests_company_status_created_idx").on(table.companyId, table.status, table.createdAt),
  index("support_requests_requester_created_idx").on(table.requesterUserId, table.createdAt),
  index("support_requests_company_warehouse_idx").on(table.companyId, table.warehouseId),
]);

/** Triage plateforme d’une demande, séparé du contenu et des pièces jointes clients. */
export const supportAssignments = mysqlTable("supportAssignments", {
  id: int("id").autoincrement().primaryKey(),
  supportRequestId: int("supportRequestId").notNull().unique(),
  priority: mysqlEnum("priority", ["low", "normal", "high", "critical"]).notNull().default("normal"),
  assignedPlatformUserId: int("assignedPlatformUserId"),
  dueAt: timestamp("dueAt"),
  firstRespondedAt: timestamp("firstRespondedAt"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("support_assignments_priority_due_idx").on(table.priority, table.dueAt)]);

/** Journal append-only de triage plateforme, sans copie de message ou de capture client. */
export const supportPlatformEvents = mysqlTable("supportPlatformEvents", {
  id: int("id").autoincrement().primaryKey(),
  supportRequestId: int("supportRequestId").notNull(),
  actorPlatformUserId: int("actorPlatformUserId").notNull(),
  action: mysqlEnum("action", ["assigned", "priority_changed", "status_changed", "due_date_changed"]).notNull(),
  metadataJson: varchar("metadataJson", { length: 600 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("support_platform_events_request_created_idx").on(table.supportRequestId, table.createdAt)]);

export const userSessions = mysqlTable("userSessions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: int("userId").notNull(),
  deviceLabel: varchar("deviceLabel", { length: 160 }).notNull(),
  userAgent: varchar("userAgent", { length: 512 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  lastSeenAt: timestamp("lastSeenAt").defaultNow().notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  revokedAt: timestamp("revokedAt"),
}, table => [index("user_sessions_user_idx").on(table.userId)]);

/** Jetons de récupération à usage unique ; seule l’empreinte SHA-256 est persistée. */
export const authTokens = mysqlTable("authTokens", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  type: mysqlEnum("type", ["password_reset", "email_verification"]).notNull(),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull().unique(),
  emailHash: varchar("emailHash", { length: 64 }),
  expiresAt: timestamp("expiresAt").notNull(),
  usedAt: timestamp("usedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("auth_tokens_user_type_idx").on(table.userId, table.type)]);

export const userDashboardPreferences = mysqlTable("userDashboardPreferences", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  preferencesJson: text("preferencesJson").notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/** Entrepôt de travail retenu par un administrateur dans une entreprise. */
export const userWarehousePreferences = mysqlTable("userWarehousePreferences", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId").notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("user_warehouse_preferences_user_company_unique").on(table.userId, table.companyId),
  index("user_warehouse_preferences_company_warehouse_idx").on(table.companyId, table.warehouseId),
]);

/** Dépôts auxquels un utilisateur opérationnel est autorisé à accéder, avec son rôle local. */
export const sellerWarehouseAssignments = mysqlTable("sellerWarehouseAssignments", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  sellerUserId: int("sellerUserId").notNull(),
  warehouseId: int("warehouseId").notNull(),
  warehouseRole: mysqlEnum("warehouseRole", ["manager", "cashier", "seller"]).notNull().default("seller"),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [
  uniqueIndex("seller_warehouse_assignments_unique").on(table.companyId, table.sellerUserId, table.warehouseId),
  index("seller_warehouse_assignments_company_warehouse_idx").on(table.companyId, table.warehouseId),
]);

export const sellerCredentials = mysqlTable("sellerCredentials", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  /** Entreprise du compte : l’identifiant est unique au sein de l’entreprise. */
  companyId: int("companyId"),
  username: varchar("username", { length: 80 }).notNull(),
  passwordHash: varchar("passwordHash", { length: 255 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("seller_credentials_company_username_unique").on(table.companyId, table.username)]);

export const adminFallbackPasswords = mysqlTable("adminFallbackPasswords", {
  id: int("id").autoincrement().primaryKey(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().unique(),
  passwordHash: varchar("passwordHash", { length: 255 }).notNull(),
  updatedByUserId: int("updatedByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const suppliers = mysqlTable("suppliers", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  otherReference: varchar("otherReference", { length: 80 }),
  contactName: varchar("contactName", { length: 160 }),
  address: text("address"),
  email: varchar("email", { length: 320 }),
  phone: varchar("phone", { length: 50 }),
  taxNumber: varchar("taxNumber", { length: 100 }),
  notes: text("notes"),
  /** Délai de paiement habituel (jours après la réception) : 0 = comptant. */
  paymentTermsDays: int("paymentTermsDays").notNull().default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  // Un nom de fournisseur est unique dans chaque entreprise (et non plus sur toute la plateforme).
}, table => [uniqueIndex("suppliers_company_name_unique").on(table.companyId, table.name)]);

export const purchaseOrders = mysqlTable("purchaseOrders", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  orderNumber: varchar("orderNumber", { length: 60 }).notNull().unique(),
  supplierId: int("supplierId").notNull(),
  warehouseId: int("warehouseId"),
  status: mysqlEnum("status", ["draft", "sent", "received", "cancelled"]).notNull().default("draft"),
  subtotalCents: int("subtotalCents").notNull().default(0),
  vatRateBasisPoints: int("vatRateBasisPoints").notNull().default(0),
  vatCents: int("vatCents").notNull().default(0),
  deliveryFeeCents: int("deliveryFeeCents").notNull().default(0),
  totalCents: int("totalCents").notNull().default(0),
  notes: text("notes"),
  expectedDeliveryDate: timestamp("expectedDeliveryDate"),
  cancellationReason: text("cancellationReason"),
  cancelledAt: timestamp("cancelledAt"),
  receivedAt: timestamp("receivedAt"),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const purchaseOrderItems = mysqlTable("purchaseOrderItems", {
  id: int("id").autoincrement().primaryKey(),
  purchaseOrderId: int("purchaseOrderId").notNull(),
  productId: int("productId").notNull(),
  productName: varchar("productName", { length: 200 }).notNull(),
  productReference: varchar("productReference", { length: 80 }).notNull(),
  unit: varchar("unit", { length: 30 }).notNull(),
  quantity: qty("quantity").notNull(),
  receivedQuantity: qty("receivedQuantity").notNull().default(0),
  purchasePriceCents: int("purchasePriceCents").notNull(),
  lineTotalCents: int("lineTotalCents").notNull(),
  /** Commande par conditionnement : quantités en unités de base, prix d'achat figé du conditionnement. */
  packagingName: varchar("packagingName", { length: 60 }),
  unitsPerPackage: int("unitsPerPackage"),
  packagePriceCents: int("packagePriceCents"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const products = mysqlTable("products", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  reference: varchar("reference", { length: 80 }).notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  description: text("description"),
  category: varchar("category", { length: 100 }).notNull(),
  unit: varchar("unit", { length: 30 }).notNull().default("unité"),
  /** Références tenant-scopées ; les libellés restent la source d'affichage historique. */
  categoryId: int("categoryId"),
  unitId: int("unitId"),
  purchasePriceCents: int("purchasePriceCents").notNull().default(0),
  retailPriceCents: int("retailPriceCents").notNull().default(0),
  wholesalePriceCents: int("wholesalePriceCents").notNull().default(0),
  quantity: qty("quantity").notNull().default(0),
  minimumQuantity: qty("minimumQuantity").notNull().default(0),
  /** Taux de TVA propre au produit (points de base) ; NULL reprend le taux entreprise. */
  vatRateBasisPoints: int("vatRateBasisPoints"),
  supplierId: int("supplierId"),
  imageUrl: varchar("imageUrl", { length: 512 }),
  imageThumbUrl: varchar("imageThumbUrl", { length: 512 }),
  /** Profil : standard (quantité), lot (lot + péremption obligatoires), serial (numéro par unité), service (sans stock). */
  productType: mysqlEnum("productType", ["standard", "lot", "service", "serial"]).notNull().default("standard"),
  /** Vente au poids ou à la mesure : quantités décimales autorisées (2,5 kg, 1,75 m). */
  decimalQuantities: boolean("decimalQuantities").notNull().default(false),
  /** Produit réglementé : profil qui fixe les autorisations exigées à l'achat et à la vente ; null = libre. */
  regulationProfileId: int("regulationProfileId"),
  /** Emballage consigné remis avec chaque unité vendue (casier, bouteille, bouteille de gaz…). */
  containerId: int("containerId"),
  /** Nombre d’emballages par unité vendue. */
  containerQuantity: int("containerQuantity").notNull().default(1),
  /** Vendu selon sa recette (plat, menu, panier garni) : pas de stock propre, les ingrédients sortent à la vente. */
  soldByRecipe: boolean("soldByRecipe").notNull().default(false),
  /** Garantie en mois, comptée à partir de la vente (profil numéro de série). */
  warrantyMonths: int("warrantyMonths"),
  /** Code-barres imprimé ou du fabricant (EAN-13, Code 128…), lu en caisse en plus de la référence. */
  barcode: varchar("barcode", { length: 80 }),
  /** Valeurs des caractéristiques de la catégorie, par identifiant de caractéristique. */
  attributes: json("attributes").$type<ProductAttributes>(),
  /** Variante d'un modèle (T-shirt col V) : modèle et valeurs de ses axes (Taille, Couleur…). */
  modelId: int("modelId"),
  variantValues: json("variantValues").$type<VariantValues>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("products_company_reference_unique").on(table.companyId, table.reference),
  uniqueIndex("products_company_barcode_unique").on(table.companyId, table.barcode),
  index("products_company_model_idx").on(table.companyId, table.modelId),
  index("products_company_category_ref_idx").on(table.companyId, table.categoryId),
  index("products_company_unit_ref_idx").on(table.companyId, table.unitId),
]);

/** Entrepôt physique ou point de stockage d'une entreprise. */
export const warehouses = mysqlTable("warehouses", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  code: varchar("code", { length: 40 }).notNull(),
  address: text("address"),
  active: boolean("active").notNull().default(true),
  isDefault: boolean("isDefault").notNull().default(false),
  /** Vente en gros autorisée : tarifs grossiste appliqués aux clients grossistes de cet entrepôt. */
  wholesaleEnabled: boolean("wholesaleEnabled").notNull().default(true),
  /** Produits proposés : tout le catalogue, ou seulement les produits choisis (= lignes de stock du dépôt, même à 0). */
  productScope: mysqlEnum("productScope", ["all", "selected"]).notNull().default("all"),
  /** Position du site (pointage : contrôle de distance facultatif). */
  latitude: geo("latitude"),
  longitude: geo("longitude"),
  createdByUserId: int("createdByUserId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("warehouses_company_code_unique").on(table.companyId, table.code),
  index("warehouses_company_active_idx").on(table.companyId, table.active),
]);

/** Stock porté par un produit dans un entrepôt précis. */
export const warehouseStocks = mysqlTable("warehouseStocks", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId").notNull(),
  productId: int("productId").notNull(),
  quantity: qty("quantity").notNull().default(0),
  averageCostCents: int("averageCostCents").notNull().default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("warehouse_stocks_warehouse_product_unique").on(table.warehouseId, table.productId),
  index("warehouse_stocks_company_warehouse_idx").on(table.companyId, table.warehouseId),
  index("warehouse_stocks_company_product_idx").on(table.companyId, table.productId),
]);

/** Lots de traçabilité adossés au stock canonique warehouseStocks (quantité disponible et coût d'entrée). */
export const stockLots = mysqlTable("stockLots", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId").notNull(),
  productId: int("productId").notNull(),
  lotNumber: varchar("lotNumber", { length: 80 }).notNull(),
  expiryDate: varchar("expiryDate", { length: 10 }),
  quantity: qty("quantity").notNull(),
  unitCostCents: int("unitCostCents").notNull().default(0),
  receivedAt: timestamp("receivedAt").defaultNow().notNull(),
}, table => [
  index("stock_lots_company_warehouse_product_idx").on(table.companyId, table.warehouseId, table.productId),
  index("stock_lots_company_expiry_idx").on(table.companyId, table.expiryDate),
]);

/**
 * Conditionnement d'un produit (carton de 24, pack de 6…). Le stock reste compté en unités de base :
 * un conditionnement n'est qu'un multiple, avec son propre code-barres et ses propres prix.
 */
export const productPackagings = mysqlTable("productPackagings", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  productId: int("productId").notNull(),
  name: varchar("name", { length: 60 }).notNull(),
  unitsPerPackage: int("unitsPerPackage").notNull(),
  barcode: varchar("barcode", { length: 80 }),
  /** Prix du conditionnement entier ; NULL = prix unitaire × nombre d'unités. */
  retailPriceCents: int("retailPriceCents"),
  wholesalePriceCents: int("wholesalePriceCents"),
  purchasePriceCents: int("purchasePriceCents"),
  /** Vendable en caisse et sur facture (sinon : achat et réception seulement). */
  sellable: boolean("sellable").notNull().default(true),
  sortOrder: int("sortOrder").notNull().default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  index("product_packagings_product_idx").on(table.companyId, table.productId),
  uniqueIndex("product_packagings_company_barcode_unique").on(table.companyId, table.barcode),
]);

/**
 * Une unité suivie par numéro de série (IMEI, numéro de châssis…) : où elle est, à qui elle a été vendue,
 * jusqu'à quand elle est garantie.
 */
export const productSerials = mysqlTable("productSerials", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  productId: int("productId").notNull(),
  serialNumber: varchar("serialNumber", { length: 100 }).notNull(),
  status: mysqlEnum("status", ["in_stock", "in_transit", "sold", "removed"]).notNull().default("in_stock"),
  /** Entrepôt où se trouve l'unité (en stock) ou d'où elle est partie (en transit). */
  warehouseId: int("warehouseId"),
  unitCostCents: int("unitCostCents").notNull().default(0),
  supplierId: int("supplierId"),
  receivedAt: timestamp("receivedAt").defaultNow().notNull(),
  saleId: int("saleId"),
  saleItemId: int("saleItemId"),
  customerId: int("customerId"),
  soldAt: timestamp("soldAt"),
  warrantyEndsAt: varchar("warrantyEndsAt", { length: 10 }),
  transferId: int("transferId"),
  note: varchar("note", { length: 255 }),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("product_serials_company_product_serial_idx").on(table.companyId, table.productId, table.serialNumber),
  index("product_serials_company_serial_idx").on(table.companyId, table.serialNumber),
  index("product_serials_stock_idx").on(table.companyId, table.productId, table.warehouseId, table.status),
  index("product_serials_sale_item_idx").on(table.saleItemId),
]);

/** Historique d'une unité : réception, vente, retour, transfert, retrait, correction. */
export const productSerialEvents = mysqlTable("productSerialEvents", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  serialId: int("serialId").notNull(),
  type: mysqlEnum("type", ["received", "sold", "returned", "transfer_out", "transfer_in", "removed", "corrected"]).notNull(),
  warehouseId: int("warehouseId"),
  saleId: int("saleId"),
  transferId: int("transferId"),
  detail: varchar("detail", { length: 255 }),
  userId: int("userId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("product_serial_events_serial_idx").on(table.serialId, table.createdAt)]);

/** Retraits de stock d'un lot (périmé, abîmé…) : quantité et valeur perdues, pour le suivi des pertes. */
export const stockLotWriteOffs = mysqlTable("stockLotWriteOffs", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId").notNull(),
  productId: int("productId").notNull(),
  lotNumber: varchar("lotNumber", { length: 80 }).notNull(),
  expiryDate: varchar("expiryDate", { length: 10 }),
  quantity: qty("quantity").notNull(),
  unitCostCents: int("unitCostCents").notNull().default(0),
  valueCents: int("valueCents").notNull().default(0),
  reason: mysqlEnum("reason", ["expired", "damaged", "other"]).notNull(),
  note: varchar("note", { length: 255 }),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("stock_lot_write_offs_company_created_idx").on(table.companyId, table.createdAt)]);

/**
 * Profil réglementaire : autorisation exigée de l'entreprise (vente, achat ou les deux) et documents acceptés de
 * l'acheteur (un seul suffit : carte professionnelle FDS ou agrément d'entreprise…).
 */
/** Type d'emballage consigné (casier Brakina 24, bouteille de gaz 12,5 kg…) et sa consigne unitaire. */
export const returnableContainers = mysqlTable("returnableContainers", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  depositCents: int("depositCents").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("returnable_containers_company_name_unique").on(table.companyId, table.name)]);

/** Journal des emballages consignés : voir shared/containers.ts pour le sens de chaque colonne. */
export const containerMovements = mysqlTable("containerMovements", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  containerId: int("containerId").notNull(),
  warehouseId: int("warehouseId"),
  partyType: mysqlEnum("partyType", ["customer", "counter", "supplier", "internal"]).notNull(),
  customerId: int("customerId"),
  supplierId: int("supplierId"),
  kind: mysqlEnum("kind", ["sale", "sale_return", "purchase", "customer_return", "supplier_return", "deposit", "loss", "adjustment", "opening"]).notNull(),
  balanceDelta: int("balanceDelta").notNull().default(0),
  emptyStockDelta: int("emptyStockDelta").notNull().default(0),
  depositCents: int("depositCents").notNull().default(0),
  retainedCents: int("retainedCents").notNull().default(0),
  method: mysqlEnum("method", ["cash", "mobile_money", "bank_transfer", "card"]),
  saleId: int("saleId"),
  purchaseOrderId: int("purchaseOrderId"),
  saleReturnId: int("saleReturnId"),
  operationId: varchar("operationId", { length: 80 }),
  note: varchar("note", { length: 300 }),
  createdByUserId: int("createdByUserId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [
  index("container_movements_company_container_idx").on(table.companyId, table.containerId),
  index("container_movements_company_customer_idx").on(table.companyId, table.customerId),
  index("container_movements_company_supplier_idx").on(table.companyId, table.supplierId),
  index("container_movements_company_sale_idx").on(table.companyId, table.saleId),
  index("container_movements_company_created_idx").on(table.companyId, table.createdAt),
]);

/** Recette (nomenclature) d'un produit fabriqué : ce qu'il faut pour produire `yieldQuantity` unités. */
export const recipes = mysqlTable("recipes", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  productId: int("productId").notNull(),
  /** Quantité de produit fini obtenue avec les quantités de la recette (une fournée de 50 pains). */
  yieldQuantity: qty("yieldQuantity").notNull(),
  /** Autres frais par fournée (énergie, main-d’œuvre, gaz…), ajoutés au coût de revient. */
  extraCostCents: int("extraCostCents").notNull().default(0),
  /** production : fabriqué à l'avance puis stocké ; sale : ingrédients déduits à chaque vente (restaurant, snack). */
  mode: mysqlEnum("mode", ["production", "sale"]).notNull().default("production"),
  note: varchar("note", { length: 300 }),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("recipes_company_product_unique").on(table.companyId, table.productId)]);

/** Ingrédient ou composant d'une recette, en unité de stock du composant. */
export const recipeItems = mysqlTable("recipeItems", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  recipeId: int("recipeId").notNull(),
  productId: int("productId").notNull(),
  quantity: qty("quantity").notNull(),
  position: int("position").notNull().default(0),
}, table => [index("recipe_items_company_recipe_idx").on(table.companyId, table.recipeId), index("recipe_items_company_product_idx").on(table.companyId, table.productId)]);

/** Production réalisée : composants sortis du stock, produit fini entré au coût de revient. */
export const productionRuns = mysqlTable("productionRuns", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  number: varchar("number", { length: 40 }).notNull(),
  recipeId: int("recipeId"),
  productId: int("productId").notNull(),
  productName: varchar("productName", { length: 200 }).notNull(),
  warehouseId: int("warehouseId").notNull(),
  /** Quantité prévue par la recette et quantité réellement obtenue (pertes, ratés). */
  plannedQuantity: qty("plannedQuantity").notNull(),
  producedQuantity: qty("producedQuantity").notNull(),
  componentsCostCents: int("componentsCostCents").notNull().default(0),
  extraCostCents: int("extraCostCents").notNull().default(0),
  unitCostCents: int("unitCostCents").notNull().default(0),
  lotNumber: varchar("lotNumber", { length: 80 }),
  expiryDate: varchar("expiryDate", { length: 10 }),
  note: varchar("note", { length: 300 }),
  status: mysqlEnum("status", ["done", "cancelled"]).notNull().default("done"),
  operationId: varchar("operationId", { length: 80 }).notNull(),
  createdByUserId: int("createdByUserId").notNull(),
  cancelledByUserId: int("cancelledByUserId"),
  cancelledAt: timestamp("cancelledAt"),
  cancelReason: varchar("cancelReason", { length: 300 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [
  uniqueIndex("production_runs_company_operation_unique").on(table.companyId, table.operationId),
  uniqueIndex("production_runs_company_number_unique").on(table.companyId, table.number),
  index("production_runs_company_product_idx").on(table.companyId, table.productId),
  index("production_runs_company_created_idx").on(table.companyId, table.createdAt),
]);

/** Composant réellement consommé par une production, avec son coût et ses lots. */
export const productionRunItems = mysqlTable("productionRunItems", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  runId: int("runId").notNull(),
  productId: int("productId").notNull(),
  productName: varchar("productName", { length: 200 }).notNull(),
  unit: varchar("unit", { length: 30 }).notNull(),
  quantity: qty("quantity").notNull(),
  unitCostCents: int("unitCostCents").notNull().default(0),
  totalCostCents: int("totalCostCents").notNull().default(0),
  /** Lots consommés (produits à péremption), pour les remettre en stock si la production est annulée. */
  lots: json("lots").$type<Array<{ lotNumber: string; expiryDate: string | null; quantity: number; unitCostCents: number }>>(),
}, table => [index("production_run_items_company_run_idx").on(table.companyId, table.runId)]);

/** Ingrédients sortis à la vente d'un produit vendu selon sa recette, pour les remettre en stock en cas de retour. */
export const saleRecipeConsumptions = mysqlTable("saleRecipeConsumptions", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  saleId: int("saleId").notNull(),
  saleItemId: int("saleItemId").notNull(),
  productId: int("productId").notNull(),
  quantity: qty("quantity").notNull(),
  returnedQuantity: qty("returnedQuantity").notNull().default(0),
  unitCostCents: int("unitCostCents").notNull().default(0),
  lots: json("lots").$type<Array<{ lotNumber: string; expiryDate: string | null; quantity: number; unitCostCents: number }>>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("sale_recipe_consumptions_company_sale_idx").on(table.companyId, table.saleId), index("sale_recipe_consumptions_sale_item_idx").on(table.saleItemId)]);

export const regulationProfiles = mysqlTable("regulationProfiles", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  companyAuthorizationType: varchar("companyAuthorizationType", { length: 80 }),
  companyAuthorizationScope: mysqlEnum("companyAuthorizationScope", ["none", "sale", "purchase", "both"]).notNull().default("both"),
  /** Durée habituelle de l'autorisation de l'entreprise (ex. 12 mois renouvelables). */
  companyAuthorizationMonths: int("companyAuthorizationMonths"),
  acceptedDocuments: json("acceptedDocuments").$type<Array<{ type: string; holder: "person" | "company"; fields: string[] }>>().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("regulation_profiles_company_idx").on(table.companyId)]);

/**
 * Autorisations d'achat (détenues par l'entreprise) ou de vente (détenues par un client : ordonnance, licence, agrément)
 * exigées pour les produits réglementés.
 */
export const authorizations = mysqlTable("authorizations", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  holder: mysqlEnum("holder", ["company", "customer"]).notNull(),
  customerId: int("customerId"),
  type: varchar("type", { length: 80 }).notNull(),
  number: varchar("number", { length: 120 }).notNull(),
  issuer: varchar("issuer", { length: 160 }),
  /** AAAA-MM-JJ ; null = sans date de fin. */
  validUntil: varchar("validUntil", { length: 10 }),
  /** AAAA-MM-JJ : date de délivrance (renouvellements). */
  issuedAt: varchar("issuedAt", { length: 10 }),
  /** Titulaire (nom de l'agent, raison sociale de l'entreprise agréée…). */
  holderName: varchar("holderName", { length: 160 }),
  /** Champs propres au document : matricule, corps, grade, unité, IFU, RCCM… */
  details: json("details").$type<Record<string, string>>(),
  /** Scan ou photo du document (stockage privé de l'entreprise). */
  scanUrl: varchar("scanUrl", { length: 1024 }),
  scanName: varchar("scanName", { length: 180 }),
  notes: varchar("notes", { length: 500 }),
  createdByUserId: int("createdByUserId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("authorizations_company_holder_idx").on(table.companyId, table.holder, table.customerId)]);

/** Seuil de réapprovisionnement spécifique à un produit dans un entrepôt. */
export const warehouseReorderThresholds = mysqlTable("warehouseReorderThresholds", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId").notNull(),
  productId: int("productId").notNull(),
  threshold: qty("threshold").notNull().default(0),
  updatedByUserId: int("updatedByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("warehouse_reorder_thresholds_unique").on(table.companyId, table.warehouseId, table.productId),
  index("warehouse_reorder_thresholds_company_warehouse_idx").on(table.companyId, table.warehouseId),
]);

/** Alerte de seuil indépendante pour chaque couple produit-entrepôt. */
export const warehouseStockAlerts = mysqlTable("warehouseStockAlerts", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId").notNull(),
  productId: int("productId").notNull(),
  threshold: qty("threshold").notNull(),
  observedQuantity: qty("observedQuantity").notNull(),
  coverageDays: decimal("coverageDays", { precision: 10, scale: 1 }),
  urgency: mysqlEnum("urgency", ["critical", "high", "medium"]).notNull().default("medium"),
  status: mysqlEnum("status", ["active", "resolved"]).notNull().default("active"),
  acknowledgedAt: timestamp("acknowledgedAt"),
  acknowledgedByUserId: int("acknowledgedByUserId"),
  triggeredAt: timestamp("triggeredAt").defaultNow().notNull(),
  resolvedAt: timestamp("resolvedAt"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("warehouse_stock_alerts_unique").on(table.companyId, table.warehouseId, table.productId),
  index("warehouse_stock_alerts_company_warehouse_status_idx").on(table.companyId, table.warehouseId, table.status),
]);

/** Les transferts internes sont expédiés puis reçus dans une transaction distincte. */
export const stockTransfers = mysqlTable("stockTransfers", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  transferNumber: varchar("transferNumber", { length: 60 }).notNull().unique(),
  sourceWarehouseId: int("sourceWarehouseId").notNull(),
  destinationWarehouseId: int("destinationWarehouseId").notNull(),
  status: mysqlEnum("status", ["draft", "in_transit", "received", "cancelled"]).notNull().default("draft"),
  notes: text("notes"),
  cancellationReason: text("cancellationReason"),
  createdByUserId: int("createdByUserId").notNull(),
  dispatchedByUserId: int("dispatchedByUserId"),
  receivedByUserId: int("receivedByUserId"),
  cancelledByUserId: int("cancelledByUserId"),
  dispatchedAt: timestamp("dispatchedAt"),
  receivedAt: timestamp("receivedAt"),
  cancelledAt: timestamp("cancelledAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  index("stock_transfers_company_status_idx").on(table.companyId, table.status),
  index("stock_transfers_company_created_idx").on(table.companyId, table.createdAt),
  index("stock_transfers_source_idx").on(table.sourceWarehouseId),
  index("stock_transfers_destination_idx").on(table.destinationWarehouseId),
]);

export const stockTransferItems = mysqlTable("stockTransferItems", {
  id: int("id").autoincrement().primaryKey(),
  stockTransferId: int("stockTransferId").notNull(),
  productId: int("productId").notNull(),
  productName: varchar("productName", { length: 200 }).notNull(),
  productReference: varchar("productReference", { length: 80 }).notNull(),
  unit: varchar("unit", { length: 30 }).notNull(),
  quantity: qty("quantity").notNull(),
  lotsJson: text("lotsJson"),
  /** Numéros de série expédiés (JSON : liste de numéros). */
  serialsJson: text("serialsJson"),
  unitCostCents: int("unitCostCents").notNull().default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [
  uniqueIndex("stock_transfer_items_transfer_product_unique").on(table.stockTransferId, table.productId),
  index("stock_transfer_items_transfer_idx").on(table.stockTransferId),
]);

export const productPriceTiers = mysqlTable("productPriceTiers", {
  id: int("id").autoincrement().primaryKey(),
  productId: int("productId").notNull(),
  customerType: mysqlEnum("customerType", ["retail", "wholesale"]).notNull().default("retail"),
  minQuantity: int("minQuantity").notNull(),
  unitPriceCents: int("unitPriceCents").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/** Modèle à variantes : nom commun et axes ; chaque variante est un produit (products.modelId). */
export const productModels = mysqlTable("productModels", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  /** Base des références proposées pour les variantes (TSH-V → TSH-V-NOIR-M). */
  baseReference: varchar("baseReference", { length: 60 }).notNull(),
  axes: json("axes").$type<VariantAxis[]>().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("product_models_company_idx").on(table.companyId)]);

export const productCategories = mysqlTable("productCategories", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  name: varchar("name", { length: 100 }).notNull(),
  /** Caractéristiques à renseigner pour les produits de la catégorie (marque, dosage, garantie…). */
  attributes: json("attributes").$type<CategoryAttribute[]>(),
  /** Alerte avant péremption propre à la catégorie (jours) ; NULL reprend le réglage de l'entreprise. */
  expiryAlertDays: int("expiryAlertDays"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("product_categories_company_name_unique").on(table.companyId, table.name)]);

export const productUnits = mysqlTable("productUnits", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  name: varchar("name", { length: 30 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("product_units_company_name_unique").on(table.companyId, table.name)]);

/** Groupes de fiches déclarés « pas des doublons » (ex. deux personnes qui partagent un numéro). */
export const partyDuplicateDismissals = mysqlTable("partyDuplicateDismissals", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  kind: mysqlEnum("kind", ["customer", "supplier"]).notNull(),
  /** Identifiants des fiches du groupe, triés (ex. « 12-48 ») : un nouveau membre fait réapparaître le groupe. */
  groupKey: varchar("groupKey", { length: 255 }).notNull(),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("party_duplicate_dismissals_unique").on(table.companyId, table.kind, table.groupKey)]);

export const customers = mysqlTable("customers", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  name: varchar("name", { length: 180 }).notNull(),
  otherReference: varchar("otherReference", { length: 80 }),
  type: mysqlEnum("type", ["ordinary", "wholesale"]).notNull().default("ordinary"),
  contactName: varchar("contactName", { length: 160 }),
  email: varchar("email", { length: 320 }),
  phone: varchar("phone", { length: 50 }),
  address: text("address"),
  taxNumber: varchar("taxNumber", { length: 100 }),
  notes: text("notes"),
  /** Plafond de crédit (encours maximal) ; NULL = pas de plafond. */
  creditLimitCents: int("creditLimitCents"),
  /** Délai de paiement en jours ; NULL = délai par défaut de l'entreprise. */
  paymentTermDays: int("paymentTermDays"),
  /** Crédit suspendu : le client ne peut plus acheter à crédit. */
  creditBlocked: boolean("creditBlocked").notNull().default(false),
  /** Relances de paiement : suspendues jusqu'à cette date (AAAA-MM-JJ), ou jamais pour ce client. */
  remindersPausedUntil: varchar("remindersPausedUntil", { length: 10 }),
  remindersDisabled: boolean("remindersDisabled").notNull().default(false),
  /** Solde de points de fidélité (le détail est dans loyaltyLedger). */
  loyaltyPoints: int("loyaltyPoints").notNull().default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/** Relances de paiement des clients : calendrier, modèles de messages et envoi automatique des e-mails. */
export const customerReminderSettings = mysqlTable("customerReminderSettings", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  enabled: boolean("enabled").notNull().default(false),
  /** Étapes : décalage en jours par rapport à l'échéance (−3 = 3 jours avant) et ton du message. */
  stepsJson: text("stepsJson"),
  /** Modèles par ton (JSON : friendly, firm, final) ; vide = texte par défaut. */
  templatesJson: text("templatesJson"),
  /** En dessous de ce reste dû, pas de relance. */
  minAmountCents: int("minAmountCents").notNull().default(0),
  emailAutomatic: boolean("emailAutomatic").notNull().default(false),
  /** Heure d'envoi automatique (UTC, 0–23). */
  sendHour: int("sendHour").notNull().default(8),
  scheduleCronTaskUid: varchar("scheduleCronTaskUid", { length: 120 }),
  scheduleNextAt: timestamp("scheduleNextAt"),
  lastRunAt: timestamp("lastRunAt"),
  lastRunSummary: varchar("lastRunSummary", { length: 300 }),
  updatedByUserId: int("updatedByUserId"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("customer_reminder_settings_company_unique").on(table.companyId), index("customer_reminder_settings_task_idx").on(table.scheduleCronTaskUid)]);

/** Relance faite à un client (une étape du calendrier, sur un canal). */
export const customerReminders = mysqlTable("customerReminders", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  customerId: int("customerId").notNull(),
  /** Échéance de référence (la plus ancienne due) et étape atteinte : une nouvelle dette repart du début. */
  anchorDue: varchar("anchorDue", { length: 10 }).notNull(),
  stepOffset: int("stepOffset").notNull(),
  channel: mysqlEnum("channel", ["whatsapp", "sms", "email", "call", "visit"]).notNull(),
  status: mysqlEnum("status", ["sent", "failed"]).notNull().default("sent"),
  amountCents: int("amountCents").notNull(),
  invoiceCount: int("invoiceCount").notNull().default(0),
  message: text("message"),
  note: varchar("note", { length: 500 }),
  errorMessage: varchar("errorMessage", { length: 300 }),
  /** NULL = envoi automatique. */
  createdByUserId: int("createdByUserId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("customer_reminders_company_customer_idx").on(table.companyId, table.customerId, table.anchorDue), index("customer_reminders_company_created_idx").on(table.companyId, table.createdAt)]);

/** Promesse de paiement d'un client : suspend les relances jusqu'à la date promise. */
export const customerPaymentPromises = mysqlTable("customerPaymentPromises", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  customerId: int("customerId").notNull(),
  promisedDate: varchar("promisedDate", { length: 10 }).notNull(),
  amountCents: int("amountCents").notNull(),
  /** Reste dû au moment de la promesse : la promesse est tenue si le reste dû baisse d'au moins le montant promis. */
  owedAtPromiseCents: int("owedAtPromiseCents").notNull(),
  note: varchar("note", { length: 500 }),
  status: mysqlEnum("status", ["open", "kept", "broken", "cancelled"]).notNull().default("open"),
  resolvedAt: timestamp("resolvedAt"),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("customer_payment_promises_company_customer_idx").on(table.companyId, table.customerId, table.status)]);

/** Prix négocié d'un produit pour un client (grossiste, revendeur) : remplace le tarif détail ou gros et ses paliers. */
export const customerPrices = mysqlTable("customerPrices", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  customerId: int("customerId").notNull(),
  productId: int("productId").notNull(),
  priceCents: int("priceCents").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("customer_prices_customer_product_unique").on(table.companyId, table.customerId, table.productId), index("customer_prices_company_product_idx").on(table.companyId, table.productId)]);

/** Règlement reçu d'un client sur son compte, réparti sur ses factures les plus anciennes. */
export const customerPayments = mysqlTable("customerPayments", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  customerId: int("customerId").notNull(),
  warehouseId: int("warehouseId"),
  amountCents: int("amountCents").notNull(),
  method: mysqlEnum("method", ["cash", "card", "mobile_money", "bank_transfer"]).notNull(),
  /** Répartition : [{ saleId, invoiceNumber, amountCents }]. */
  allocations: json("allocations").$type<Array<{ saleId: number; invoiceNumber: string; amountCents: number }>>().notNull(),
  operationId: varchar("operationId", { length: 80 }).notNull(),
  note: varchar("note", { length: 300 }),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("customer_payments_company_operation_unique").on(table.companyId, table.operationId), index("customer_payments_company_customer_idx").on(table.companyId, table.customerId)]);

/** Échéancier d'une vente à tempérament : programmé (échéances datées) ou libre (date limite facultative). */
export const installmentPlans = mysqlTable("installmentPlans", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  saleId: int("saleId").notNull(),
  customerId: int("customerId").notNull(),
  mode: varchar("mode", { length: 10 }).notNull(),
  frequency: varchar("frequency", { length: 10 }),
  /** Reste à payer au moment de l'échéancier, frais compris : sert à mesurer ce qui a été versé depuis. */
  financedCents: int("financedCents").notNull(),
  feeCents: int("feeCents").notNull().default(0),
  /** Échéancier libre : date limite facultative (AAAA-MM-JJ). */
  finalDueDate: varchar("finalDueDate", { length: 10 }),
  status: varchar("status", { length: 10 }).notNull().default("active"),
  note: varchar("note", { length: 300 }),
  /** Mise de côté : le produit reste en magasin jusqu'au solde, puis est remis au client. */
  holdUntilPaid: boolean("holdUntilPaid").notNull().default(false),
  collectedAt: timestamp("collectedAt"),
  collectedByUserId: int("collectedByUserId"),
  /** Abandon d'une mise de côté : remboursé (refund), remboursé avec retenue (retain) ou converti en avoir (voucher). */
  cancelOutcome: varchar("cancelOutcome", { length: 10 }),
  retainedCents: int("retainedCents").notNull().default(0),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("installment_plans_company_status_idx").on(table.companyId, table.status), index("installment_plans_sale_idx").on(table.saleId)]);

export const installmentDueItems = mysqlTable("installmentDueItems", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  planId: int("planId").notNull(),
  dueDate: varchar("dueDate", { length: 10 }).notNull(),
  amountCents: int("amountCents").notNull(),
}, table => [index("installment_due_items_plan_idx").on(table.planId)]);

/** Commande client : ce que le client a demandé, au prix convenu, livrée en une ou plusieurs fois (chaque livraison = une facture). */
export const customerOrders = mysqlTable("customerOrders", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  orderNumber: varchar("orderNumber", { length: 40 }).notNull(),
  customerId: int("customerId").notNull(),
  warehouseId: int("warehouseId").notNull(),
  /** open = en cours ; closed = soldée (reliquat abandonné) ; cancelled = annulée avant toute livraison. */
  status: mysqlEnum("status", ["open", "closed", "cancelled"]).notNull().default("open"),
  /** Date de livraison souhaitée (AAAA-MM-JJ). */
  expectedDate: varchar("expectedDate", { length: 10 }),
  deliveryAddress: text("deliveryAddress"),
  note: text("note"),
  totalCents: int("totalCents").notNull().default(0),
  operationId: varchar("operationId", { length: 80 }).notNull(),
  createdByUserId: int("createdByUserId").notNull(),
  closedReason: varchar("closedReason", { length: 300 }),
  closedAt: timestamp("closedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("customer_orders_company_operation_unique").on(table.companyId, table.operationId), uniqueIndex("customer_orders_company_number_unique").on(table.companyId, table.orderNumber), index("customer_orders_company_status_idx").on(table.companyId, table.status), index("customer_orders_company_customer_idx").on(table.companyId, table.customerId)]);

export const customerOrderItems = mysqlTable("customerOrderItems", {
  id: int("id").autoincrement().primaryKey(),
  orderId: int("orderId").notNull(),
  productId: int("productId").notNull(),
  productName: varchar("productName", { length: 200 }).notNull(),
  unit: varchar("unit", { length: 40 }),
  quantity: qty("quantity").notNull(),
  unitPriceCents: int("unitPriceCents").notNull(),
  position: int("position").notNull().default(0),
}, table => [index("customer_order_items_order_idx").on(table.orderId)]);

/** Tournée de livraison : des factures à livrer, un livreur, un véhicule ; argent rapproché au retour. */
export const deliveryRuns = mysqlTable("deliveryRuns", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  runNumber: varchar("runNumber", { length: 40 }).notNull(),
  warehouseId: int("warehouseId").notNull(),
  runDate: varchar("runDate", { length: 10 }).notNull(),
  /** Livreur : membre de l'équipe (son compte de connexion voit la tournée). */
  driverAgentId: int("driverAgentId"),
  driverName: varchar("driverName", { length: 160 }).notNull(),
  vehicle: varchar("vehicle", { length: 80 }),
  note: text("note"),
  status: mysqlEnum("status", ["planned", "in_progress", "returned", "cancelled"]).notNull().default("planned"),
  departedAt: timestamp("departedAt"),
  returnedAt: timestamp("returnedAt"),
  /** Espèces encaissées pendant la tournée, remises au retour, écart (remis − attendu). */
  expectedCashCents: int("expectedCashCents"),
  handedCashCents: int("handedCashCents"),
  cashDifferenceCents: int("cashDifferenceCents"),
  returnNote: varchar("returnNote", { length: 500 }),
  returnedByUserId: int("returnedByUserId"),
  operationId: varchar("operationId", { length: 80 }).notNull(),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("delivery_runs_company_operation_unique").on(table.companyId, table.operationId), uniqueIndex("delivery_runs_company_number_unique").on(table.companyId, table.runNumber), index("delivery_runs_company_date_idx").on(table.companyId, table.runDate)]);

export const deliveryRunStops = mysqlTable("deliveryRunStops", {
  id: int("id").autoincrement().primaryKey(),
  runId: int("runId").notNull(),
  saleId: int("saleId").notNull(),
  position: int("position").notNull().default(0),
  status: mysqlEnum("status", ["pending", "delivered", "failed"]).notNull().default("pending"),
  failureReason: varchar("failureReason", { length: 300 }),
  receiverName: varchar("receiverName", { length: 160 }),
  note: varchar("note", { length: 300 }),
  completedAt: timestamp("completedAt"),
  completedByUserId: int("completedByUserId"),
}, table => [uniqueIndex("delivery_run_stops_run_sale_unique").on(table.runId, table.saleId), index("delivery_run_stops_sale_idx").on(table.saleId)]);

export const agents = mysqlTable("agents", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  type: mysqlEnum("type", ["sales_agent", "cashier", "staff"]).notNull(),
  /** Fonction libre pour les autres membres de l’équipe (Magasinier, Livreur, Gardien…). */
  jobTitle: varchar("jobTitle", { length: 80 }),
  warehouseScope: mysqlEnum("warehouseScope", ["all", "selected", "attribution_only"]).notNull().default("all"),
  /** Compte de connexion de l’agent (espace agent) : l’historique de ventes et de commissions reste sur la fiche. */
  userId: int("userId").unique(),
  email: varchar("email", { length: 320 }),
  phone: varchar("phone", { length: 50 }),
  active: boolean("active").notNull().default(true),
  /** Photo de profil du membre (recopiée sur son compte de connexion s’il en a un). */
  avatarUrl: varchar("avatarUrl", { length: 1024 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/**
 * Contrat d'un membre de l'équipe (fiche agent ou vendeur) : type, début, fin éventuelle, essai, préavis, indemnité de fin
 * et durée de l'indemnité journalière. Un renouvellement crée un nouveau contrat lié à l'ancien.
 */
export const staffContracts = mysqlTable("staffContracts", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  beneficiaryType: mysqlEnum("beneficiaryType", ["user", "agent"]).notNull(),
  beneficiaryId: int("beneficiaryId").notNull(),
  contractType: varchar("contractType", { length: 12 }).notNull(),
  startDate: varchar("startDate", { length: 10 }).notNull(),
  endDate: varchar("endDate", { length: 10 }),
  trialEndDate: varchar("trialEndDate", { length: 10 }),
  noticeDays: int("noticeDays").notNull().default(0),
  indemnityMode: varchar("indemnityMode", { length: 24 }).notNull().default("none"),
  indemnityValue: int("indemnityValue").notNull().default(0),
  allowanceLimit: varchar("allowanceLimit", { length: 10 }).notNull().default("none"),
  allowanceDays: int("allowanceDays"),
  /** active, renewed (remplacé par un renouvellement) ou ended. */
  status: varchar("status", { length: 10 }).notNull().default("active"),
  endKind: varchar("endKind", { length: 12 }),
  noticeGivenOn: varchar("noticeGivenOn", { length: 10 }),
  endedOn: varchar("endedOn", { length: 10 }),
  endReason: varchar("endReason", { length: 300 }),
  indemnityDueCents: int("indemnityDueCents").notNull().default(0),
  indemnityScheduleId: int("indemnityScheduleId"),
  renewedFromId: int("renewedFromId"),
  note: varchar("note", { length: 500 }),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  index("staff_contracts_member_idx").on(table.companyId, table.beneficiaryType, table.beneficiaryId),
  index("staff_contracts_company_status_idx").on(table.companyId, table.status),
]);

/** Dépôts retenus lorsqu’un agent commercial est limité à une sélection. */
export const salesAgentWarehouseAssignments = mysqlTable("salesAgentWarehouseAssignments", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  agentId: int("agentId").notNull(),
  warehouseId: int("warehouseId").notNull(),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [
  uniqueIndex("sales_agent_warehouse_assignments_unique").on(table.companyId, table.agentId, table.warehouseId),
  index("sales_agent_warehouse_assignments_company_warehouse_idx").on(table.companyId, table.warehouseId),
]);

export const remunerationProfiles = mysqlTable("remunerationProfiles", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  beneficiaryType: mysqlEnum("beneficiaryType", ["user", "agent"]).notNull(),
  beneficiaryId: int("beneficiaryId").notNull(),
  remunerationMode: mysqlEnum("remunerationMode", ["fixed", "commission", "fixed_plus_commission"]).notNull().default("commission"),
  fixedMonthlyCents: int("fixedMonthlyCents").notNull().default(0),
  commissionBasis: mysqlEnum("commissionBasis", ["revenue", "net_profit"]).notNull().default("revenue"),
  rateBasisPoints: int("rateBasisPoints").notNull().default(0),
  /** Indemnité journalière (repas, transport…) : montant par jour travaillé, jours (même codage que les échéances journalières), versement. */
  dailyAllowanceCents: int("dailyAllowanceCents").notNull().default(0),
  allowanceWeekdays: int("allowanceWeekdays").notNull().default(6),
  allowancePayout: mysqlEnum("allowancePayout", ["daily", "monthly"]).notNull().default("daily"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const saleSettings = mysqlTable("saleSettings", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  defaultSalesAgentId: int("defaultSalesAgentId"),
  defaultCashierId: int("defaultCashierId"),
  requireSalesAgent: boolean("requireSalesAgent").notNull().default(false),
  requireCashier: boolean("requireCashier").notNull().default(false),
  currency: mysqlEnum("currency", ["XOF", "XAF", "GNF", "CDF", "KMF", "MRU", "MAD", "TND", "DZD", "NGN", "GHS", "EUR", "CHF", "CAD", "USD"]).notNull().default("XOF"),
  timezone: varchar("timezone", { length: 64 }).notNull().default("Africa/Abidjan"),
  primaryColor: varchar("primaryColor", { length: 7 }).notNull().default("#0B6E76"),
  /** Couleur des grands blocs d'indicateurs (voir shared/heroStyles.ts). */
  heroStyle: varchar("heroStyle", { length: 12 }).notNull().default("brand"),
  companyName: varchar("companyName", { length: 200 }).notNull().default("KasoCaisse"),
  companyLogoUrl: text("companyLogoUrl"),
  companySignatureUrl: text("companySignatureUrl"),
  companySignatureLabel: varchar("companySignatureLabel", { length: 120 }).notNull().default("Signature & cachet"),
  companyAgreementLabel: varchar("companyAgreementLabel", { length: 120 }).notNull().default("Bon pour accord"),
  companySignatureAlignment: mysqlEnum("companySignatureAlignment", ["left", "center", "right"]).notNull().default("right"),
  companyAddress: text("companyAddress"),
  companyPhone: varchar("companyPhone", { length: 50 }),
  companyEmail: varchar("companyEmail", { length: 320 }),
  companyFooter: text("companyFooter"),
  /** Pays de l'entreprise (ISO 3166, « ZZ » = autre) : noms des identifiants et mentions obligatoires. */
  companyCountry: varchar("companyCountry", { length: 2 }).notNull().default("BF"),
  /** Mentions légales imprimées sur factures, devis, tickets et bons de commande (registre du commerce, identifiant fiscal…). */
  companyRccm: varchar("companyRccm", { length: 80 }),
  companyIfu: varchar("companyIfu", { length: 40 }),
  companyTaxRegime: varchar("companyTaxRegime", { length: 80 }),
  companyTaxOffice: varchar("companyTaxOffice", { length: 120 }),
  ticketHeader: varchar("ticketHeader", { length: 160 }).notNull().default("Merci de votre achat"),
  ticketFooter: varchar("ticketFooter", { length: 240 }).notNull().default("À bientôt"),
  ticketWidthMm: mysqlEnum("ticketWidthMm", ["58", "80"]).notNull().default("80"),
  /** Reçu après encaissement : demander (par défaut), imprimer automatiquement ou ne jamais imprimer. */
  receiptPrintMode: mysqlEnum("receiptPrintMode", ["ask", "auto", "never"]).notNull().default("ask"),
  printerName: varchar("printerName", { length: 120 }).notNull().default("Imprimante système"),
  printerType: mysqlEnum("printerType", ["browser", "thermal"]).notNull().default("browser"),
  invoiceTemplate: mysqlEnum("invoiceTemplate", ["classic", "modern", "minimal"]).notNull().default("classic"),
  invoiceShowLogo: boolean("invoiceShowLogo").notNull().default(true),
  invoiceShowSignature: boolean("invoiceShowSignature").notNull().default(true),
  invoiceShowPaymentDetails: boolean("invoiceShowPaymentDetails").notNull().default(true),
  invoiceShowDelivery: boolean("invoiceShowDelivery").notNull().default(true),
  paymentCashEnabled: boolean("paymentCashEnabled").notNull().default(true),
  paymentCardEnabled: boolean("paymentCardEnabled").notNull().default(true),
  paymentMobileMoneyEnabled: boolean("paymentMobileMoneyEnabled").notNull().default(true),
  paymentBankTransferEnabled: boolean("paymentBankTransferEnabled").notNull().default(true),
  paymentCreditEnabled: boolean("paymentCreditEnabled").notNull().default(true),
  /** Prix de gros visible aux vendeurs et caissiers (toujours visible pour l’administration, les gérants et les agents commerciaux). */
  showWholesaleToSellers: boolean("showWholesaleToSellers").notNull().default(true),
  sellerCanOverridePrice: boolean("sellerCanOverridePrice").notNull().default(false),
  sellerCanSellBelowPrice: boolean("sellerCanSellBelowPrice").notNull().default(false),
  sellerMaxDiscountPercent: int("sellerMaxDiscountPercent").notNull().default(0),
  sellerCanToggleVat: boolean("sellerCanToggleVat").notNull().default(false),
  sellerCanLineDiscount: boolean("sellerCanLineDiscount").notNull().default(false),
  sellerMaxLineDiscountPercent: int("sellerMaxLineDiscountPercent").notNull().default(0),
  sellerCanInvoiceDiscount: boolean("sellerCanInvoiceDiscount").notNull().default(false),
  sellerMaxInvoiceDiscountPercent: int("sellerMaxInvoiceDiscountPercent").notNull().default(0),
  sellerCanCartDiscount: boolean("sellerCanCartDiscount").notNull().default(false),
  sellerMaxCartDiscountPercent: int("sellerMaxCartDiscountPercent").notNull().default(0),
  sellerCanEditInvoiceItemPrice: boolean("sellerCanEditInvoiceItemPrice").notNull().default(false),
  sellerMaxInvoiceItemPriceChangePercent: int("sellerMaxInvoiceItemPriceChangePercent").notNull().default(0),
  sellerCanEditCartItemPrice: boolean("sellerCanEditCartItemPrice").notNull().default(false),
  sellerMaxCartItemPriceChangePercent: int("sellerMaxCartItemPriceChangePercent").notNull().default(0),
  sellerCanCancelInvoice: boolean("sellerCanCancelInvoice").notNull().default(false),
  sellerCanRefund: boolean("sellerCanRefund").notNull().default(false),
  sellerCanCorrectStock: boolean("sellerCanCorrectStock").notNull().default(false),
  sellerCanEditPurchasePrice: boolean("sellerCanEditPurchasePrice").notNull().default(false),
  /** Profils de produit activés (« lot,service ») ; le profil simple est toujours disponible. */
  enabledProductTypes: varchar("enabledProductTypes", { length: 120 }).notNull().default(""),
  /** Alerte « à écouler » : nombre de jours avant la date de péremption d'un lot. */
  expiryAlertDays: int("expiryAlertDays").notNull().default(30),
  /** Produits à variantes (tailles, couleurs…) proposés dans le catalogue. */
  variantsEnabled: boolean("variantsEnabled").notNull().default(false),
  /** Produits réglementés (matériel militaire, médicaments sur ordonnance…) : masqué tant que l'entreprise ne l'active pas. */
  regulatedProductsEnabled: boolean("regulatedProductsEnabled").notNull().default(false),
  /** Emballages consignés : masqués tant que l’entreprise ne les active pas. */
  returnableContainersEnabled: boolean("returnableContainersEnabled").notNull().default(false),
  /** Recettes et production (boulangerie, savonnerie, jus…) : masquées tant que l’entreprise ne les active pas. */
  productionEnabled: boolean("productionEnabled").notNull().default(false),
  /** Comptes clients : plafond de crédit, délais de paiement, créances et tarifs négociés (grossistes). */
  customerCreditEnabled: boolean("customerCreditEnabled").notNull().default(false),
  /** Commandes clients et bons de livraison (désactivé par défaut). */
  customerOrdersEnabled: boolean("customerOrdersEnabled").notNull().default(false),
  /** Tournées de livraison (désactivé par défaut). */
  deliveryRunsEnabled: boolean("deliveryRunsEnabled").notNull().default(false),
  /** Promotions (remises datées appliquées d'office) et fidélité (points) : désactivées par défaut. */
  promotionsEnabled: boolean("promotionsEnabled").notNull().default(false),
  /** Portail client : lien personnel où le client consulte ses factures et passe commande (désactivé par défaut). */
  customerPortalEnabled: boolean("customerPortalEnabled").notNull().default(false),
  loyaltyEnabled: boolean("loyaltyEnabled").notNull().default(false),
  /** Montant TTC payé pour gagner 1 point (centimes). */
  loyaltyEarnPerCents: int("loyaltyEarnPerCents").notNull().default(100000),
  /** Valeur d'un point utilisé en remise (centimes). */
  loyaltyPointValueCents: int("loyaltyPointValueCents").notNull().default(1000),
  loyaltyMinRedeemPoints: int("loyaltyMinRedeemPoints").notNull().default(100),
  /** Avoirs de monnaie : la monnaie qui ne peut pas être rendue devient un bon utilisable à la prochaine visite. */
  changeVouchersEnabled: boolean("changeVouchersEnabled").notNull().default(false),
  /** anonymous : au porteur ; optional : au nom du client s'il est connu ; required : client obligatoire. */
  changeVoucherCustomerMode: mysqlEnum("changeVoucherCustomerMode", ["anonymous", "optional", "required"]).notNull().default("optional"),
  /** Durée de validité en jours (vide : sans expiration). */
  changeVoucherExpiryDays: int("changeVoucherExpiryDays"),
  /** Un retour de marchandise peut être remboursé en avoir plutôt qu'en argent. */
  changeVoucherOnReturns: boolean("changeVoucherOnReturns").notNull().default(true),
  /** Pointage des agents (module facultatif) et ses façons de pointer, chacune activable. */
  attendanceEnabled: boolean("attendanceEnabled").notNull().default(false),
  attendanceSupervisorEnabled: boolean("attendanceSupervisorEnabled").notNull().default(true),
  attendanceManagersCanClock: boolean("attendanceManagersCanClock").notNull().default(true),
  attendanceKioskEnabled: boolean("attendanceKioskEnabled").notNull().default(false),
  attendanceSelfEnabled: boolean("attendanceSelfEnabled").notNull().default(false),
  attendancePhotoMode: mysqlEnum("attendancePhotoMode", ["off", "optional", "required"]).notNull().default("off"),
  attendanceGpsMode: mysqlEnum("attendanceGpsMode", ["off", "record", "required"]).notNull().default("off"),
  /** Distance maximale au site (mètres) pour pointer depuis son téléphone ; vide = pas de contrôle. */
  attendanceGpsRadiusMeters: int("attendanceGpsRadiusMeters"),
  attendanceLateToleranceMinutes: int("attendanceLateToleranceMinutes").notNull().default(10),
  /** Au-delà de ce délai sans départ, la journée est marquée « départ oublié ». */
  attendanceAutoCloseHours: int("attendanceAutoCloseHours").notNull().default(14),
  /** Alerte aux responsables si un agent n'a pas pointé X minutes après le début de son horaire ; vide = pas d'alerte. */
  attendanceMissingAlertMinutes: int("attendanceMissingAlertMinutes").default(30),
  /** Heure du récapitulatif de présence du soir (HH:MM, fuseau de l'entreprise) ; vide = pas de récapitulatif. */
  attendanceRecapTime: varchar("attendanceRecapTime", { length: 5 }).default("19:00"),
  /** Quantités conseillées à commander : "threshold" (juste au-dessus du seuil) ou "sales" (couvrir restockCoverDays jours de ventes). */
  restockMode: varchar("restockMode", { length: 12 }).notNull().default("threshold"),
  restockCoverDays: int("restockCoverDays").notNull().default(30),
  /** Retenue sur salaire fixe pour les jours d'absence (paie). */
  attendancePayrollDeduction: boolean("attendancePayrollDeduction").notNull().default(false),
  /** Délai de paiement par défaut (jours) d'une vente à crédit. */
  defaultPaymentTermDays: int("defaultPaymentTermDays").notNull().default(30),
  /** Refuser un nouveau crédit tant que le client a une facture échue impayée. */
  blockCreditWhenOverdue: boolean("blockCreditWhenOverdue").notNull().default(false),
  /** Vente à tempérament (paiement en plusieurs fois) et frais éventuels : aucun, pourcentage (points de base) ou montant fixe. */
  installmentsEnabled: boolean("installmentsEnabled").notNull().default(false),
  installmentFeeMode: varchar("installmentFeeMode", { length: 8 }).notNull().default("none"),
  installmentFeeValue: int("installmentFeeValue").notNull().default(0),
  /** Mise de côté (le client paie à son rythme, retire le produit au solde) : alerte sans versement, règles d'abandon permises et taux de retenue. */
  layawayEnabled: boolean("layawayEnabled").notNull().default(false),
  layawayInactivityDays: int("layawayInactivityDays").notNull().default(30),
  layawayCancelModes: varchar("layawayCancelModes", { length: 40 }).notNull().default("refund,retain,voucher"),
  layawayRetentionBasisPoints: int("layawayRetentionBasisPoints").notNull().default(1000),
  /** Contrats de l'équipe : alerte avant la fin, préavis et indemnité de fin proposés par défaut. */
  staffContractsEnabled: boolean("staffContractsEnabled").notNull().default(false),
  staffContractAlertDays: int("staffContractAlertDays").notNull().default(30),
  staffContractNoticeDays: int("staffContractNoticeDays").notNull().default(15),
  staffContractIndemnityMode: varchar("staffContractIndemnityMode", { length: 24 }).notNull().default("none"),
  staffContractIndemnityValue: int("staffContractIndemnityValue").notNull().default(0),
  vatEnabled: boolean("vatEnabled").notNull().default(false),
  vatRateBasisPoints: int("vatRateBasisPoints").notNull().default(0),
  defaultDeliveryFeeCents: int("defaultDeliveryFeeCents").notNull().default(0),
  customerSuggestionsEnabled: boolean("customerSuggestionsEnabled").notNull().default(true),
  customerSuggestionsLimit: int("customerSuggestionsLimit").notNull().default(4),
  updatedByUserId: int("updatedByUserId"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const vatRatePresets = mysqlTable("vatRatePresets", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  label: varchar("label", { length: 80 }).notNull(),
  rateBasisPoints: int("rateBasisPoints").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("vat_rate_presets_company_rate_idx").on(table.companyId, table.rateBasisPoints)]);

export const sales = mysqlTable("sales", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  invoiceNumber: varchar("invoiceNumber", { length: 60 }).notNull().unique(),
  creditNoteNumber: varchar("creditNoteNumber", { length: 60 }),
  /** Autorisations présentées pour les produits réglementés (JSON : type, number, issuer, validUntil, holderName). */
  authorizationsJson: text("authorizationsJson"),
  refundedAt: timestamp("refundedAt"),
  returnedCents: int("returnedCents").notNull().default(0),
  returnedCostCents: int("returnedCostCents").notNull().default(0),
  offlineOperationId: varchar("offlineOperationId", { length: 80 }).unique(),
  channel: mysqlEnum("channel", ["pos", "invoice", "quote"]).notNull().default("invoice"),
  customerId: int("customerId"),
  warehouseId: int("warehouseId"),
  sellerUserId: int("sellerUserId").notNull(),
  salesAgentId: int("salesAgentId"),
  cashierId: int("cashierId"),
  status: mysqlEnum("status", ["draft", "partial", "paid", "void"]).notNull().default("draft"),
  paymentMethod: mysqlEnum("paymentMethod", ["cash", "card", "mobile_money", "bank_transfer", "credit", "voucher"]).notNull().default("cash"),
  amountPaidCents: int("amountPaidCents").notNull().default(0),
  subtotalCents: int("subtotalCents").notNull(),
  vatRateBasisPoints: int("vatRateBasisPoints").notNull().default(0),
  vatCents: int("vatCents").notNull().default(0),
  deliveryFeeCents: int("deliveryFeeCents").notNull().default(0),
  /** Frais de paiement échelonné ajoutés à la vente (compris dans totalCents, hors base remboursable). */
  installmentFeeCents: int("installmentFeeCents").notNull().default(0),
  invoiceDiscountType: mysqlEnum("invoiceDiscountType", ["none", "percent", "fixed"]).notNull().default("none"),
  invoiceDiscountValue: int("invoiceDiscountValue").notNull().default(0),
  invoiceDiscountCents: int("invoiceDiscountCents").notNull().default(0),
  totalCents: int("totalCents").notNull(),
  totalCostCents: int("totalCostCents").notNull(),
  netProfitCents: int("netProfitCents").notNull(),
  note: text("note"),
  deliveryAddress: text("deliveryAddress"),
  /** Points de fidélité utilisés en remise (déduits du solde au premier encaissement) et leur valeur, comprise dans invoiceDiscountCents. */
  loyaltyPointsRedeemed: int("loyaltyPointsRedeemed").notNull().default(0),
  loyaltyDiscountCents: int("loyaltyDiscountCents").notNull().default(0),
  /** Échéance (AAAA-MM-JJ) d'une vente laissée à crédit, d'après le délai de paiement du client. */
  dueDate: varchar("dueDate", { length: 10 }),
  /** Facture d'une livraison de commande client, et numéro du bon de livraison. */
  customerOrderId: int("customerOrderId"),
  deliveryNoteNumber: varchar("deliveryNoteNumber", { length: 40 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  voidedAt: timestamp("voidedAt"),
  /** Motif d’annulation (ex. ticket annulé en caisse : « client parti »). */
  voidReason: varchar("voidReason", { length: 300 }),
  /**
   * Ticket de caisse non soldé : « parked » = panier mis de côté par le vendeur (invisible en caisse),
   * « queued » = envoyé en caisse (file du caissier).
   */
  posStage: mysqlEnum("posStage", ["parked", "queued"]),
  /** Numéro court du jour à présenter en caisse (par entrepôt et par jour). */
  queueNumber: int("queueNumber"),
  queueDay: varchar("queueDay", { length: 10 }),
  queuedAt: timestamp("queuedAt"),
  /** Repère du client donné par le vendeur (« Awa », « Monsieur en bleu »). */
  holdLabel: varchar("holdLabel", { length: 80 }),
  /** Motif quand le caissier renvoie le ticket au vendeur. */
  returnedReason: varchar("returnedReason", { length: 300 }),
  /** Verrou pendant l’encaissement : personne d’autre ne peut modifier ou encaisser le ticket. */
  checkoutLockedBy: int("checkoutLockedBy"),
  checkoutLockedAt: timestamp("checkoutLockedAt"),
  /** Ticket envoyé en caisse : heure de l’encaissement (temps d’attente = collectedAt − queuedAt). */
  collectedAt: timestamp("collectedAt"),
  /** Articles remis au client après paiement, et par qui. */
  handedOverAt: timestamp("handedOverAt"),
  handedOverBy: int("handedOverBy"),
}, table => [index("sales_company_created_idx").on(table.companyId, table.createdAt), index("sales_company_status_idx").on(table.companyId, table.status), index("sales_offline_user_idx").on(table.offlineOperationId, table.sellerUserId), index("sales_customer_order_idx").on(table.customerOrderId)]);

export const expenses = mysqlTable("expenses", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId"),
  category: mysqlEnum("category", ["rent", "energy", "connection", "salary", "marketing", "supplies", "taxes", "other", "food"]).notNull(),
  description: varchar("description", { length: 300 }).notNull(),
  amountCents: int("amountCents").notNull(),
  spentAt: timestamp("spentAt").notNull().defaultNow(),
  receiptUrl: text("receiptUrl"),
  receiptName: varchar("receiptName", { length: 180 }),
  receiptMimeType: varchar("receiptMimeType", { length: 80 }),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("expenses_company_warehouse_spent_idx").on(table.companyId, table.warehouseId, table.spentAt)]);

export const expenseBudgets = mysqlTable("expenseBudgets", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId"),
  yearMonth: varchar("yearMonth", { length: 7 }).notNull(),
  amountCents: int("amountCents").notNull(),
  warningPercent: int("warningPercent").notNull().default(80),
  updatedByUserId: int("updatedByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("expense_budgets_company_warehouse_month_unique").on(table.companyId, table.warehouseId, table.yearMonth)]);

/** Modèle récurrent ou ponctuel d’une échéance de dépense ou de salaire, isolé par entreprise. */
export const paymentDueSchedules = mysqlTable("paymentDueSchedules", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId"),
  scheduleType: mysqlEnum("scheduleType", ["expense", "salary", "food_allowance"]).notNull(),
  title: varchar("title", { length: 180 }).notNull(),
  expenseCategory: mysqlEnum("expenseCategory", ["rent", "energy", "connection", "salary", "marketing", "supplies", "taxes", "other", "food"]),
  beneficiaryType: mysqlEnum("beneficiaryType", ["user", "agent"]),
  beneficiaryId: int("beneficiaryId"),
  beneficiaryGroupId: int("beneficiaryGroupId"),
  templateId: int("templateId"),
  amountCents: int("amountCents").notNull(),
  recurrence: mysqlEnum("recurrence", ["once", "monthly", "daily", "weekly"]).notNull().default("once"),
  dueDay: int("dueDay"),
  startsAt: timestamp("startsAt").notNull(),
  endsAt: timestamp("endsAt"),
  reminderDaysJson: varchar("reminderDaysJson", { length: 80 }).notNull().default("[7,3,1]"),
  responsibleUserId: int("responsibleUserId"),
  status: mysqlEnum("status", ["active", "paused", "archived"]).notNull().default("active"),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("payment_due_schedules_company_status_idx").on(table.companyId, table.status), index("payment_due_schedules_company_warehouse_idx").on(table.companyId, table.warehouseId)]);

/** Modèle réutilisable pour créer une échéance de dépense ou de salaire sans dupliquer ses règles. */
export const paymentDueTemplates = mysqlTable("paymentDueTemplates", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId"),
  name: varchar("name", { length: 120 }).notNull(),
  scheduleType: mysqlEnum("scheduleType", ["expense", "salary", "food_allowance"]).notNull(),
  expenseCategory: mysqlEnum("expenseCategory", ["rent", "energy", "connection", "salary", "marketing", "supplies", "taxes", "other", "food"]),
  amountCents: int("amountCents").notNull(),
  recurrence: mysqlEnum("recurrence", ["once", "monthly", "daily", "weekly"]).notNull().default("monthly"),
  dueDay: int("dueDay"),
  reminderDaysJson: varchar("reminderDaysJson", { length: 80 }).notNull().default("[7,3,1]"),
  responsibleUserId: int("responsibleUserId"),
  active: boolean("active").notNull().default(true),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("payment_due_templates_company_name_unique").on(table.companyId, table.name), index("payment_due_templates_company_type_idx").on(table.companyId, table.scheduleType)]);

/** Groupe d’agents ou de vendeurs pouvant recevoir une même programmation de salaire. */
export const paymentDueBeneficiaryGroups = mysqlTable("paymentDueBeneficiaryGroups", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId"),
  name: varchar("name", { length: 120 }).notNull(),
  active: boolean("active").notNull().default(true),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("payment_due_groups_company_name_unique").on(table.companyId, table.name), index("payment_due_groups_company_warehouse_idx").on(table.companyId, table.warehouseId)]);

/** Membres d’un groupe de bénéficiaires, isolés par entreprise et sans donnée de paie en double. */
export const paymentDueBeneficiaryGroupMembers = mysqlTable("paymentDueBeneficiaryGroupMembers", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  groupId: int("groupId").notNull(),
  beneficiaryType: mysqlEnum("beneficiaryType", ["user", "agent"]).notNull(),
  beneficiaryId: int("beneficiaryId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("payment_due_group_members_unique").on(table.groupId, table.beneficiaryType, table.beneficiaryId), index("payment_due_group_members_company_idx").on(table.companyId, table.groupId)]);

/** Échéance payable concrète ; les paiements réels restent dans dépenses ou paiements agents. */
export const paymentDueOccurrences = mysqlTable("paymentDueOccurrences", {
  id: int("id").autoincrement().primaryKey(),
  scheduleId: int("scheduleId").notNull(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId"),
  dueAt: timestamp("dueAt").notNull(),
  periodLabel: varchar("periodLabel", { length: 7 }).notNull(),
  amountCents: int("amountCents").notNull(),
  paidCents: int("paidCents").notNull().default(0),
  status: mysqlEnum("status", ["upcoming", "due", "overdue", "partially_paid", "paid", "cancelled"]).notNull().default("upcoming"),
  resolvedAt: timestamp("resolvedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("payment_due_occurrences_schedule_due_unique").on(table.scheduleId, table.dueAt), index("payment_due_occurrences_company_status_due_idx").on(table.companyId, table.status, table.dueAt)]);

/** Lien traçable entre une échéance et une dépense ou un paiement agent réel, sans double comptage. */
export const paymentDueSettlements = mysqlTable("paymentDueSettlements", {
  id: int("id").autoincrement().primaryKey(),
  occurrenceId: int("occurrenceId").notNull(),
  companyId: int("companyId").notNull(),
  operationId: varchar("operationId", { length: 80 }),
  amountCents: int("amountCents").notNull(),
  expenseId: int("expenseId"),
  agentPaymentId: int("agentPaymentId"),
  receiptUrl: varchar("receiptUrl", { length: 1024 }),
  receiptName: varchar("receiptName", { length: 180 }),
  receiptMimeType: varchar("receiptMimeType", { length: 80 }),
  settledByUserId: int("settledByUserId").notNull(),
  settledAt: timestamp("settledAt").defaultNow().notNull(),
}, table => [
  uniqueIndex("payment_due_settlements_company_operation_unique").on(table.companyId, table.operationId),
  uniqueIndex("payment_due_settlements_expense_unique").on(table.expenseId),
  uniqueIndex("payment_due_settlements_agent_payment_unique").on(table.agentPaymentId),
  index("payment_due_settlements_occurrence_idx").on(table.occurrenceId),
  index("payment_due_settlements_company_idx").on(table.companyId),
]);

/** Journal idempotent des rappels internes affichés dans le centre de notifications. */
export const paymentDueReminderEvents = mysqlTable("paymentDueReminderEvents", {
  id: int("id").autoincrement().primaryKey(),
  occurrenceId: int("occurrenceId").notNull(),
  companyId: int("companyId").notNull(),
  reminderKind: mysqlEnum("reminderKind", ["upcoming", "due", "overdue"]).notNull(),
  triggeredForDate: varchar("triggeredForDate", { length: 10 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("payment_due_reminder_occurrence_kind_date_unique").on(table.occurrenceId, table.reminderKind, table.triggeredForDate), index("payment_due_reminder_company_created_idx").on(table.companyId, table.createdAt)]);

/** Unique configuration projet du job quotidien de rappels, identifiée exclusivement par son task UID. */
export const paymentDueReminderJobSettings = mysqlTable("paymentDueReminderJobSettings", {
  id: int("id").autoincrement().primaryKey(),
  scheduleCronTaskUid: varchar("scheduleCronTaskUid", { length: 65 }).unique(),
  enabled: boolean("enabled").notNull().default(true),
  lastRunAt: timestamp("lastRunAt"),
  lastRunStatus: mysqlEnum("lastRunStatus", ["success", "failed"]).default("success"),
  lastRunError: varchar("lastRunError", { length: 500 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/** Notifications lues par chaque utilisateur d'une entreprise (partagé entre ses appareils). */
/** Portail client : lien personnel (seule l’empreinte SHA-256 du jeton est conservée). */
export const customerPortalLinks = mysqlTable("customerPortalLinks", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  customerId: int("customerId").notNull(),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull(),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  revokedAt: timestamp("revokedAt"),
  lastSeenAt: timestamp("lastSeenAt"),
  viewCount: int("viewCount").notNull().default(0),
}, table => [uniqueIndex("customer_portal_links_token_unique").on(table.tokenHash), index("customer_portal_links_customer_idx").on(table.companyId, table.customerId)]);

/** Demandes de commande envoyées depuis le portail, à valider par l’équipe (elles deviennent alors une commande client). */
export const customerPortalRequests = mysqlTable("customerPortalRequests", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  customerId: int("customerId").notNull(),
  linkId: int("linkId").notNull(),
  items: json("items").$type<Array<{ productId: number; productName: string; unit: string | null; quantity: number; unitPriceCents: number }>>().notNull(),
  note: varchar("note", { length: 1000 }),
  totalCents: int("totalCents").notNull(),
  status: mysqlEnum("status", ["new", "accepted", "declined"]).notNull().default("new"),
  customerOrderId: int("customerOrderId"),
  declineReason: varchar("declineReason", { length: 300 }),
  handledByUserId: int("handledByUserId"),
  handledAt: timestamp("handledAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("customer_portal_requests_status_idx").on(table.companyId, table.status, table.createdAt)]);

/** Préférences de la cloche : userId 0 = réglage de l’entreprise (types coupés, éventuellement par rôle), sinon types masqués par l’utilisateur. */
export const notificationPreferences = mysqlTable("notificationPreferences", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  userId: int("userId").default(0).notNull(),
  disabled: json("disabled").$type<string[]>().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("notification_preferences_company_user_unique").on(table.companyId, table.userId)]);

export const userNotificationReads = mysqlTable("userNotificationReads", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  userId: int("userId").notNull(),
  notificationKey: varchar("notificationKey", { length: 180 }).notNull(),
  readAt: timestamp("readAt").defaultNow().notNull(),
}, table => [uniqueIndex("user_notification_reads_user_key_unique").on(table.userId, table.notificationKey), index("user_notification_reads_user_read_idx").on(table.userId, table.readAt)]);

/** État de lecture individuel des alertes de facturation SaaS affichées dans la console plateforme. */
export const platformNotificationReads = mysqlTable("platformNotificationReads", {
  id: int("id").autoincrement().primaryKey(),
  platformUserId: int("platformUserId").notNull(),
  notificationKey: varchar("notificationKey", { length: 180 }).notNull(),
  readAt: timestamp("readAt").defaultNow().notNull(),
}, table => [uniqueIndex("platform_notification_reads_user_key_unique").on(table.platformUserId, table.notificationKey), index("platform_notification_reads_user_read_idx").on(table.platformUserId, table.readAt)]);

export const salePayments = mysqlTable("salePayments", {
  id: int("id").autoincrement().primaryKey(),
  saleId: int("saleId").notNull(),
  offlineOperationId: varchar("offlineOperationId", { length: 80 }).unique(),
  method: mysqlEnum("method", ["cash", "card", "mobile_money", "bank_transfer", "credit", "voucher"]).notNull(),
  amountCents: int("amountCents").notNull(),
  /** Règlement de compte client qui a soldé cette vente (en tout ou partie). */
  customerPaymentId: int("customerPaymentId"),
  /** Encaissement fait par le livreur pendant cette tournée. */
  deliveryRunId: int("deliveryRunId"),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("sale_payments_sale_idx").on(table.saleId), index("sale_payments_offline_idx").on(table.offlineOperationId), index("sale_payments_delivery_run_idx").on(table.deliveryRunId)]);

export const saleItems = mysqlTable("saleItems", {
  id: int("id").autoincrement().primaryKey(),
  saleId: int("saleId").notNull(),
  productId: int("productId").notNull(),
  productName: varchar("productName", { length: 200 }).notNull(),
  productReference: varchar("productReference", { length: 80 }).notNull(),
  /** Ligne de commande client livrée par cette ligne de facture. */
  customerOrderItemId: int("customerOrderItemId"),
  /** Promotion appliquée d'office à la ligne (la remise est dans discountCents). */
  promotionId: int("promotionId"),
  promotionLabel: varchar("promotionLabel", { length: 160 }),
  quantity: qty("quantity").notNull(),
  unitPriceCents: int("unitPriceCents").notNull(),
  purchasePriceCents: int("purchasePriceCents").notNull(),
  discountType: mysqlEnum("discountType", ["none", "percent", "fixed"]).notNull().default("none"),
  discountValue: int("discountValue").notNull().default(0),
  discountCents: int("discountCents").notNull().default(0),
  lineSubtotalCents: int("lineSubtotalCents").notNull().default(0),
  lineTotalCents: int("lineTotalCents").notNull(),
  lineCostCents: int("lineCostCents").notNull(),
  returnedQuantity: qty("returnedQuantity").notNull().default(0),
  /** Lots sortis à l'encaissement (JSON : lotNumber, expiryDate, quantity) — traçabilité et rappel de lot. */
  lotsJson: text("lotsJson"),
  /** Numéros de série : choisis au panier, puis ceux réellement sortis à l'encaissement (JSON : liste de numéros). */
  serialsJson: text("serialsJson"),
  /** Fin de garantie des unités vendues (AAAA-MM-JJ), figée à l'encaissement. */
  warrantyEndsAt: varchar("warrantyEndsAt", { length: 10 }),
  /** Vente par conditionnement : quantité toujours en unités de base, prix figé du conditionnement. */
  packagingId: int("packagingId"),
  packagingName: varchar("packagingName", { length: 60 }),
  unitsPerPackage: int("unitsPerPackage"),
  packagePriceCents: int("packagePriceCents"),
  /** Caractéristiques imprimées sous le nom du produit, figées à la création de la vente. */
  productDetails: varchar("productDetails", { length: 500 }),
  /** Taux et montant TVA figés lors de la création de la vente, après remise globale. */
  vatRateBasisPoints: int("vatRateBasisPoints").notNull().default(0),
  vatCents: int("vatCents").notNull().default(0),
}, table => [index("sale_items_sale_idx").on(table.saleId), index("sale_items_product_idx").on(table.productId), index("sale_items_order_item_idx").on(table.customerOrderItemId)]);

/** Promotion : remise appliquée d'office, pendant une période, aux produits concernés. */
export const promotions = mysqlTable("promotions", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  /** percent : value en points de base ; amount : value en centimes par unité ; bundle : buyQuantity achetés + freeQuantity offerts. */
  kind: mysqlEnum("kind", ["percent", "amount", "bundle"]).notNull(),
  value: int("value").notNull().default(0),
  minQuantity: qty("minQuantity").notNull().default(0),
  buyQuantity: int("buyQuantity"),
  freeQuantity: int("freeQuantity"),
  scope: mysqlEnum("scope", ["all", "category", "products"]).notNull().default("products"),
  category: varchar("category", { length: 100 }),
  productIdsJson: text("productIdsJson"),
  channel: mysqlEnum("channel", ["all", "pos", "invoice"]).notNull().default("all"),
  customerType: mysqlEnum("customerType", ["all", "ordinary", "wholesale"]).notNull().default("all"),
  startDate: varchar("startDate", { length: 10 }).notNull(),
  endDate: varchar("endDate", { length: 10 }),
  active: boolean("active").notNull().default(true),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("promotions_company_dates_idx").on(table.companyId, table.active, table.startDate)]);

/** Mouvements de points de fidélité : gagnés, utilisés, repris (retour, annulation) ou corrigés. */
export const loyaltyLedger = mysqlTable("loyaltyLedger", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  customerId: int("customerId").notNull(),
  saleId: int("saleId"),
  kind: mysqlEnum("kind", ["earn", "reverse_earn", "redeem", "refund_redeem", "adjust"]).notNull(),
  points: int("points").notNull(),
  balanceAfter: int("balanceAfter").notNull(),
  note: varchar("note", { length: 300 }),
  createdByUserId: int("createdByUserId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("loyalty_ledger_company_customer_idx").on(table.companyId, table.customerId, table.createdAt), index("loyalty_ledger_sale_idx").on(table.saleId)]);

/** Compteur d’avoirs transactionnel, isolé par entreprise, série et année. */
export const documentSequences = mysqlTable("documentSequences", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  series: mysqlEnum("series", ["FAC", "POS", "DEV", "AV", "BC"]).notNull(),
  year: int("year").notNull(),
  lastValue: int("lastValue").notNull().default(0),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("document_sequences_company_series_year_unique").on(table.companyId, table.series, table.year)]);

/** Retour partiel d’une vente, avec clé de requête idempotente tenant-scopée. */
export const saleReturns = mysqlTable("saleReturns", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId").notNull(),
  saleId: int("saleId").notNull(),
  requestKey: varchar("requestKey", { length: 80 }).notNull(),
  requestFingerprint: varchar("requestFingerprint", { length: 64 }).notNull(),
  creditNoteNumber: varchar("creditNoteNumber", { length: 60 }).notNull(),
  refundCents: int("refundCents").notNull(),
  costCents: int("costCents").notNull().default(0),
  method: mysqlEnum("method", ["cash", "card", "mobile_money", "bank_transfer", "credit", "voucher"]).notNull(),
  reason: varchar("reason", { length: 500 }),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [
  uniqueIndex("sale_returns_company_request_unique").on(table.companyId, table.requestKey),
  uniqueIndex("sale_returns_company_credit_note_unique").on(table.companyId, table.creditNoteNumber),
  index("sale_returns_company_sale_idx").on(table.companyId, table.saleId),
]);

export const saleReturnItems = mysqlTable("saleReturnItems", {
  id: int("id").autoincrement().primaryKey(),
  returnId: int("returnId").notNull(),
  saleItemId: int("saleItemId").notNull(),
  productId: int("productId").notNull(),
  quantity: qty("quantity").notNull(),
  restocked: boolean("restocked").notNull().default(true),
  refundCents: int("refundCents").notNull(),
}, table => [index("sale_return_items_return_idx").on(table.returnId)]);

export const saleCommissions = mysqlTable("saleCommissions", {
  id: int("id").autoincrement().primaryKey(),
  saleId: int("saleId").notNull(),
  beneficiaryType: mysqlEnum("beneficiaryType", ["user", "agent"]).notNull(),
  beneficiaryId: int("beneficiaryId").notNull(),
  commissionBasis: mysqlEnum("commissionBasis", ["revenue", "net_profit"]).notNull(),
  rateBasisPoints: int("rateBasisPoints").notNull(),
  commissionCents: int("commissionCents").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const agentPayments = mysqlTable("agentPayments", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  operationId: varchar("operationId", { length: 80 }),
  warehouseId: int("warehouseId"),
  beneficiaryType: mysqlEnum("beneficiaryType", ["user", "agent"]).notNull(),
  beneficiaryId: int("beneficiaryId").notNull(),
  paymentKind: mysqlEnum("paymentKind", ["commission", "salary", "mixed", "food_allowance"]).notNull().default("mixed"),
  amountCents: int("amountCents").notNull(),
  paidAt: timestamp("paidAt").defaultNow().notNull(),
  periodLabel: varchar("periodLabel", { length: 40 }),
  note: text("note"),
  receiptUrl: varchar("receiptUrl", { length: 1024 }),
  receiptName: varchar("receiptName", { length: 180 }),
  receiptMimeType: varchar("receiptMimeType", { length: 80 }),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [
  uniqueIndex("agent_payments_company_operation_unique").on(table.companyId, table.operationId),
  index("agent_payments_company_warehouse_paid_idx").on(table.companyId, table.warehouseId, table.paidAt),
]);

export const inventorySessions = mysqlTable("inventorySessions", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  warehouseId: int("warehouseId"),
  status: mysqlEnum("status", ["draft", "validated"]).notNull().default("draft"),
  createdByUserId: int("createdByUserId").notNull(),
  validatedByUserId: int("validatedByUserId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  validatedAt: timestamp("validatedAt"),
});

export const inventoryItems = mysqlTable("inventoryItems", {
  id: int("id").autoincrement().primaryKey(),
  inventorySessionId: int("inventorySessionId").notNull(),
  productId: int("productId").notNull(),
  expectedQuantity: qty("expectedQuantity").notNull(),
  countedQuantity: qty("countedQuantity"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const stockMovements = mysqlTable("stockMovements", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  productId: int("productId").notNull(),
  warehouseId: int("warehouseId"),
  supplierId: int("supplierId"),
  type: mysqlEnum("type", ["entry", "exit", "adjustment"]).notNull(),
  quantity: qty("quantity").notNull(),
  previousQuantity: qty("previousQuantity").notNull(),
  resultingQuantity: qty("resultingQuantity").notNull(),
  reason: varchar("reason", { length: 255 }).notNull(),
  createdByUserId: int("createdByUserId").notNull(),
  occurredAt: timestamp("occurredAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("stock_movements_company_product_idx").on(table.companyId, table.productId), index("stock_movements_company_occurred_idx").on(table.companyId, table.occurredAt)]);

export const stockAlerts = mysqlTable("stockAlerts", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  productId: int("productId").notNull().unique(),
  threshold: qty("threshold").notNull(),
  observedQuantity: qty("observedQuantity").notNull(),
  status: mysqlEnum("status", ["active", "resolved"]).notNull().default("active"),
  triggeredAt: timestamp("triggeredAt").defaultNow().notNull(),
  resolvedAt: timestamp("resolvedAt"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const auditLogs = mysqlTable("auditLogs", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  actorUserId: int("actorUserId").notNull(),
  action: varchar("action", { length: 120 }).notNull(),
  entityType: varchar("entityType", { length: 80 }).notNull(),
  entityId: varchar("entityId", { length: 80 }),
  detail: text("detail"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("audit_logs_company_created_idx").on(table.companyId, table.createdAt), index("audit_logs_company_entity_idx").on(table.companyId, table.entityType, table.entityId)]);

export const backupSettings = mysqlTable("backupSettings", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  automaticEnabled: boolean("automaticEnabled").notNull().default(true),
  frequencyHours: int("frequencyHours").notNull().default(6),
  retentionCount: int("retentionCount").notNull().default(30),
  scheduleCronTaskUid: varchar("scheduleCronTaskUid", { length: 65 }).unique(),
  scheduleNextAt: timestamp("scheduleNextAt"),
  googleDriveFolderId: varchar("googleDriveFolderId", { length: 180 }),
  googleDriveAccessTokenEncrypted: text("googleDriveAccessTokenEncrypted"),
  googleDriveRefreshTokenEncrypted: text("googleDriveRefreshTokenEncrypted"),
  googleDriveTokenExpiresAt: timestamp("googleDriveTokenExpiresAt"),
  googleDriveOauthState: varchar("googleDriveOauthState", { length: 120 }),
  lastBackupAt: timestamp("lastBackupAt"),
  lastBackupStatus: mysqlEnum("lastBackupStatus", ["idle", "success", "failed"]).notNull().default("idle"),
  lastBackupError: text("lastBackupError"),
  updatedByUserId: int("updatedByUserId"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("backup_settings_company_unique").on(table.companyId)]);

export const backupArchives = mysqlTable("backupArchives", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  filename: varchar("filename", { length: 220 }).notNull(),
  trigger: mysqlEnum("trigger", ["manual", "scheduled"]).notNull(),
  status: mysqlEnum("status", ["completed", "failed"]).notNull().default("completed"),
  storageKey: text("storageKey"),
  storageUrl: text("storageUrl"),
  sizeBytes: int("sizeBytes").notNull().default(0),
  recordCount: int("recordCount").notNull().default(0),
  contentSha256: varchar("contentSha256", { length: 64 }),
  encryptionVersion: int("encryptionVersion").notNull().default(1),
  googleDriveFileId: varchar("googleDriveFileId", { length: 180 }),
  googleDriveUrl: text("googleDriveUrl"),
  createdByUserId: int("createdByUserId"),
  error: text("error"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

/** Clôture quotidienne immuable de caisse, isolée par entreprise, entrepôt et journée métier. */
export const cashClosures = mysqlTable("cashClosures", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId").notNull(),
  businessDay: varchar("businessDay", { length: 10 }).notNull(),
  openingFloatCents: int("openingFloatCents").notNull().default(0),
  cashSalesCents: int("cashSalesCents").notNull().default(0),
  expectedCashCents: int("expectedCashCents").notNull(),
  countedCashCents: int("countedCashCents").notNull(),
  differenceCents: int("differenceCents").notNull(),
  totalsByMethodJson: text("totalsByMethodJson").notNull(),
  documentCount: int("documentCount").notNull().default(0),
  note: varchar("note", { length: 500 }),
  closedByUserId: int("closedByUserId").notNull(),
  closedAt: timestamp("closedAt").defaultNow().notNull(),
}, table => [
  uniqueIndex("cash_closures_company_warehouse_day_unique").on(table.companyId, table.warehouseId, table.businessDay),
  index("cash_closures_company_warehouse_day_idx").on(table.companyId, table.warehouseId, table.businessDay),
]);

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type Product = typeof products.$inferSelect;
export type ProductPackaging = typeof productPackagings.$inferSelect;
export type Customer = typeof customers.$inferSelect;
export type Agent = typeof agents.$inferSelect;
export type Sale = typeof sales.$inferSelect;
export type SaleItem = typeof saleItems.$inferSelect;
export type Supplier = typeof suppliers.$inferSelect;
export type StockMovement = typeof stockMovements.$inferSelect;

/** Paie du mois : préparée depuis les fiches (salaire, commissions, indemnités), ajustée, validée puis payée. */
export const payrollRuns = mysqlTable("payrollRuns", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  periodLabel: varchar("periodLabel", { length: 7 }).notNull(),
  status: mysqlEnum("status", ["draft", "validated"]).notNull().default("draft"),
  validatedAt: timestamp("validatedAt"),
  validatedByUserId: int("validatedByUserId"),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("payroll_runs_company_period_unique").on(table.companyId, table.periodLabel)]);

/** Ligne de paie d’un membre : net = fixe + commissions + indemnités + prime − retenue ; payé = paiements de la période. */
export const payrollLines = mysqlTable("payrollLines", {
  id: int("id").autoincrement().primaryKey(),
  runId: int("runId").notNull(),
  companyId: int("companyId").notNull(),
  beneficiaryType: mysqlEnum("beneficiaryType", ["user", "agent"]).notNull(),
  beneficiaryId: int("beneficiaryId").notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  fixedCents: int("fixedCents").notNull().default(0),
  commissionCents: int("commissionCents").notNull().default(0),
  allowanceCents: int("allowanceCents").notNull().default(0),
  bonusCents: int("bonusCents").notNull().default(0),
  deductionCents: int("deductionCents").notNull().default(0),
  /** Retenue calculée depuis le pointage (jours d'absence × salaire fixe ÷ jours prévus). */
  absenceDays: int("absenceDays").notNull().default(0),
  absenceDeductionCents: int("absenceDeductionCents").notNull().default(0),
  note: varchar("note", { length: 300 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("payroll_lines_run_beneficiary_unique").on(table.runId, table.beneficiaryType, table.beneficiaryId), index("payroll_lines_company_idx").on(table.companyId)]);

/** Facture fournisseur : dette créée à la réception d’un bon de commande (ou saisie à la main), payée en une ou plusieurs fois. */
export const supplierBills = mysqlTable("supplierBills", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  warehouseId: int("warehouseId"),
  supplierId: int("supplierId").notNull(),
  purchaseOrderId: int("purchaseOrderId"),
  /** Numéro de la facture du fournisseur (facultatif). */
  reference: varchar("reference", { length: 80 }),
  label: varchar("label", { length: 200 }).notNull(),
  amountCents: int("amountCents").notNull(),
  paidCents: int("paidCents").notNull().default(0),
  issuedAt: timestamp("issuedAt").notNull(),
  dueAt: timestamp("dueAt").notNull(),
  status: mysqlEnum("status", ["open", "paid", "cancelled"]).notNull().default("open"),
  note: varchar("note", { length: 500 }),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("supplier_bills_purchase_order_unique").on(table.purchaseOrderId), index("supplier_bills_company_status_due_idx").on(table.companyId, table.status, table.dueAt), index("supplier_bills_company_supplier_idx").on(table.companyId, table.supplierId)]);

/** Règlement (partiel ou total) d’une facture fournisseur. */
export const supplierBillPayments = mysqlTable("supplierBillPayments", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  billId: int("billId").notNull(),
  operationId: varchar("operationId", { length: 80 }).notNull(),
  amountCents: int("amountCents").notNull(),
  method: mysqlEnum("method", ["cash", "mobile_money", "bank_transfer", "card"]).notNull().default("cash"),
  paidAt: timestamp("paidAt").notNull(),
  note: varchar("note", { length: 300 }),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("supplier_bill_payments_company_operation_unique").on(table.companyId, table.operationId), index("supplier_bill_payments_bill_idx").on(table.billId), index("supplier_bill_payments_company_paid_idx").on(table.companyId, table.paidAt)]);

/** Trésorerie : soldes de départ déclarés (caisse, mobile money, banque) à une date, et seuil d’alerte. */
export const treasurySettings = mysqlTable("treasurySettings", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  openingDate: timestamp("openingDate").notNull(),
  openingCashCents: int("openingCashCents").notNull().default(0),
  openingMobileCents: int("openingMobileCents").notNull().default(0),
  openingBankCents: int("openingBankCents").notNull().default(0),
  lowBalanceAlertCents: int("lowBalanceAlertCents").notNull().default(0),
  updatedByUserId: int("updatedByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("treasury_settings_company_unique").on(table.companyId)]);

/** Finances avancées : circuit d’approbation des paiements et plan de comptes personnalisé. */
export const financeSettings = mysqlTable("financeSettings", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  advancedMode: boolean("advancedMode").notNull().default(false),
  approvalEnabled: boolean("approvalEnabled").notNull().default(false),
  /** Paiements à partir de ce montant soumis à l’approbation d’un administrateur. */
  approvalThresholdCents: int("approvalThresholdCents").notNull().default(0),
  /** Comptes comptables personnalisés (JSON clé → numéro). */
  accountCodesJson: text("accountCodesJson"),
  updatedByUserId: int("updatedByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("finance_settings_company_unique").on(table.companyId)]);

/** Demande d’approbation d’un paiement (charge, facture fournisseur, ligne de paie) au-dessus du seuil. */
export const paymentApprovals = mysqlTable("paymentApprovals", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  kind: mysqlEnum("kind", ["due", "bill", "payroll"]).notNull(),
  targetId: int("targetId").notNull(),
  label: varchar("label", { length: 240 }).notNull(),
  amountCents: int("amountCents").notNull(),
  method: varchar("method", { length: 30 }),
  paidAt: timestamp("paidAt").notNull(),
  note: varchar("note", { length: 300 }),
  status: mysqlEnum("status", ["pending", "approved", "rejected", "cancelled"]).notNull().default("pending"),
  requestedByUserId: int("requestedByUserId").notNull(),
  decidedByUserId: int("decidedByUserId"),
  decidedAt: timestamp("decidedAt"),
  decisionNote: varchar("decisionNote", { length: 300 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("payment_approvals_company_status_idx").on(table.companyId, table.status)]);

/** Avoir (bon) remis au client : monnaie non rendue, retour remboursé en avoir ou geste commercial. Utilisable en une ou plusieurs fois. */
export const changeVouchers = mysqlTable("changeVouchers", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  code: varchar("code", { length: 20 }).notNull(),
  source: mysqlEnum("source", ["change", "return", "manual"]).notNull(),
  initialCents: int("initialCents").notNull(),
  balanceCents: int("balanceCents").notNull(),
  status: mysqlEnum("status", ["active", "used", "cancelled"]).notNull().default("active"),
  /** Avoir nominatif : seul ce client peut l'utiliser. */
  customerId: int("customerId"),
  warehouseId: int("warehouseId"),
  /** Vente sur laquelle la monnaie n'a pas été rendue, ou vente retournée. */
  saleId: int("saleId"),
  saleReturnId: int("saleReturnId"),
  expiresAt: timestamp("expiresAt"),
  note: varchar("note", { length: 300 }),
  issuedByUserId: int("issuedByUserId").notNull(),
  cancelledAt: timestamp("cancelledAt"),
  cancelledByUserId: int("cancelledByUserId"),
  cancelReason: varchar("cancelReason", { length: 300 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("change_vouchers_company_code_unique").on(table.companyId, table.code),
  index("change_vouchers_company_status_idx").on(table.companyId, table.status),
  index("change_vouchers_sale_idx").on(table.saleId),
  index("change_vouchers_customer_idx").on(table.customerId),
]);

/** Utilisation d'un avoir en paiement d'une vente (un paiement « Avoir » de la vente). */
export const changeVoucherUses = mysqlTable("changeVoucherUses", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  voucherId: int("voucherId").notNull(),
  saleId: int("saleId").notNull(),
  salePaymentId: int("salePaymentId"),
  amountCents: int("amountCents").notNull(),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("change_voucher_uses_voucher_idx").on(table.voucherId), index("change_voucher_uses_sale_idx").on(table.saleId)]);

/** Membres suivis au pointage (vendeurs, caissiers, fiches d'équipe) avec horaire prévu et code PIN de borne. */
export const attendanceMembers = mysqlTable("attendanceMembers", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  memberType: mysqlEnum("memberType", ["user", "agent"]).notNull(),
  memberId: int("memberId").notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  /** Site de rattachement (responsable de dépôt, contrôle GPS). */
  warehouseId: int("warehouseId"),
  /** Créneaux prévus (JSON : [{ days: [1..7], start: "08:00", end: "17:00" }]). */
  scheduleJson: text("scheduleJson"),
  pinHash: varchar("pinHash", { length: 200 }),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("attendance_members_unique").on(table.companyId, table.memberType, table.memberId),
  index("attendance_members_company_idx").on(table.companyId, table.active),
]);

/** Pointeurs désignés : comptes autorisés à pointer pour les autres (tous les sites ou un site). */
export const attendanceSupervisors = mysqlTable("attendanceSupervisors", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  userId: int("userId").notNull(),
  warehouseId: int("warehouseId"),
  createdByUserId: int("createdByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("attendance_supervisors_company_idx").on(table.companyId, table.userId)]);

/** Pointages : arrivée, pause, départ ; jamais supprimés (annulation motivée, corrections tracées). */
export const attendanceEntries = mysqlTable("attendanceEntries", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  attendanceMemberId: int("attendanceMemberId").notNull(),
  kind: mysqlEnum("kind", ["in", "out", "break_start", "break_end"]).notNull(),
  at: timestamp("at").notNull(),
  method: mysqlEnum("method", ["kiosk", "self", "supervisor", "correction"]).notNull(),
  recordedByUserId: int("recordedByUserId"),
  warehouseId: int("warehouseId"),
  latitude: geo("latitude"),
  longitude: geo("longitude"),
  accuracyMeters: int("accuracyMeters"),
  distanceMeters: int("distanceMeters"),
  photoUrl: varchar("photoUrl", { length: 1024 }),
  note: varchar("note", { length: 255 }),
  cancelledAt: timestamp("cancelledAt"),
  cancelledByUserId: int("cancelledByUserId"),
  cancelReason: varchar("cancelReason", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [
  index("attendance_entries_member_idx").on(table.companyId, table.attendanceMemberId, table.at),
  index("attendance_entries_company_at_idx").on(table.companyId, table.at),
]);
