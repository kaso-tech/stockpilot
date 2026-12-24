import { and, desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import {
  auditLogs,
  InsertUser,
  products,
  productPriceTiers,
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

let _db: ReturnType<typeof drizzle> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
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
  const listed = warehouseId && !options.includeUnlisted && warehouseRow[0]?.productScope === "selected" ? new Set(stockRows.map(stock => stock.productId)) : null;
  // Un service se vend partout, même dans un dépôt qui ne propose que des produits choisis.
  return rows.filter(product => !listed || listed.has(product.id) || product.productType === "service").map(product => {
    const productTiers = tiers.filter(tier => tier.productId === product.id).sort((left, right) => left.minQuantity - right.minQuantity);
    const retailPriceTiers = productTiers.filter(tier => tier.customerType === "retail");
    const wholesalePriceTiers = productTiers.filter(tier => tier.customerType === "wholesale");
    const localizedQuantity = warehouseId === undefined ? product.quantity : stockRows.find(stock => stock.productId === product.id)?.quantity ?? 0;
    return { ...product, quantity: localizedQuantity, priceTiers: retailPriceTiers, retailPriceTiers, wholesalePriceTiers };
  });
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
