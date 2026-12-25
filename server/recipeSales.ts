/**
 * Produits vendus selon leur recette (plats, menus, paniers garnis) : pas de stock propre, ce sont les
 * ingrédients qui sortent du stock à l'encaissement, et qui reviennent si la vente est retournée avec
 * remise en stock.
 */
import { TRPCError } from "@trpc/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { products, recipeItems, recipes, saleRecipeConsumptions, stockMovements, warehouseStocks } from "../drizzle/schema";
import { productionCost, producibleQuantity, scaledQuantity } from "@shared/production";
import { formatQuantity, roundQty, toQty } from "@shared/quantity";
import { companyScope } from "./companyScope";
import { creditLot, creditWarehouseStock, debitWarehouseStock } from "./warehouseStock";

type Tx = any;
type Actor = { id: number; companyId: number | null };
type SoldLot = { lotNumber: string; expiryDate: string | null; quantity: number; unitCostCents: number };
export type SaleRecipe = {
  recipeId: number; productId: number; yieldQuantity: number; extraCostCents: number;
  items: Array<{ productId: number; quantity: number; decimalQuantities: boolean; name: string; unit: string; purchasePriceCents: number }>;
};

/** Recettes « déduites à la vente » actives des produits donnés. */
export async function saleRecipesFor(tx: Tx, companyId: number | null, productIds: number[]): Promise<Map<number, SaleRecipe>> {
  const ids = Array.from(new Set(productIds));
  if (!ids.length) return new Map();
  const rows = await tx.select({ id: recipes.id, productId: recipes.productId, yieldQuantity: recipes.yieldQuantity, extraCostCents: recipes.extraCostCents }).from(recipes)
    .where(and(companyScope(recipes.companyId, companyId), inArray(recipes.productId, ids), eq(recipes.mode, "sale"), eq(recipes.active, true)));
  if (!rows.length) return new Map();
  const items = await tx.select({ recipeId: recipeItems.recipeId, productId: recipeItems.productId, quantity: recipeItems.quantity, position: recipeItems.position, decimalQuantities: products.decimalQuantities, name: products.name, unit: products.unit, purchasePriceCents: products.purchasePriceCents })
    .from(recipeItems).innerJoin(products, eq(products.id, recipeItems.productId))
    .where(and(companyScope(recipeItems.companyId, companyId), inArray(recipeItems.recipeId, rows.map((row: { id: number }) => row.id))));
  return new Map(rows.map((row: any) => [row.productId, {
    recipeId: row.id, productId: row.productId, yieldQuantity: toQty(row.yieldQuantity), extraCostCents: Number(row.extraCostCents ?? 0),
    items: items.filter((item: any) => item.recipeId === row.id).sort((a: any, b: any) => a.position - b.position).map((item: any) => ({ productId: item.productId, quantity: toQty(item.quantity), decimalQuantities: Boolean(item.decimalQuantities), name: item.name, unit: item.unit, purchasePriceCents: Number(item.purchasePriceCents ?? 0) })),
  }]));
}

/** Quantité vendable de chaque produit-recette selon les ingrédients en stock (entrepôt, ou tous entrepôts). */
export function recipeAvailability(recipe: SaleRecipe, stockByProduct: Map<number, number>, outputDecimal = false) {
  return producibleQuantity(recipe.items, recipe.yieldQuantity, stockByProduct, outputDecimal);
}

/** Coût de revient estimé d'une unité vendue, d'après les coûts moyens de l'entrepôt (sinon les prix d'achat). */
export async function estimatedRecipeUnitCost(tx: Tx, companyId: number | null, recipe: SaleRecipe, warehouseId?: number | null) {
  const ids = recipe.items.map(item => item.productId);
  const stock = ids.length && warehouseId ? await tx.select({ productId: warehouseStocks.productId, averageCostCents: warehouseStocks.averageCostCents }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.warehouseId, warehouseId), inArray(warehouseStocks.productId, ids))) : [];
  const averages = new Map<number, number>(stock.map((row: any) => [row.productId, Number(row.averageCostCents ?? 0)]));
  return productionCost(recipe.items.map(item => ({ quantity: item.quantity, unitCostCents: (averages.get(item.productId) ?? 0) > 0 ? averages.get(item.productId)! : item.purchasePriceCents })), recipe.extraCostCents, recipe.yieldQuantity).unitCostCents;
}

