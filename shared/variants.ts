/**
 * Variantes : un « modèle » (T-shirt col V) regroupe des articles vendables (Noir / M, Blanc / L…).
 * Chaque variante est un produit à part entière (référence, code-barres, prix, stock, lots) :
 * ventes, transferts, inventaires et réceptions fonctionnent sans changement.
 */

export const MAX_VARIANT_AXES = 3;
export const MAX_AXIS_VALUES = 40;
export const MAX_VARIANTS_PER_MODEL = 200;

/** Axe de variation : « Taille » (S, M, L), « Couleur » (Noir, Blanc)… */
export type VariantAxis = { id: string; name: string; values: string[] };
/** Valeurs d'une variante, par identifiant d'axe. */
export type VariantValues = Record<string, string>;

export const AXIS_SUGGESTIONS: Array<{ name: string; values: string[] }> = [
  { name: "Taille", values: ["XS", "S", "M", "L", "XL", "XXL"] },
  { name: "Pointure", values: ["36", "37", "38", "39", "40", "41", "42", "43", "44", "45"] },
  { name: "Couleur", values: ["Noir", "Blanc", "Bleu", "Rouge", "Vert", "Gris"] },
  { name: "Contenance", values: ["250 ml", "500 ml", "1 L"] },
  { name: "Mémoire", values: ["64 Go", "128 Go", "256 Go"] },
];

const clean = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Nettoie les axes saisis : noms et valeurs obligatoires, sans doublon. Lève une erreur en français. */
export function normalizeVariantAxes(input: unknown): VariantAxis[] {
  if (!Array.isArray(input) || !input.length) throw new Error("Ajoutez au moins un axe de variation (ex. Taille).");
  if (input.length > MAX_VARIANT_AXES) throw new Error(`${MAX_VARIANT_AXES} axes de variation au maximum.`);
  const names = new Set<string>();
  const ids = new Set<string>();
  return input.map((raw: any, index) => {
    const name = clean(raw?.name, 40);
    if (!name) throw new Error(`Donnez un nom à l’axe n° ${index + 1}.`);
    if (names.has(name.toLocaleLowerCase("fr"))) throw new Error(`L’axe « ${name} » est en double.`);
    names.add(name.toLocaleLowerCase("fr"));
    const id = /^[a-z0-9]{1,24}$/.test(String(raw?.id ?? "")) && !ids.has(raw.id) ? String(raw.id) : `x${index + 1}${Math.random().toString(36).slice(2, 6)}`;
    ids.add(id);
    const seen = new Set<string>();
    const values: string[] = [];
    for (const item of Array.isArray(raw?.values) ? raw.values : []) {
      const value = clean(item, 40);
      if (!value || seen.has(value.toLocaleLowerCase("fr"))) continue;
      seen.add(value.toLocaleLowerCase("fr"));
      values.push(value);
    }
    if (!values.length) throw new Error(`Ajoutez au moins une valeur pour « ${name} ».`);
    if (values.length > MAX_AXIS_VALUES) throw new Error(`« ${name} » : ${MAX_AXIS_VALUES} valeurs au maximum.`);
    return { id, name, values };
  });
}

/** Toutes les combinaisons des axes, dans l'ordre des valeurs saisies. */
export function variantCombinations(axes: readonly VariantAxis[]): VariantValues[] {
  let result: VariantValues[] = [{}];
  for (const axis of axes) result = result.flatMap(base => axis.values.map(value => ({ ...base, [axis.id]: value })));
  return axes.length ? result : [];
}

/** Clé stable d'une combinaison (comparaison, doublons). */
export function variantKey(axes: readonly VariantAxis[], values: VariantValues | null | undefined): string {
  return axes.map(axis => (values?.[axis.id] ?? "").toLocaleLowerCase("fr")).join("|");
}

/** « Noir / M » */
export function variantLabel(axes: readonly VariantAxis[], values: VariantValues | null | undefined): string {
  return axes.map(axis => values?.[axis.id]).filter(Boolean).join(" / ");
}

