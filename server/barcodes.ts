import { TRPCError } from "@trpc/server";
import { and, eq, ne, or, sql } from "drizzle-orm";
import { productPackagings, products } from "../drizzle/schema";
import { barcodeKey, internalEan13, normalizeBarcode } from "@shared/packaging";
import { companyScope } from "./companyScope";

/** Code-barres nettoyé, ou erreur claire en français. */
export function checkedBarcode(value: string | null | undefined) {
  try {
    return normalizeBarcode(value);
  } catch (error) {
    throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Code-barres invalide." });
  }
}

/**
 * Un code-barres désigne un seul article dans l'entreprise : ni un autre produit (code ou référence),
 * ni un autre conditionnement. `except` : ce qui porte déjà ce code et peut le garder.
 */
export async function assertBarcodeAvailable(db: any, companyId: number | null, code: string, except: { productId?: number; packagingIds?: number[] } = {}) {
  const key = barcodeKey(code);
  const productConditions = [companyScope(products.companyId, companyId), or(sql`upper(${products.barcode}) = ${key}`, sql`upper(${products.reference}) = ${key}`)];
  if (except.productId) productConditions.push(ne(products.id, except.productId));
  const [product] = await db.select({ id: products.id, name: products.name }).from(products).where(and(...productConditions)).limit(1);
  if (product) throw new TRPCError({ code: "CONFLICT", message: `Le code ${code} est déjà celui du produit « ${product.name} ».` });
  const packagingRows = await db.select({ id: productPackagings.id, name: productPackagings.name, productId: productPackagings.productId }).from(productPackagings).where(and(companyScope(productPackagings.companyId, companyId), sql`upper(${productPackagings.barcode}) = ${key}`));
  const other = packagingRows.find((row: { id: number }) => !except.packagingIds?.includes(row.id));
  if (other) {
    const [owner] = await db.select({ name: products.name }).from(products).where(eq(products.id, other.productId)).limit(1);
    throw new TRPCError({ code: "CONFLICT", message: `Le code ${code} est déjà celui du conditionnement « ${other.name} » de « ${owner?.name ?? "un autre produit"} ».` });
  }
}

/** Code EAN-13 interne (préfixe 2) encore libre dans l'entreprise. */
export async function generateFreeBarcode(db: any, companyId: number | null) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = internalEan13(Math.floor(Math.random() * 100_000_000_000));
    try {
      await assertBarcodeAvailable(db, companyId, code);
      return code;
    } catch (error) {
      if (!(error instanceof TRPCError) || error.code !== "CONFLICT") throw error;
    }
  }
  throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Impossible de générer un code libre. Réessayez." });
}
