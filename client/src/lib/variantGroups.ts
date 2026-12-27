import type { VariantAxis } from "@shared/variants";

type Groupable = { id: number; modelId?: number | null; modelName?: string | null; modelAxes?: VariantAxis[] | null; quantity: number; retailPriceCents: number };

export type CatalogEntry<T extends Groupable> =
  | { kind: "product"; key: string; product: T }
  | { kind: "model"; key: string; modelId: number; name: string; axes: VariantAxis[]; variants: T[] };

/** Regroupe les variantes sous leur modèle, à la place de la première variante rencontrée (l'ordre est conservé). */
export function groupCatalog<T extends Groupable>(products: readonly T[]): CatalogEntry<T>[] {
  const entries: CatalogEntry<T>[] = [];
  const models = new Map<number, Extract<CatalogEntry<T>, { kind: "model" }>>();
  for (const product of products) {
    if (!product.modelId || !product.modelAxes) { entries.push({ kind: "product", key: `p${product.id}`, product }); continue; }
    let entry = models.get(product.modelId);
    if (!entry) {
      entry = { kind: "model", key: `m${product.modelId}`, modelId: product.modelId, name: product.modelName ?? "Modèle", axes: product.modelAxes, variants: [] };
      models.set(product.modelId, entry);
      entries.push(entry);
    }
    entry.variants.push(product);
  }
  // Variantes dans l'ordre des axes (S, M, L… puis Noir, Blanc…), pas par ordre alphabétique.
  for (const entry of models.values()) {
    const rank = (product: T) => entry.axes.reduce((score, axis) => score * 100 + Math.max(0, axis.values.indexOf((product as { variantValues?: Record<string, string> | null }).variantValues?.[axis.id] ?? "")), 0);
    entry.variants.sort((left, right) => rank(left) - rank(right));
  }
  return entries;
}

/**
 * Résultats de recherche : une variante trouvée seule s'affiche telle quelle (« T-shirt rouge M ») ;
 * plusieurs variantes du même modèle (« T-shirt col V ») sont regroupées pour ouvrir la grille Taille × Couleur.
 */
export function groupSearchResults<T extends Groupable>(products: readonly T[]): CatalogEntry<T>[] {
  const perModel = new Map<number, number>();
  for (const product of products) if (product.modelId && product.modelAxes) perModel.set(product.modelId, (perModel.get(product.modelId) ?? 0) + 1);
  const grouped = groupCatalog(products.filter(product => product.modelId && (perModel.get(product.modelId) ?? 0) > 1));
  const byModel = new Map(grouped.map(entry => [entry.kind === "model" ? entry.modelId : -1, entry]));
  const entries: CatalogEntry<T>[] = [];
  const placed = new Set<number>();
  for (const product of products) {
    const entry = product.modelId ? byModel.get(product.modelId) : undefined;
    if (!entry) { entries.push({ kind: "product", key: `p${product.id}`, product }); continue; }
    if (placed.has(product.modelId!)) continue;
    placed.add(product.modelId!);
    entries.push(entry);
  }
  return entries;
}

/** « 4 500 F » ou « 4 500 – 6 000 F » selon les prix des variantes. */
export function priceRange<T extends { retailPriceCents: number }>(variants: readonly T[]): { min: number; max: number } {
  const prices = variants.map(variant => variant.retailPriceCents);
  return { min: Math.min(...prices), max: Math.max(...prices) };
}

export const totalQuantity = <T extends { quantity: number }>(variants: readonly T[]) => variants.reduce((sum, variant) => sum + Math.max(0, variant.quantity), 0);