/** Nom de l'article vendu : « T-shirt col V — Noir / M » (repris sur les factures et tickets). */
export function variantProductName(modelName: string, axes: readonly VariantAxis[], values: VariantValues | null | undefined): string {
  const label = variantLabel(axes, values);
  return (label ? `${modelName} — ${label}` : modelName).slice(0, 200);
}

/** Code court d'une valeur pour la référence : « Bleu marine » → « BLEUMA », « 128 Go » → « 128GO ». */
export function valueCode(value: string): string {
  const ascii = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return ascii.slice(0, 6) || "X";
}

/** Référence proposée : « TSH-V » + « NOIR » + « M » → « TSH-V-NOIR-M ». */
export function variantReference(baseReference: string, axes: readonly VariantAxis[], values: VariantValues): string {
  const base = baseReference.trim().toUpperCase().replace(/\s+/g, "-") || "VAR";
  return [base, ...axes.map(axis => valueCode(values[axis.id] ?? ""))].join("-").slice(0, 80);
}

/** Valeurs complètes et connues des axes ? */
export function isCompleteVariant(axes: readonly VariantAxis[], values: VariantValues | null | undefined): boolean {
  return axes.every(axis => Boolean(values?.[axis.id]) && axis.values.includes(values![axis.id]!));
}

/** Nouveaux axes d'un modèle : mêmes axes, valeurs ajoutées ou retirées (sauf celles déjà portées par une variante). */
export function mergeAxes(current: readonly VariantAxis[], next: readonly VariantAxis[], used: readonly VariantValues[]): VariantAxis[] {
  if (next.length !== current.length || next.some((axis, index) => axis.id !== current[index]!.id)) throw new Error("Les axes d’un modèle ne peuvent pas être ajoutés ou retirés ; ajoutez ou retirez des valeurs.");
  return current.map((axis, index) => {
    const updated = next[index]!;
    const missing = axis.values.filter(value => !updated.values.includes(value) && used.some(values => values[axis.id] === value));
    if (missing.length) throw new Error(`« ${axis.name} » : la valeur « ${missing[0]} » est utilisée, elle ne peut pas être retirée.`);
    return { ...axis, name: updated.name, values: updated.values };
  });
}

/** Ligne d'entrée du cumul : une variante avec son stock et ses ventes. */
export type VariantStockRow = { modelId: number; axes: readonly VariantAxis[]; values: VariantValues | null; quantity: number; minimumQuantity: number; costCents: number; retailCents: number; sold: number; revenueCents: number };
export type ValueTotals = { value: string; quantity: number; stockCostCents: number; stockRetailCents: number; variants: number; outOfStock: number; low: number; sold: number; revenueCents: number };
export type AxisTotals = { name: string; values: ValueTotals[]; models: number };

const fold = (text: string) => text.trim().toLocaleLowerCase("fr").normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/**
 * Cumul par axe et par valeur sur plusieurs modèles : « Taille » de deux modèles s'additionne,
 * « XL » et « xl » aussi. L'ordre des valeurs suit leur première apparition dans les axes (S, M, L, XL…).
 */
