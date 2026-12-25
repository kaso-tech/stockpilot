import { formatQuantity } from "./quantity";
/**
 * Profils de produit : ce que l'application suit pour chaque article.
 * - standard : stock en quantité (comportement historique) ;
 * - lot : lot et date de péremption obligatoires à l'entrée, sortie du lot qui périme en premier ;
 * - serial : un numéro de série par unité (IMEI…), suivi de la réception à la vente et à la garantie ;
 * - service : vendu sans stock (installation, livraison, réparation…).
 */
export const PRODUCT_TYPES = ["standard", "lot", "serial", "service"] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];
/** Profils activables dans Paramètres (le profil standard est toujours disponible). */
export const OPTIONAL_PRODUCT_TYPES = ["lot", "serial", "service"] as const satisfies readonly ProductType[];
export type OptionalProductType = (typeof OPTIONAL_PRODUCT_TYPES)[number];

export const PRODUCT_TYPE_LABELS: Record<ProductType, { label: string; description: string; examples: string }> = {
  standard: { label: "Simple", description: "Stock suivi en quantité.", examples: "Quincaillerie, papeterie, accessoires" },
  lot: { label: "Lot et péremption", description: "Numéro de lot et date de péremption saisis à chaque entrée ; le lot qui périme en premier sort en premier.", examples: "Alimentaire, pharmacie, cosmétique" },
  serial: { label: "Numéro de série", description: "Chaque unité a son numéro (IMEI, numéro de série) saisi ou scanné à l'entrée ; la vente indique l'unité vendue et sa garantie.", examples: "Téléphones, ordinateurs, électroménager, motos" },
  service: { label: "Service", description: "Se vend sans stock : aucune quantité, aucun inventaire.", examples: "Installation, livraison, réparation" },
};

/** Quantité « illimitée » prêtée à un service côté vente, pour ne jamais bloquer le panier. */
export const SERVICE_SELLABLE_QUANTITY = 1_000_000;

export function isProductType(value: unknown): value is ProductType {
  return typeof value === "string" && (PRODUCT_TYPES as readonly string[]).includes(value);
}

export function productTypeOf(product: { productType?: string | null }): ProductType {
  return isProductType(product.productType) ? product.productType : "standard";
}

/**
 * Sans stock propre : un service (il ne sort pas, ne rentre pas, n'est pas inventorié), ou un produit
 * vendu selon sa recette (plat, menu) dont ce sont les ingrédients qui sortent à la vente.
 */
export function isStockless(product: { productType?: string | null; soldByRecipe?: boolean | null }): boolean {
  return productTypeOf(product) === "service" || Boolean(product.soldByRecipe);
}

/**
 * Copie du produit utilisable par les écrans de vente : un service a toujours de la disponibilité, un produit
 * vendu selon sa recette dispose de ce que permettent ses ingrédients, les unités périmées ne se vendent pas.
 */
export function withSellableStock<T extends { productType?: string | null; soldByRecipe?: boolean | null; recipeAvailable?: number | null; quantity: number; minimumQuantity?: number; expiredQuantity?: number }>(product: T): T {
  if (product.soldByRecipe) return { ...product, quantity: Math.max(0, product.recipeAvailable ?? 0), minimumQuantity: 0 };
  if (isStockless(product)) return { ...product, quantity: SERVICE_SELLABLE_QUANTITY, minimumQuantity: 0 };
  return product.expiredQuantity ? { ...product, quantity: Math.max(0, product.quantity - product.expiredQuantity) } : product;
}

/** Libellé de stock affiché dans les listes (« 12 pièces » ou « Service »). */
export function stockLabel(product: { productType?: string | null; soldByRecipe?: boolean | null; quantity: number; unit?: string | null }): string {
  if (product.soldByRecipe) return `${formatQuantity(product.quantity)} possible(s) · recette`;
  return isStockless(product) ? "Service" : `${formatQuantity(product.quantity)}${product.unit ? ` ${product.unit}` : ""}`;
}

/** Réglage entreprise « Types de produits » stocké sous la forme « lot,service ». */
export function parseEnabledProductTypes(value: string | null | undefined): OptionalProductType[] {
  const items = (value ?? "").split(",").map(item => item.trim());
  return OPTIONAL_PRODUCT_TYPES.filter(type => items.includes(type));
}

export function serializeEnabledProductTypes(types: readonly string[]): string {
  return OPTIONAL_PRODUCT_TYPES.filter(type => types.includes(type)).join(",");
}

/** Profils proposés dans la fiche produit : standard + profils activés + profil actuel du produit. */
export function availableProductTypes(enabled: readonly OptionalProductType[], current?: ProductType): ProductType[] {
  return PRODUCT_TYPES.filter(type => type === "standard" || enabled.includes(type as OptionalProductType) || type === current);
}

// ── Caractéristiques par catégorie ────────────────────────────────────────

export const ATTRIBUTE_TYPES = ["text", "number", "list"] as const;
export type AttributeType = (typeof ATTRIBUTE_TYPES)[number];
export const ATTRIBUTE_TYPE_LABELS: Record<AttributeType, string> = { text: "Texte", number: "Nombre", list: "Liste de choix" };

