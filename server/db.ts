import { and, desc, eq, gt, isNotNull } from "drizzle-orm";
import { effectiveAlertDays, expiryStatus, todayIso } from "@shared/expiry";
import { variantLabel, type VariantAxis } from "@shared/variants";
import { drizzle } from "drizzle-orm/mysql2";
import {
  auditLogs,
  InsertUser,
  products,
  productCategories,
  productModels,
  productPriceTiers,
  productPackagings,
  regulationProfiles,
  returnableContainers,
  saleSettings,
  stockLots,
  stockMovements,
  suppliers,
  userSessions,
  users,
  warehouseStocks,
  warehouses,
  customRoles,
} from "../drizzle/schema";
import { ENV } from "./_core/env";
import { companyScope } from "./companyScope";
import { normalizeAuthEmail } from "./authEmail";
import { recipeAvailability, saleRecipesFor } from "./recipeSales";

let _db: ReturnType<typeof drizzle> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      // decimalNumbers : les colonnes DECIMAL (quantités au poids ou à la mesure) et les SUM()
      // arrivent en nombres JavaScript plutôt qu'en texte.
      _db = drizzle({ connection: { uri: process.env.DATABASE_URL, decimalNumbers: true } });
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) return;

  const values: InsertUser = { openId: user.openId, lastSignedIn: new Date() };
  const updateSet: Record<string, unknown> = { lastSignedIn: new Date() };
  (["name", "email", "loginMethod"] as const).forEach(field => {
    if (user[field] !== undefined) {
      values[field] = user[field] ?? null;
      updateSet[field] = user[field] ?? null;
      if (field === "email") {
        values.emailNormalized = normalizeAuthEmail(user.email);
        updateSet.emailNormalized = normalizeAuthEmail(user.email);
      }
    }
  });
  if (user.role !== undefined) {
    values.role = user.role;
    updateSet.role = user.role;
  } else if (user.openId === ENV.ownerOpenId) {
    values.role = "admin";
    updateSet.role = "admin";
  }

  await db.insert(users).values(values).onDuplicateKeyUpdate({ set: updateSet });
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result[0];
}

export async function getUserByNormalizedEmail(email: string) {
  const db = await getDb();
  if (!db) return undefined;
  const normalizedEmail = normalizeAuthEmail(email);
  if (!normalizedEmail) return undefined;
  return (await db.select().from(users).where(eq(users.emailNormalized, normalizedEmail)).limit(1))[0];
}

/** Rôle personnalisé d’une entreprise avec ses permissions (liste vide si introuvable). */
export async function getCustomRole(companyId: number, customRoleId: number | null | undefined) {
  if (!customRoleId) return null;
  const db = await getDb();
  if (!db) return null;
  const row = (await db.select().from(customRoles).where(and(eq(customRoles.id, customRoleId), eq(customRoles.companyId, companyId))).limit(1))[0];
  if (!row) return null;
  let permissions: string[] = [];
  try { const parsed = JSON.parse(row.permissions); if (Array.isArray(parsed)) permissions = parsed.filter((value): value is string => typeof value === "string"); } catch { permissions = []; }
  return { id: row.id, name: row.name, permissions };
}

export async function getUserSessionById(sessionId: string) {
  const db = await getDb();
  if (!db) return undefined;
  return (await db.select().from(userSessions).where(eq(userSessions.id, sessionId)).limit(1))[0];
}

export async function touchUserSession(sessionId: string) {
  const db = await getDb();
  if (!db) return;
  await db.update(userSessions).set({ lastSeenAt: new Date() }).where(eq(userSessions.id, sessionId));
}

/**
 * Catalogue, avec les quantités du dépôt demandé. Un dépôt en mode « produits choisis » ne montre que ses produits
 * (sauf `includeUnlisted`, utile pour faire entrer un nouveau produit dans le dépôt).
 */