/** Le prix d'achat du produit-recette suit son coût estimé : il sert au coût des lignes de vente et donc aux marges. */
export async function refreshRecipeProductCost(tx: Tx, companyId: number | null, recipe: SaleRecipe, warehouseId?: number | null) {
  const unitCostCents = await estimatedRecipeUnitCost(tx, companyId, recipe, warehouseId);
  await tx.update(products).set({ purchasePriceCents: unitCostCents }).where(and(eq(products.id, recipe.productId), companyScope(products.companyId, companyId)));
  return unitCostCents;
}

async function syncProductTotal(tx: Tx, companyId: number | null, productId: number) {
  const [total] = await tx.select({ quantity: sql<number>`coalesce(sum(${warehouseStocks.quantity}), 0)` }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, companyId), eq(warehouseStocks.productId, productId)));
  await tx.update(products).set({ quantity: toQty(total?.quantity) }).where(and(eq(products.id, productId), companyScope(products.companyId, companyId)));
}

/**
 * Encaissement : sort les ingrédients des lignes dont le produit est vendu selon sa recette.
 * À appeler une seule fois par vente (au premier encaissement), dans la transaction de la vente.
 */
export async function consumeRecipeIngredients(tx: Tx, actor: Actor, input: { saleId: number; invoiceNumber: string; warehouseId: number; warehouseName?: string; items: Array<{ id: number; productId: number; quantity: number; productName?: string | null }>; productRows: Array<{ id: number; name: string; soldByRecipe?: boolean | null }> }) {
  const recipeLines = input.items.filter(item => input.productRows.find(row => row.id === item.productId)?.soldByRecipe);
  if (!recipeLines.length) return;
  const recipesByProduct = await saleRecipesFor(tx, actor.companyId, recipeLines.map(item => item.productId));
  const touched = new Set<number>();
  for (const item of recipeLines) {
    const recipe = recipesByProduct.get(item.productId);
    const dish = input.productRows.find(row => row.id === item.productId)?.name ?? item.productName ?? "Produit";
    // Recette supprimée ou désactivée depuis : rien à sortir (le produit reste sans stock propre).
    if (!recipe) continue;
    for (const component of recipe.items) {
      const quantity = scaledQuantity(component, recipe.yieldQuantity, toQty(item.quantity));
      if (!(quantity > 0)) continue;
      const before = (await tx.select({ quantity: warehouseStocks.quantity, averageCostCents: warehouseStocks.averageCostCents }).from(warehouseStocks).where(and(companyScope(warehouseStocks.companyId, actor.companyId), eq(warehouseStocks.warehouseId, input.warehouseId), eq(warehouseStocks.productId, component.productId))).limit(1))[0];
      let debit;
      try {
        debit = await debitWarehouseStock(tx, actor.companyId, input.warehouseId, component.productId, quantity, { excludeExpired: true, label: component.name });
      } catch (error) {
        if (error instanceof TRPCError && error.message === "Stock insuffisant dans l’entrepôt source.") {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Ingrédient insuffisant pour « ${dish} » : il faut ${formatQuantity(quantity)} ${component.unit} de « ${component.name} », il en reste ${formatQuantity(toQty(before?.quantity))}${input.warehouseName ? ` dans ${input.warehouseName}` : ""}. Faites une entrée de stock ou corrigez l’inventaire.` });
        }
        throw error;
      }
      const unitCostCents = Number(before?.averageCostCents ?? 0) > 0 ? Number(before!.averageCostCents) : component.purchasePriceCents;
      await tx.insert(saleRecipeConsumptions).values({ companyId: actor.companyId!, saleId: input.saleId, saleItemId: item.id, productId: component.productId, quantity, unitCostCents, lots: debit.lotAllocations.length ? debit.lotAllocations : null });
      await tx.insert(stockMovements).values({ companyId: actor.companyId!, productId: component.productId, warehouseId: input.warehouseId, supplierId: null, type: "exit", quantity: -quantity, previousQuantity: debit.previousQuantity, resultingQuantity: debit.resultingQuantity, reason: `Vente ${input.invoiceNumber} : ${formatQuantity(toQty(item.quantity))} × ${dish}`, createdByUserId: actor.id });
      touched.add(component.productId);
    }
  }
  for (const productId of touched) await syncProductTotal(tx, actor.companyId, productId);
  // Les coûts moyens ont pu bouger : le coût estimé des prochaines ventes suit.
  for (const recipe of recipesByProduct.values()) await refreshRecipeProductCost(tx, actor.companyId, recipe, input.warehouseId);
}

/** Lots à remettre en stock pour `quantity` unités, en partant des lots sortis (les derniers sortis reviennent d'abord). */
function lotsToRestore(lots: SoldLot[] | null | undefined, alreadyReturned: number, quantity: number) {
  const result: SoldLot[] = [];
  let skip = alreadyReturned;
  let remaining = quantity;
  for (const lot of [...(lots ?? [])].reverse()) {
    if (remaining <= 0) break;
    const available = roundQty(lot.quantity - Math.min(skip, lot.quantity));
    skip = Math.max(0, roundQty(skip - lot.quantity));
    if (available <= 0) continue;
    const take = Math.min(available, remaining);
    result.push({ ...lot, quantity: take });
    remaining = roundQty(remaining - take);
  }
  return result;
}

/**
 * Retour ou remboursement : remet en stock les ingrédients sortis pour une ligne, au prorata de la quantité
 * rendue (`returnedNow` sur `itemQuantity` vendus, dont `previouslyReturned` déjà rendus).
 */
export async function restoreRecipeIngredients(tx: Tx, actor: Actor, input: { saleItemId: number; itemQuantity: number; previouslyReturned: number; returnedNow: number; warehouseId: number; reason: string }) {
  const rows = await tx.select().from(saleRecipeConsumptions).where(and(companyScope(saleRecipeConsumptions.companyId, actor.companyId), eq(saleRecipeConsumptions.saleItemId, input.saleItemId)));
  if (!rows.length) return;
  const decimals = new Map<number, boolean>((await tx.select({ id: products.id, decimalQuantities: products.decimalQuantities }).from(products).where(and(companyScope(products.companyId, actor.companyId), inArray(products.id, rows.map((row: any) => row.productId))))).map((row: any) => [row.id, Boolean(row.decimalQuantities)]));
  const completes = roundQty(input.previouslyReturned + input.returnedNow) >= roundQty(input.itemQuantity);
  for (const row of rows) {
    const consumed = toQty(row.quantity);
    const returned = toQty(row.returnedQuantity);
    const left = roundQty(consumed - returned);
    if (left <= 0) continue;
    let back = completes ? left : roundQty((consumed * input.returnedNow) / input.itemQuantity);
    if (!decimals.get(row.productId)) back = completes ? left : Math.floor(back + 1e-9);
    back = Math.min(back, left);
    if (back <= 0) continue;
    const credit = await creditWarehouseStock(tx, actor.companyId, input.warehouseId, row.productId, back, row.unitCostCents);
    for (const lot of lotsToRestore(row.lots as SoldLot[] | null, returned, back)) await creditLot(tx, actor.companyId, input.warehouseId, row.productId, lot);
    await tx.insert(stockMovements).values({ companyId: actor.companyId!, productId: row.productId, warehouseId: input.warehouseId, supplierId: null, type: "entry", quantity: back, previousQuantity: roundQty(credit.resultingQuantity - back), resultingQuantity: credit.resultingQuantity, reason: input.reason, createdByUserId: actor.id });
    await tx.update(saleRecipeConsumptions).set({ returnedQuantity: roundQty(returned + back) }).where(eq(saleRecipeConsumptions.id, row.id));
    await syncProductTotal(tx, actor.companyId, row.productId);
  }
}
