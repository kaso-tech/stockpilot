/**
 * Conditionnements (carton de 24, pack de 6…) et codes-barres.
 *
 * Le stock reste toujours compté en unités de base (la pièce, la bouteille…) : un conditionnement
 * n'est qu'un multiple avec son propre nom, son code-barres et ses prix. Une ligne vendue « 2 cartons
 * de 24 » sort 48 unités du stock.
 */
import { formatQuantity, roundQty } from "./quantity";

export const MAX_PACKAGINGS_PER_PRODUCT = 6;
export const MAX_UNITS_PER_PACKAGE = 100_000;
export const MAX_BARCODE_LENGTH = 80;

export type PackagingLike = { id?: number; name: string; unitsPerPackage: number };

/** Code-barres comparable : espaces retirés, majuscules (les douchettes renvoient parfois des minuscules). */
export function barcodeKey(value: string) {
  return value.replace(/\s+/g, "").toUpperCase();
}

/** Nettoie et valide un code-barres saisi ; null si vide. */
export function normalizeBarcode(value: string | null | undefined): string | null {
  const code = (value ?? "").replace(/\s+/g, "");
  if (!code) return null;
  if (code.length > MAX_BARCODE_LENGTH) throw new Error(`Un code-barres ne peut pas dépasser ${MAX_BARCODE_LENGTH} caractères.`);
  if (!/^[\x21-\x7E]+$/.test(code)) throw new Error("Le code-barres contient des caractères non imprimables.");
  if (/^\d{13}$/.test(code) && !isValidEan13(code)) throw new Error(`Le code EAN-13 ${code} est invalide (chiffre de contrôle incorrect).`);
  return code;
}

/** Chiffre de contrôle EAN-13 pour les 12 premiers chiffres. */
export function ean13CheckDigit(first12: string) {
  if (!/^\d{12}$/.test(first12)) throw new Error("12 chiffres attendus.");
  const sum = first12.split("").reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3), 0);
  return String((10 - (sum % 10)) % 10);
}

export function isValidEan13(code: string) {
  return /^\d{13}$/.test(code) && ean13CheckDigit(code.slice(0, 12)) === code[12];
}

/**
 * Code EAN-13 interne (préfixe 2, réservé à l'usage en magasin : il ne peut pas entrer en collision
 * avec un code fabricant). `seed` : 11 chiffres maximum.
 */
export function internalEan13(seed: number) {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 99_999_999_999) throw new Error("Graine de code invalide.");
  const first12 = `2${String(seed).padStart(11, "0")}`;
  return first12 + ean13CheckDigit(first12);
}

/** Pluriel français simple d'un nom de conditionnement ou d'unité (« carton » → « cartons »). */
export function plural(word: string, count: number) {
  if (Math.abs(count) < 2 || !word) return word;
  const parts = word.split(" ");
  const first = parts[0]!;
  // Symboles d'unité (kg, m, L…) : invariables.
  if (/[sxz]$/i.test(first) || /^(kg|g|mg|l|ml|cl|dl|m|cm|mm|km|m²|m³|m2|m3|t|ha)$/i.test(first)) return word;
  if (/(au|eau|eu)$/i.test(first)) parts[0] = `${first}x`;
  else if (/al$/i.test(first) && first.length > 3) parts[0] = `${first.slice(0, -2)}aux`;
  else parts[0] = `${first}s`;
  return parts.join(" ");
}

/** Libellé d'un conditionnement : « Carton de 24 pièces ». */
export function packagingLabel(packaging: PackagingLike, unit: string) {
  return `${packaging.name} de ${packaging.unitsPerPackage} ${plural(unit, packaging.unitsPerPackage)}`;
}

/**
 * Décompose une quantité en unités de base selon les conditionnements, du plus grand au plus petit :
 * 293 pièces avec un carton de 24 → [{ carton, 12 }, { pièce, 5 }].
 */
export function stockBreakdown(quantity: number, packagings: PackagingLike[], unit: string) {
  const parts: Array<{ label: string; count: number }> = [];
  let rest = roundQty(Math.max(0, quantity));
  const sorted = [...packagings].filter(item => item.unitsPerPackage > 1).sort((a, b) => b.unitsPerPackage - a.unitsPerPackage);
  for (const packaging of sorted) {
    const count = Math.floor(rest / packaging.unitsPerPackage);
    if (count > 0) { parts.push({ label: plural(packaging.name.toLowerCase(), count), count }); rest = roundQty(rest - count * packaging.unitsPerPackage); }
  }
  if (rest > 0 || parts.length === 0) parts.push({ label: plural(unit, rest), count: rest });
  return parts;
}

/** « 12 cartons + 5 pièces » ; renvoie null si aucun conditionnement ne s'applique (stock affiché tel quel). */
export function stockBreakdownLabel(quantity: number, packagings: PackagingLike[], unit: string) {
  if (!packagings.some(item => item.unitsPerPackage > 1) || quantity <= 0) return null;
  const parts = stockBreakdown(quantity, packagings, unit);
  if (parts.length === 1 && parts[0]!.label === plural(unit, quantity)) return null;
  return parts.map(part => `${formatQuantity(part.count)} ${part.label}`).join(" + ");
}

