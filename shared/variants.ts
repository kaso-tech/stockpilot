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
