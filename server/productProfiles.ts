import { TRPCError } from "@trpc/server";
import { and, eq, inArray, or } from "drizzle-orm";
import { productCategories, products } from "../drizzle/schema";
import { attributeSummary, isStockless, normalizeProductAttributes, type CategoryAttribute, type ProductAttributes } from "@shared/productTypes";
import { companyScope } from "./companyScope";

type Db = any;

/** Produits sans stock (services) parmi ceux d'une vente, d'un retour ou d'un document. */
export async function stocklessProductIds(tx: Db, companyId: number | null, productIds: number[]): Promise<Set<number>> {
  if (!productIds.length) return new Set();
  const rows = await tx.select({ id: products.id }).from(products).where(and(inArray(products.id, Array.from(new Set(productIds))), companyScope(products.companyId, companyId), or(eq(products.productType, "service"), eq(products.soldByRecipe, true))));
  return new Set(rows.map((row: { id: number }) => row.id));
}

/** Refuse un mouvement de stock (entrée, transfert, inventaire, achat) sur un service. */
export function assertStockTracked(product: { name: string; productType?: string | null; soldByRecipe?: boolean | null }, action = "ce mouvement") {
  if (product.soldByRecipe) throw new TRPCError({ code: "BAD_REQUEST", message: `« ${product.name} » est vendu selon sa recette : il n'a pas de stock propre (ce sont ses ingrédients qui sortent à la vente), ${action} est impossible.` });
  if (isStockless(product)) throw new TRPCError({ code: "BAD_REQUEST", message: `« ${product.name} » est un service : il n'a pas de stock, ${action} est impossible.` });
}

/** Caractéristiques définies sur une catégorie (vide si aucune). */
export async function categoryAttributes(tx: Db, companyId: number | null, categoryId: number | null | undefined): Promise<CategoryAttribute[]> {
  if (!categoryId) return [];
  const row = (await tx.select({ attributes: productCategories.attributes }).from(productCategories).where(and(eq(productCategories.id, categoryId), companyScope(productCategories.companyId, companyId))).limit(1))[0];
  return Array.isArray(row?.attributes) ? row.attributes : [];
}

/** Valide les caractéristiques saisies sur la fiche produit selon sa catégorie. */
export async function validatedProductAttributes(tx: Db, companyId: number | null, categoryId: number | null | undefined, values: ProductAttributes | undefined): Promise<ProductAttributes | null> {
  const definitions = await categoryAttributes(tx, companyId, categoryId);
  try {
    const normalized = normalizeProductAttributes(definitions, values);
    return Object.keys(normalized).length ? normalized : null;
  } catch (error) {
    throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Caractéristiques invalides." });
  }
}

/** Texte figé sur la ligne de vente : caractéristiques marquées « sur la facture ». */
export async function saleLineDetails(tx: Db, companyId: number | null, productRows: Array<{ id: number; categoryId?: number | null; attributes?: unknown }>): Promise<Map<number, string | null>> {
  const categoryIds = Array.from(new Set(productRows.map(row => row.categoryId).filter((id): id is number => typeof id === "number")));
  const categories = categoryIds.length ? await tx.select({ id: productCategories.id, attributes: productCategories.attributes }).from(productCategories).where(and(inArray(productCategories.id, categoryIds), companyScope(productCategories.companyId, companyId))) : [];
  const details = new Map<number, string | null>();
  for (const row of productRows) {
    const definitions = categories.find((category: { id: number }) => category.id === row.categoryId)?.attributes as CategoryAttribute[] | null | undefined;
    const summary = attributeSummary(definitions, row.attributes as ProductAttributes | null, { invoiceOnly: true });
    details.set(row.id, summary ? summary.slice(0, 500) : null);
  }
  return details;
}
