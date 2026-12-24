import { TRPCError } from "@trpc/server";
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, productPackagings, products } from "../../drizzle/schema";
import { MAX_BARCODE_LENGTH, MAX_PACKAGINGS_PER_PRODUCT, MAX_UNITS_PER_PACKAGE, validatePackagings } from "@shared/packaging";
import { assertBarcodeAvailable, checkedBarcode, generateFreeBarcode } from "../barcodes";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { MAX_CENTS } from "../numericLimits";
import { permissionProcedure, router } from "../_core/trpc";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

const price = z.number().int().min(0).max(MAX_CENTS).nullable();
const packagingInput = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(1).max(60),
  unitsPerPackage: z.number().int().min(2).max(MAX_UNITS_PER_PACKAGE),
  barcode: z.string().max(MAX_BARCODE_LENGTH).nullable().optional(),
  retailPriceCents: price,
  wholesalePriceCents: price,
  purchasePriceCents: price,
  sellable: z.boolean().default(true),
});

/** Conditionnements d'un produit : carton, pack, palette… et code-barres internes. */
export const packagingsRouter = router({
  /** Remplace la liste des conditionnements du produit (ajouts, modifications, suppressions). */
  save: permissionProcedure("catalog.manage").input(z.object({ productId: z.number().int().positive(), packagings: z.array(packagingInput).max(MAX_PACKAGINGS_PER_PRODUCT) })).mutation(async ({ ctx, input }) => {
    if (ctx.user.role === "seller") throw new TRPCError({ code: "FORBIDDEN", message: "Les conditionnements sont gérés par un responsable." });
    try { validatePackagings(input.packagings); } catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Conditionnements invalides." }); }
    const db = await requireDb();
    const [product] = await db.select({ id: products.id, name: products.name, productType: products.productType }).from(products).where(and(eq(products.id, input.productId), companyScope(products.companyId, ctx.user.companyId))).limit(1);
    if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Produit introuvable." });
    if (product.productType === "service" && input.packagings.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Un service n’a pas de conditionnement." });
    if (product.productType === "serial" && input.packagings.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Un produit à numéros de série se vend à l’unité : chaque appareil a son numéro." });
    const existing = await db.select({ id: productPackagings.id }).from(productPackagings).where(and(companyScope(productPackagings.companyId, ctx.user.companyId), eq(productPackagings.productId, product.id)));
    const ownIds = existing.map(row => row.id);
    if (input.packagings.some(item => item.id && !ownIds.includes(item.id))) throw new TRPCError({ code: "BAD_REQUEST", message: "Un conditionnement n’appartient pas à ce produit." });
    const rows = input.packagings.map((item, index) => ({ ...item, barcode: checkedBarcode(item.barcode), sortOrder: index }));
    await db.transaction(async tx => {
      for (const row of rows) if (row.barcode) await assertBarcodeAvailable(tx, ctx.user.companyId, row.barcode, { packagingIds: ownIds });
      const keptIds = rows.map(row => row.id).filter((id): id is number => id != null);
      await tx.delete(productPackagings).where(and(companyScope(productPackagings.companyId, ctx.user.companyId), eq(productPackagings.productId, product.id), ...(keptIds.length ? [notInArray(productPackagings.id, keptIds)] : [])));
      // Codes libérés d'abord : deux conditionnements du produit peuvent échanger leurs codes.
      if (keptIds.length) await tx.update(productPackagings).set({ barcode: null }).where(and(companyScope(productPackagings.companyId, ctx.user.companyId), inArray(productPackagings.id, keptIds)));
      for (const row of rows) {
        const values = { name: row.name, unitsPerPackage: row.unitsPerPackage, barcode: row.barcode, retailPriceCents: row.retailPriceCents, wholesalePriceCents: row.wholesalePriceCents, purchasePriceCents: row.purchasePriceCents, sellable: row.sellable, sortOrder: row.sortOrder };
        if (row.id) await tx.update(productPackagings).set(values).where(and(eq(productPackagings.id, row.id), companyScope(productPackagings.companyId, ctx.user.companyId)));
        else await tx.insert(productPackagings).values({ ...values, companyId: ctx.user.companyId, productId: product.id });
      }
      await tx.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Modification", entityType: "Produit", entityId: String(product.id), detail: `Conditionnements de ${product.name} : ${rows.length ? rows.map(row => `${row.name} (${row.unitsPerPackage})`).join(", ") : "aucun"}` });
    });
    return { success: true, count: rows.length };
  }),
  /** Code EAN-13 interne libre, à imprimer sur une étiquette (préfixe 2 réservé au magasin). */
  generateBarcode: permissionProcedure("catalog.manage").mutation(async ({ ctx }) => ({ code: await generateFreeBarcode(await requireDb(), ctx.user.companyId) })),
  /** Attribue un code interne à tous les produits stockés qui n'en ont pas (avant une campagne d'étiquetage). */
  fillMissingBarcodes: permissionProcedure("catalog.manage").input(z.object({ productIds: z.array(z.number().int().positive()).min(1).max(500) })).mutation(async ({ ctx, input }) => {
    if (ctx.user.role === "seller") throw new TRPCError({ code: "FORBIDDEN", message: "Action réservée à un responsable." });
    const db = await requireDb();
    const rows = await db.select({ id: products.id, barcode: products.barcode }).from(products).where(and(companyScope(products.companyId, ctx.user.companyId), inArray(products.id, input.productIds)));
    let created = 0;
    for (const row of rows) {
      if (row.barcode) continue;
      const code = await generateFreeBarcode(db, ctx.user.companyId);
      await db.update(products).set({ barcode: code }).where(and(eq(products.id, row.id), companyScope(products.companyId, ctx.user.companyId)));
      created += 1;
    }
    if (created) await db.insert(auditLogs).values({ companyId: ctx.user.companyId, actorUserId: ctx.user.id, action: "Modification", entityType: "Produit", entityId: "codes-barres", detail: `${created} code(s)-barres interne(s) attribué(s)` });
    return { created };
  }),
});
