import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { productCategories, products, productUnits, saleSettings, stockAlerts } from "../drizzle/schema";
import { availableProductTypes, parseEnabledProductTypes, PRODUCT_TYPE_LABELS, type ProductType } from "@shared/productTypes";
import { resolveCatalogReferences } from "./catalogReferenceRules";
import { companyScope } from "./companyScope";
import { can } from "@shared/permissions";
import { getDb } from "./db";

/** Outils du catalogue partagés par les routeurs produits et modèles à variantes. */

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

/** Le profil choisi doit être activé dans Paramètres (sauf s'il est déjà celui du produit). */
export async function assertProductTypeAllowed(tx: any, companyId: number | null, productType: ProductType, current?: ProductType) {
  if (productType === "standard" || productType === current) return;
  const settings = (await tx.select({ enabledProductTypes: saleSettings.enabledProductTypes }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0];
  if (!availableProductTypes(parseEnabledProductTypes(settings?.enabledProductTypes), current).includes(productType)) throw new TRPCError({ code: "BAD_REQUEST", message: `Le type « ${PRODUCT_TYPE_LABELS[productType].label} » n'est pas activé. Activez-le dans Paramètres › Types de produits.` });
}
/** Rattache les libellés libres/CSV au catalogue de l'entreprise, ou valide les IDs fournis. */
export async function resolveCatalogRefs(
  tx: any,
  companyId: number | null,
  labels: { category: string; unit: string },
  ids?: { categoryId?: number; unitId?: number },
) {
  const refs = await resolveCatalogReferences(companyId, labels, {
    findById: async (kind, scopedCompanyId, id) => {
      const table = kind === "category" ? productCategories : productUnits;
      return (await tx.select({ id: table.id, name: table.name }).from(table).where(and(eq(table.id, id), companyScope(table.companyId, scopedCompanyId))).limit(1))[0];
    },
    findByName: async (kind, scopedCompanyId, name) => {
      const table = kind === "category" ? productCategories : productUnits;
      return (await tx.select({ id: table.id }).from(table).where(and(eq(table.name, name), companyScope(table.companyId, scopedCompanyId))).limit(1))[0]?.id;
    },
    create: async (kind, scopedCompanyId, name) => {
      const table = kind === "category" ? productCategories : productUnits;
      const result = await tx.insert(table).values({ companyId: scopedCompanyId, name });
      return Number(result[0].insertId);
    },
  }, ids);
  if ((ids?.categoryId !== undefined && refs.categoryId !== ids.categoryId) || (ids?.unitId !== undefined && refs.unitId !== ids.unitId)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Une référence de catégorie ou d’unité n’appartient pas à cette entreprise." });
  }
  return refs;
}

export async function syncStockAlert(productId: number, companyId: number) {
  const db = await requireDb();
  const row = await db.select().from(products).where(and(eq(products.id, productId), companyScope(products.companyId, companyId))).limit(1);
  const product = row[0];
  if (!product) return;
  const existing = await db.select().from(stockAlerts).where(and(eq(stockAlerts.productId, productId), companyScope(stockAlerts.companyId, companyId))).limit(1);
  const isBelowThreshold = product.productType !== "service" && !product.soldByRecipe && product.quantity <= product.minimumQuantity;

  if (isBelowThreshold) {
    if (existing[0]) {
      await db.update(stockAlerts).set({
        threshold: product.minimumQuantity,
        observedQuantity: product.quantity,
        status: "active",
        resolvedAt: null,
      }).where(and(eq(stockAlerts.id, existing[0].id), companyScope(stockAlerts.companyId, companyId)));
    } else {
      await db.insert(stockAlerts).values({
        companyId,
        productId,
        threshold: product.minimumQuantity,
        observedQuantity: product.quantity,
        status: "active",
      });
    }
  } else if (existing[0]?.status === "active") {
    await db.update(stockAlerts).set({
      observedQuantity: product.quantity,
      status: "resolved",
      resolvedAt: new Date(),
    }).where(and(eq(stockAlerts.id, existing[0].id), companyScope(stockAlerts.companyId, companyId)));
  }
}


/** Prix d’achat masqués : rôles sans accès aux coûts, et rôles personnalisés sans la permission « prix et coûts ». */
export async function hidesPurchaseCosts(db: any, user: { role: string; permissions?: string[]; companyId: number | null }) {
  if (["agent", "cashier", "storekeeper"].includes(user.role)) return true;
  // Vendeur (y compris gérant de dépôt) : prix d’achat visibles seulement si l’administrateur l’autorise.
  if (user.role === "seller") {
    const row = (await db.select({ allowed: saleSettings.sellerCanEditPurchasePrice }).from(saleSettings).where(companyScope(saleSettings.companyId, user.companyId)).limit(1))[0];
    return !row?.allowed;
  }
  return user.role === "custom" && !can(user.role, "catalog.price", user.permissions);
}