export function totalsByValue(rows: readonly VariantStockRow[]): AxisTotals[] {
  const axes = new Map<string, { name: string; models: Set<string>; order: Map<string, number>; values: Map<string, ValueTotals> }>();
  for (const row of rows) {
    for (const axis of row.axes) {
      const axisKey = fold(axis.name);
      let entry = axes.get(axisKey);
      if (!entry) { entry = { name: axis.name, models: new Set(), order: new Map(), values: new Map() }; axes.set(axisKey, entry); }
      entry.models.add(String(row.modelId));
      axis.values.forEach(value => { if (!entry!.order.has(fold(value))) entry!.order.set(fold(value), entry!.order.size); });
      const raw = row.values?.[axis.id];
      if (!raw) continue;
      const valueKey = fold(raw);
      const totals = entry.values.get(valueKey) ?? { value: raw, quantity: 0, stockCostCents: 0, stockRetailCents: 0, variants: 0, outOfStock: 0, low: 0, sold: 0, revenueCents: 0 };
      const quantity = Math.max(0, row.quantity);
      totals.quantity += quantity;
      totals.stockCostCents += quantity * row.costCents;
      totals.stockRetailCents += quantity * row.retailCents;
      totals.variants += 1;
      if (quantity <= 0) totals.outOfStock += 1; else if (quantity <= row.minimumQuantity) totals.low += 1;
      totals.sold += row.sold;
      totals.revenueCents += row.revenueCents;
      entry.values.set(valueKey, totals);
    }
  }
  return Array.from(axes.values()).map(entry => ({
    name: entry.name,
    models: entry.models.size,
    values: Array.from(entry.values.entries()).sort(([left], [right]) => (entry.order.get(left) ?? 999) - (entry.order.get(right) ?? 999)).map(([, totals]) => totals),
  })).sort((left, right) => right.models - left.models);
}

const words = (text: string) => fold(text).split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Valeur d'un axe devinée dans le nom ou la référence d'un produit : « T-shirt noir M » → Couleur « Noir », Taille « M ».
 * Compare mot à mot (« M » ne correspond pas à « Marine ») ; la valeur la plus longue l'emporte (« XL » plutôt que « L »).
 */
export function guessAxisValue(axis: VariantAxis, ...texts: string[]): string | null {
  const tokens = texts.flatMap(words).join(" ");
  const matches = axis.values.filter(value => { const parts = words(value); return parts.length > 0 && ` ${tokens} `.includes(` ${parts.join(" ")} `); });
  return matches.sort((left, right) => right.length - left.length)[0] ?? null;
}

/** Début commun des noms (« T-shirt col V noir M », « T-shirt col V blanc L » → « T-shirt col V »). */
export function commonNamePrefix(names: readonly string[]): string {
  if (!names.length) return "";
  const split = names.map(name => name.trim().split(/\s+/));
  const prefix: string[] = [];
  for (let index = 0; index < split[0]!.length; index++) {
    const word = split[0]![index]!;
    if (!split.every(parts => parts[index]?.toLocaleLowerCase("fr") === word.toLocaleLowerCase("fr"))) break;
    prefix.push(word);
  }
  return prefix.join(" ").replace(/[\s\-–—·,]+$/, "");
}

export type VariantSalesRow = { id: number; sold: number; stock: number };
export type VariantPerformance = VariantSalesRow & {
  /** Ventes moyennes par jour sur la période. */
  dailyRate: number;
  /** Jours de vente couverts par le stock actuel (null : aucune vente sur la période). */
  daysOfStock: number | null;
  /** Quantité à commander pour couvrir `coverDays` jours de ventes. */
  suggested: number;
  status: "best" | "low" | "dormant" | "out" | "normal";
};

/**
 * Lecture des ventes d'un modèle variante par variante : meilleure vente, bientôt en rupture (moins d'une semaine
 * de stock), stock qui dort (aucune vente sur la période), et quantité à commander pour couvrir `coverDays` jours.
 */
export function variantPerformance(rows: readonly VariantSalesRow[], days: number, coverDays = 30): VariantPerformance[] {
  const period = Math.max(1, days);
  const best = Math.max(0, ...rows.map(row => row.sold));
  return rows.map(row => {
    const sold = Math.max(0, row.sold);
    const stock = Math.max(0, row.stock);
    const dailyRate = sold / period;
    const daysOfStock = dailyRate > 0 ? Math.floor(stock / dailyRate) : null;
    const suggested = dailyRate > 0 ? Math.max(0, Math.ceil(dailyRate * coverDays - stock)) : 0;
    const status: VariantPerformance["status"] = sold === 0 ? (stock > 0 ? "dormant" : "normal")
      : stock <= 0 ? "out"
      : daysOfStock !== null && daysOfStock < 7 ? "low"
      : sold === best ? "best" : "normal";
    return { ...row, sold, stock, dailyRate, daysOfStock, suggested, status };
  });
}