export async function listProducts(companyId: number | null, warehouseId?: number, options: { includeUnlisted?: boolean } = {}) {
  const db = await getDb();
  if (!db) return [];
  const [rows, tiers, stockRows, warehouseRow] = await Promise.all([
    db.select().from(products).where(companyScope(products.companyId, companyId)).orderBy(products.name),
    db.select().from(productPriceTiers),
    warehouseId ? db.select().from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.warehouseId, warehouseId))) : Promise.resolve([]),
    warehouseId ? db.select({ productScope: warehouses.productScope }).from(warehouses).where(and(eq(warehouses.id, warehouseId), companyScope(warehouses.companyId, companyId))).limit(1) : Promise.resolve([]),
  ]);
  const expiry = await productExpirySnapshot(db, companyId, warehouseId);
  // Conditionnements (carton, pack…) : en caisse, le scan du code d'un carton ajoute le carton, même hors ligne.
  const packagingRows = await db.select().from(productPackagings).where(companyScope(productPackagings.companyId, companyId)).orderBy(productPackagings.unitsPerPackage);
  const packagingsByProduct = new Map<number, typeof packagingRows>();
  for (const row of packagingRows) packagingsByProduct.set(row.productId, [...(packagingsByProduct.get(row.productId) ?? []), row]);
  // Variantes : nom et axes du modèle repris sur chaque article (regroupement en caisse, même hors ligne).
  const models = rows.some(row => row.modelId) ? await db.select({ id: productModels.id, name: productModels.name, axes: productModels.axes }).from(productModels).where(companyScope(productModels.companyId, companyId)) : [];
  const modelById = new Map(models.map(model => [model.id, model]));
  // Produits réglementés : nom du profil affiché en badge (caisse, facture, catalogue).
  const profileRows = rows.some(row => row.regulationProfileId) ? await db.select({ id: regulationProfiles.id, name: regulationProfiles.name }).from(regulationProfiles).where(companyScope(regulationProfiles.companyId, companyId)) : [];
  const profileNameById = new Map(profileRows.map(row => [row.id, row.name]));
  // Emballage consigné : nom et consigne affichés au panier (caisse, facture).
  const containerRows = rows.some(row => row.containerId) ? await db.select({ id: returnableContainers.id, name: returnableContainers.name, depositCents: returnableContainers.depositCents }).from(returnableContainers).where(companyScope(returnableContainers.companyId, companyId)) : [];
  const containerById = new Map(containerRows.map(row => [row.id, row]));
  // Plats et menus vendus selon leur recette : disponibilité = ce que permettent les ingrédients en stock.
  const recipeAvailable = new Map<number, number>();
  if (rows.some(row => row.soldByRecipe)) {
    const saleRecipes = await saleRecipesFor(db, companyId, rows.filter(row => row.soldByRecipe).map(row => row.id));
    const stockByProduct = new Map<number, number>(warehouseId === undefined ? rows.map(row => [row.id, Number(row.quantity)]) : stockRows.map(stock => [stock.productId, Number(stock.quantity)]));
    for (const [productId, recipe] of saleRecipes) recipeAvailable.set(productId, recipeAvailability(recipe, stockByProduct, Boolean(rows.find(row => row.id === productId)?.decimalQuantities)));
  }
  const listed = warehouseId && !options.includeUnlisted && warehouseRow[0]?.productScope === "selected" ? new Set(stockRows.map(stock => stock.productId)) : null;
  // Un service se vend partout, même dans un dépôt qui ne propose que des produits choisis.
  return rows.filter(product => !listed || listed.has(product.id) || product.productType === "service" || product.soldByRecipe).map(product => {
    const productTiers = tiers.filter(tier => tier.productId === product.id).sort((left, right) => left.minQuantity - right.minQuantity);
    const retailPriceTiers = productTiers.filter(tier => tier.customerType === "retail");
    const wholesalePriceTiers = productTiers.filter(tier => tier.customerType === "wholesale");
    const localizedQuantity = warehouseId === undefined ? product.quantity : stockRows.find(stock => stock.productId === product.id)?.quantity ?? 0;
    const model = product.modelId ? modelById.get(product.modelId) : undefined;
    const modelFields = model ? { modelName: model.name, modelAxes: model.axes as VariantAxis[], variantLabel: variantLabel(model.axes as VariantAxis[], product.variantValues) } : { modelName: null as string | null, modelAxes: null as VariantAxis[] | null, variantLabel: null as string | null };
    return { ...product, recipeAvailable: product.soldByRecipe ? recipeAvailable.get(product.id) ?? 0 : null, regulationProfileName: product.regulationProfileId ? profileNameById.get(product.regulationProfileId) ?? null : null, containerName: product.containerId ? containerById.get(product.containerId)?.name ?? null : null, containerDepositCents: product.containerId ? containerById.get(product.containerId)?.depositCents ?? 0 : 0, quantity: localizedQuantity, priceTiers: retailPriceTiers, retailPriceTiers, wholesalePriceTiers, ...(expiry.get(product.id) ?? NO_EXPIRY), ...modelFields, packagings: (packagingsByProduct.get(product.id) ?? []).map(({ companyId: _companyId, createdAt: _createdAt, updatedAt: _updatedAt, ...packaging }) => packaging) };
  });
}

const NO_EXPIRY = { expiredQuantity: 0, nextExpiryDate: null as string | null, expiresSoon: false };