export type CategoryAttribute = {
  /** Identifiant stable (les valeurs des produits y sont rattachées, même si le libellé change). */
  id: string;
  label: string;
  type: AttributeType;
  /** Choix proposés pour le type « list ». */
  options?: string[];
  required?: boolean;
  /** Imprimée sous le nom du produit sur les factures, devis et tickets. */
  showOnInvoice?: boolean;
};

export type ProductAttributes = Record<string, string>;

export const MAX_CATEGORY_ATTRIBUTES = 20;

/** Nettoie la définition saisie (libellés, options, doublons) ; lève une erreur lisible si elle est invalide. */
export function normalizeCategoryAttributes(attributes: readonly CategoryAttribute[]): CategoryAttribute[] {
  if (attributes.length > MAX_CATEGORY_ATTRIBUTES) throw new Error(`${MAX_CATEGORY_ATTRIBUTES} caractéristiques au maximum par catégorie.`);
  const seenLabels = new Set<string>();
  const seenIds = new Set<string>();
  return attributes.map(attribute => {
    const label = attribute.label.trim().replace(/\s+/g, " ");
    if (label.length < 1 || label.length > 60) throw new Error("Chaque caractéristique doit avoir un nom de 1 à 60 caractères.");
    const key = label.toLocaleLowerCase("fr");
    if (seenLabels.has(key)) throw new Error(`La caractéristique « ${label} » est en double.`);
    seenLabels.add(key);
    const id = attribute.id.trim();
    if (!/^[a-z0-9_-]{1,40}$/.test(id) || seenIds.has(id)) throw new Error("Identifiant de caractéristique invalide.");
    seenIds.add(id);
    const options = attribute.type === "list" ? Array.from(new Set((attribute.options ?? []).map(option => option.trim()).filter(Boolean))).slice(0, 50) : undefined;
    if (attribute.type === "list" && !options?.length) throw new Error(`Ajoutez au moins un choix à la liste « ${label} ».`);
    if (options?.some(option => option.length > 60)) throw new Error("Chaque choix doit faire 60 caractères au maximum.");
    return { id, label, type: attribute.type, ...(options ? { options } : {}), required: Boolean(attribute.required), showOnInvoice: Boolean(attribute.showOnInvoice) };
  });
}

/** Garde les valeurs des caractéristiques de la catégorie, vérifie les obligatoires, les nombres et les listes. */
export function normalizeProductAttributes(definitions: readonly CategoryAttribute[], values: ProductAttributes | null | undefined): ProductAttributes {
  const result: ProductAttributes = {};
  for (const definition of definitions) {
    const value = (values?.[definition.id] ?? "").trim();
    if (!value) {
      if (definition.required) throw new Error(`La caractéristique « ${definition.label} » est obligatoire.`);
      continue;
    }
    if (value.length > 200) throw new Error(`« ${definition.label} » : 200 caractères au maximum.`);
    if (definition.type === "number" && !Number.isFinite(Number(value.replace(",", ".")))) throw new Error(`« ${definition.label} » doit être un nombre.`);
    if (definition.type === "list" && !(definition.options ?? []).includes(value)) throw new Error(`« ${definition.label} » : choisissez une valeur de la liste.`);
    result[definition.id] = value;
  }
  return result;
}

/** « Marque : Samsung · Mémoire : 128 Go » — seulement les caractéristiques renseignées. */
export function attributeSummary(definitions: readonly CategoryAttribute[] | null | undefined, values: ProductAttributes | null | undefined, options: { invoiceOnly?: boolean } = {}): string {
  if (!definitions?.length || !values) return "";
  return definitions
    .filter(definition => (!options.invoiceOnly || definition.showOnInvoice) && values[definition.id]?.trim())
    .map(definition => `${definition.label} : ${values[definition.id].trim()}`)
    .join(" · ");
}

/** Texte recherchable (valeurs seules) pour les filtres du catalogue. */
export function attributeSearchText(values: ProductAttributes | null | undefined): string {
  return values ? Object.values(values).join(" ") : "";
}

/** Lots sortis pour une ligne de vente, figés sur la vente (traçabilité et rappel de lot). */
export type SoldLot = { lotNumber: string; expiryDate: string | null; quantity: number };

export function parseSoldLots(value: string | null | undefined): SoldLot[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter(lot => lot && typeof lot.lotNumber === "string" && Number.isFinite(lot.quantity)).map(lot => ({ lotNumber: lot.lotNumber, expiryDate: typeof lot.expiryDate === "string" ? lot.expiryDate : null, quantity: Number(lot.quantity) })) : [];
  } catch {
    return [];
  }
}

export function serializeSoldLots(lots: ReadonlyArray<{ lotNumber: string; expiryDate: string | null; quantity: number }>): string | null {
  return lots.length ? JSON.stringify(lots.map(lot => ({ lotNumber: lot.lotNumber, expiryDate: lot.expiryDate, quantity: lot.quantity }))) : null;
}

/** Ligne imprimée sous l'article (facture, ticket) : « Lot LP-2027-A (exp. 30/06/2027) · Lot B ×2 ». */
export function soldLotsLabel(value: string | null | undefined): string | null {
  const lots = parseSoldLots(value);
  if (!lots.length) return null;
  const date = (iso: string | null) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? ` (exp. ${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)})` : "");
  return lots.map(lot => `Lot ${lot.lotNumber}${date(lot.expiryDate)}${lots.length > 1 ? ` ×${lot.quantity}` : ""}`).join(" · ");
}