/** Ligne vendue ou commandée : quantité et prix affichés dans le conditionnement choisi. */
export type PackagedLine = { quantity: number; unitPriceCents: number; packagingName?: string | null; unitsPerPackage?: number | null; packagePriceCents?: number | null };

export function isPackagedLine(line: PackagedLine): line is PackagedLine & { packagingName: string; unitsPerPackage: number; packagePriceCents: number } {
  return Boolean(line.packagingName && line.unitsPerPackage && line.unitsPerPackage > 1 && line.packagePriceCents != null);
}

/** Quantité et prix à imprimer : « 2 cartons (48 pièces) » au prix du carton, sinon la quantité en unités. */
export function displayLine(line: PackagedLine, unit = "unité") {
  if (!isPackagedLine(line)) return { quantity: line.quantity, quantityLabel: formatQuantity(line.quantity), unitPriceCents: line.unitPriceCents, packagingNote: null as string | null };
  const packs = roundQty(line.quantity / line.unitsPerPackage);
  const whole = Number.isInteger(packs);
  return {
    quantity: whole ? packs : line.quantity,
    quantityLabel: whole ? `${packs} ${plural(line.packagingName.toLowerCase(), packs)}` : formatQuantity(line.quantity),
    unitPriceCents: whole ? line.packagePriceCents : line.unitPriceCents,
    packagingNote: `${line.packagingName} de ${line.unitsPerPackage} ${plural(unit, line.unitsPerPackage)} · ${formatQuantity(line.quantity)} ${plural(unit, line.quantity)}`,
  };
}

/** Prix d'un conditionnement : prix propre s'il est défini, sinon prix unitaire × nombre d'unités. */
export function packagePrice(own: number | null | undefined, unitPriceCents: number, unitsPerPackage: number) {
  return own ?? unitPriceCents * unitsPerPackage;
}

/** Valide une liste de conditionnements saisie sur la fiche produit. */
export function validatePackagings(list: Array<{ name: string; unitsPerPackage: number; barcode?: string | null }>) {
  if (list.length > MAX_PACKAGINGS_PER_PRODUCT) throw new Error(`${MAX_PACKAGINGS_PER_PRODUCT} conditionnements au maximum par produit.`);
  const names = new Set<string>();
  const sizes = new Set<number>();
  const codes = new Set<string>();
  for (const item of list) {
    const name = item.name.trim();
    if (!name) throw new Error("Donnez un nom à chaque conditionnement (Carton, Pack…).");
    if (!Number.isInteger(item.unitsPerPackage) || item.unitsPerPackage < 2 || item.unitsPerPackage > MAX_UNITS_PER_PACKAGE) throw new Error(`« ${name} » doit contenir entre 2 et ${MAX_UNITS_PER_PACKAGE} unités.`);
    const key = name.toLowerCase();
    if (names.has(key)) throw new Error(`Le conditionnement « ${name} » apparaît deux fois.`);
    if (sizes.has(item.unitsPerPackage)) throw new Error(`Deux conditionnements contiennent ${item.unitsPerPackage} unités : gardez-en un seul.`);
    names.add(key); sizes.add(item.unitsPerPackage);
    const code = normalizeBarcode(item.barcode);
    if (code) { if (codes.has(barcodeKey(code))) throw new Error(`Le code-barres ${code} est utilisé deux fois.`); codes.add(barcodeKey(code)); }
  }
}

/** Prix d'un conditionnement (détail, gros, achat) : les siens s'ils sont définis, sinon prix unitaires × unités. */
export function packagingPrices(
  packaging: { unitsPerPackage: number; retailPriceCents?: number | null; wholesalePriceCents?: number | null; purchasePriceCents?: number | null },
  product: { retailPriceCents: number; wholesalePriceCents: number; purchasePriceCents: number },
) {
  return {
    retailPriceCents: packagePrice(packaging.retailPriceCents, product.retailPriceCents, packaging.unitsPerPackage),
    wholesalePriceCents: packagePrice(packaging.wholesalePriceCents, product.wholesalePriceCents, packaging.unitsPerPackage),
    purchasePriceCents: packagePrice(packaging.purchasePriceCents, product.purchasePriceCents, packaging.unitsPerPackage),
  };
}

/**
 * Article désigné par un code scanné ou saisi : code d'un conditionnement (le carton), code-barres
 * du produit ou sa référence. Insensible à la casse et aux espaces.
 */
export function resolveCatalogCode<P extends { reference: string; barcode?: string | null; packagings?: Array<{ barcode: string | null }> }>(catalog: P[], code: string): { product: P; packaging: NonNullable<P["packagings"]>[number] | null } | null {
  const key = barcodeKey(code);
  if (!key) return null;
  for (const product of catalog) {
    const packaging = product.packagings?.find(item => item.barcode && barcodeKey(item.barcode) === key);
    if (packaging) return { product, packaging };
  }
  const product = catalog.find(item => item.barcode && barcodeKey(item.barcode) === key) ?? catalog.find(item => barcodeKey(item.reference) === key);
  return product ? { product, packaging: null } : null;
}