/** Par produit : quantité périmée (non vendable), prochaine date de péremption et alerte « à écouler ». */
async function productExpirySnapshot(db: any, companyId: number | null, warehouseId?: number) {
  const [lots, settings, categories, catalog] = await Promise.all([
    db.select({ productId: stockLots.productId, quantity: stockLots.quantity, expiryDate: stockLots.expiryDate }).from(stockLots).where(and(companyScope(stockLots.companyId, companyId), gt(stockLots.quantity, 0), isNotNull(stockLots.expiryDate), ...(warehouseId ? [eq(stockLots.warehouseId, warehouseId)] : []))),
    db.select({ expiryAlertDays: saleSettings.expiryAlertDays }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1),
    db.select({ id: productCategories.id, expiryAlertDays: productCategories.expiryAlertDays }).from(productCategories).where(companyScope(productCategories.companyId, companyId)),
    db.select({ id: products.id, categoryId: products.categoryId, productType: products.productType }).from(products).where(companyScope(products.companyId, companyId)),
  ]);
  // La péremption ne concerne que les produits « Lot et péremption » : un lot daté resté sur un produit standard
  // (saisie facultative d'avant le suivi par lot) ne le rend ni périmé ni bloqué.
  const lotProducts = new Set((catalog as Array<{ id: number; productType: string }>).filter(product => product.productType === "lot").map(product => product.id));
  const result = new Map<number, typeof NO_EXPIRY>();
  if (!lots?.length) return result;
  const today = todayIso();
  for (const lot of lots as Array<{ productId: number; quantity: number; expiryDate: string }>) {
    if (!lotProducts.has(lot.productId)) continue;
    const current = result.get(lot.productId) ?? { ...NO_EXPIRY };
    if (lot.expiryDate < today) current.expiredQuantity += lot.quantity;
    else if (!current.nextExpiryDate || lot.expiryDate < current.nextExpiryDate) current.nextExpiryDate = lot.expiryDate;
    result.set(lot.productId, current);
  }
  for (const [productId, entry] of Array.from(result.entries())) {
    const categoryId = (catalog as Array<{ id: number; categoryId: number | null }>).find(product => product.id === productId)?.categoryId;
    const alertDays = effectiveAlertDays(settings?.[0]?.expiryAlertDays, (categories as Array<{ id: number; expiryAlertDays: number | null }>).find(category => category.id === categoryId)?.expiryAlertDays);
    entry.expiresSoon = expiryStatus(entry.nextExpiryDate, alertDays, today) === "soon";
  }
  return result;
}

export async function listSuppliers(companyId: number | null) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(suppliers).where(companyScope(suppliers.companyId, companyId)).orderBy(suppliers.name);
}

export async function listMovements(companyId: number | null, limit = 100, warehouseId?: number) {
  const db = await getDb();
  if (!db) return [];
  return db
    .select({
      id: stockMovements.id,
      type: stockMovements.type,
      quantity: stockMovements.quantity,
      previousQuantity: stockMovements.previousQuantity,
      resultingQuantity: stockMovements.resultingQuantity,
      reason: stockMovements.reason,
      occurredAt: stockMovements.occurredAt,
      productId: products.id,
      supplierId: stockMovements.supplierId,
      productName: products.name,
      productReference: products.reference,
      supplierName: suppliers.name,
      operatorName: users.name,
    })
    .from(stockMovements)
    .innerJoin(products, eq(stockMovements.productId, products.id))
    .leftJoin(suppliers, eq(stockMovements.supplierId, suppliers.id))
    .leftJoin(users, eq(stockMovements.createdByUserId, users.id))
    .where(warehouseId === undefined ? companyScope(stockMovements.companyId, companyId) : and(companyScope(stockMovements.companyId, companyId), eq(stockMovements.warehouseId, warehouseId)))
    .orderBy(desc(stockMovements.occurredAt))
    .limit(limit);
}

export async function listAuditLogs(companyId: number | null, limit = 100) {
  const db = await getDb();
  if (!db) return [];
  return db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      entityId: auditLogs.entityId,
      detail: auditLogs.detail,
      createdAt: auditLogs.createdAt,
      actorName: users.name,
      actorEmail: users.email,
    })
    .from(auditLogs)
    .leftJoin(users, eq(auditLogs.actorUserId, users.id))
    .where(companyScope(auditLogs.companyId, companyId))
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit);
}

export async function listUsers(companyId: number | null) {
  const db = await getDb();
  if (!db) return [];
  return db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      customRoleId: users.customRoleId,
      lastSignedIn: users.lastSignedIn,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(companyScope(users.companyId, companyId))
    .orderBy(users.name);
}
