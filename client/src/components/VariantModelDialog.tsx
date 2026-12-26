import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { trpc } from "@/lib/trpc";
import { AXIS_SUGGESTIONS, MAX_VARIANT_AXES, MAX_VARIANTS_PER_MODEL, variantCombinations, variantKey, variantLabel, variantReference, type VariantAxis, type VariantValues } from "@shared/variants";
import { Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { currencyLabel } from "@/lib/format";

type Named = { id: number; name: string };
type AxisDraft = { id: string; name: string; values: string[]; input: string };
type RowDraft = { include: boolean; reference?: string; price: string; quantity: string };
type ExistingModel = { id: number; name: string; baseReference: string; axes: VariantAxis[]; variants: Array<{ variantValues: VariantValues | null }>; productType: string; purchasePriceCents: number; retailPriceCents: number };

const newAxisId = () => `a${Math.random().toString(36).slice(2, 8)}`;
const toCents = (value: string) => Math.round(Number(value.replace(/\s/g, "").replace(",", ".")) * 100);
const validMoney = (value: string) => value.trim() !== "" && Number.isFinite(toCents(value)) && toCents(value) >= 0;

/**
 * Création d'un modèle à variantes, ou ajout de valeurs à un modèle existant (« existing »).
 * Les combinaisons des axes forment une grille : chaque ligne retenue devient un article vendable.
 */
export function VariantModelDialog({ open, onClose, onDone, existing, categories = [], units = [], lotEnabled = false }: {
  open: boolean;
  onClose: () => void;
  onDone: (modelId: number) => void;
  existing?: ExistingModel;
  categories?: Named[];
  units?: Named[];
  lotEnabled?: boolean;
}) {
  const { activeWarehouseId, activeWarehouse } = useActiveWarehouse();
  const utils = trpc.useUtils();
  const [name, setName] = useState("");
  const [baseReference, setBaseReference] = useState("");
  const [category, setCategory] = useState("");
  const [unit, setUnit] = useState("pièce");
  const [retail, setRetail] = useState("");
  const [wholesale, setWholesale] = useState("");
  const [purchase, setPurchase] = useState("");
  const [minimum, setMinimum] = useState("0");
  const [productType, setProductType] = useState<"standard" | "lot">("standard");
  const [lotNumber, setLotNumber] = useState("");
  const [lotExpiry, setLotExpiry] = useState("");
  const [axes, setAxes] = useState<AxisDraft[]>([]);
  const [rows, setRows] = useState<Record<string, RowDraft>>({});

  useEffect(() => {
    if (!open) return;
    setRows({}); setLotNumber(""); setLotExpiry("");
    if (existing) {
      setName(existing.name); setBaseReference(existing.baseReference); setProductType(existing.productType === "lot" ? "lot" : "standard");
      setRetail(String(existing.retailPriceCents / 100)); setPurchase(String(existing.purchasePriceCents / 100));
      setAxes(existing.axes.map(axis => ({ id: axis.id, name: axis.name, values: [...axis.values], input: "" })));
    } else {
      setName(""); setBaseReference(""); setCategory(""); setUnit("pièce"); setRetail(""); setWholesale(""); setPurchase(""); setMinimum("0"); setProductType("standard");
      setAxes([{ id: newAxisId(), name: "Taille", values: ["S", "M", "L", "XL"], input: "" }, { id: newAxisId(), name: "Couleur", values: [], input: "" }]);
    }
  }, [open, existing]);

  const cleanAxes: VariantAxis[] = useMemo(() => axes.filter(axis => axis.name.trim() && axis.values.length).map(axis => ({ id: axis.id, name: axis.name.trim(), values: axis.values })), [axes]);
  const existingKeys = useMemo(() => new Set((existing?.variants ?? []).map(variant => variantKey(cleanAxes, variant.variantValues))), [existing, cleanAxes]);
  const combos = useMemo(() => variantCombinations(cleanAxes), [cleanAxes]);
  const rowOf = (values: VariantValues): RowDraft => rows[variantKey(cleanAxes, values)] ?? { include: true, price: "", quantity: "" };
  const patchRow = (values: VariantValues, patch: Partial<RowDraft>) => setRows(current => ({ ...current, [variantKey(cleanAxes, values)]: { ...rowOf(values), ...patch } }));
  const fresh = combos.filter(values => !existingKeys.has(variantKey(cleanAxes, values)));
  const selected = fresh.filter(values => rowOf(values).include);
  const referenceOf = (values: VariantValues) => rowOf(values).reference ?? variantReference(baseReference, cleanAxes, values);
  const needsLot = productType === "lot" && selected.some(values => Number(rowOf(values).quantity) > 0);

  const done = (modelId: number) => { void utils.products.invalidate(); void utils.productModels.invalidate(); onDone(modelId); };
  const create = trpc.productModels.create.useMutation({ onSuccess: result => { toast.success(`${result.productIds.length} variante(s) créée(s).`); done(result.id); }, onError: error => toast.error(error.message) });
  const add = trpc.productModels.addVariants.useMutation({ onSuccess: result => { toast.success(result.productIds.length ? `${result.productIds.length} variante(s) ajoutée(s).` : "Valeurs enregistrées."); done(existing!.id); }, onError: error => toast.error(error.message) });
  const pending = create.isPending || add.isPending;

  const addValue = (index: number, raw: string) => {
    const values = raw.split(",").map(value => value.trim()).filter(Boolean);
    if (!values.length) return;
    setAxes(current => current.map((axis, position) => position === index ? { ...axis, input: "", values: Array.from(new Set([...axis.values, ...values])) } : axis));
  };
  const usedValues = (axis: AxisDraft) => new Set((existing?.variants ?? []).map(variant => variant.variantValues?.[axis.id]).filter(Boolean) as string[]);

  const submit = () => {
    if (!existing && name.trim().length < 2) return toast.error("Donnez un nom au modèle (ex. T-shirt col V).");
    if (!baseReference.trim()) return toast.error("Indiquez une base de référence (ex. TSH-V).");
    if (!existing && (!category.trim() || !unit.trim())) return toast.error("Choisissez une catégorie et une unité.");
    if (!existing && !validMoney(retail)) return toast.error("Indiquez le prix de vente.");
    if (!cleanAxes.length) return toast.error("Ajoutez au moins un axe avec des valeurs.");
    if (!existing && !selected.length) return toast.error("Gardez au moins une variante.");
    if (combos.length > MAX_VARIANTS_PER_MODEL) return toast.error(`${MAX_VARIANTS_PER_MODEL} variantes au maximum.`);
    if (needsLot && (!lotNumber.trim() || !lotExpiry)) return toast.error("Indiquez le lot et la date de péremption du stock initial.");
    const badPrice = selected.find(values => rowOf(values).price.trim() && !validMoney(rowOf(values).price));
    if (badPrice) return toast.error(`${variantLabel(cleanAxes, badPrice)} : prix invalide.`);
    const variants = selected.map(values => {
      const row = rowOf(values);
      const quantity = Math.max(0, Math.floor(Number(row.quantity) || 0));
      return { values, reference: referenceOf(values), ...(row.price.trim() ? { retailPriceCents: toCents(row.price) } : {}), initialQuantity: quantity, ...(needsLot && quantity > 0 ? { lot: { lotNumber: lotNumber.trim(), expiryDate: lotExpiry } } : {}) };
    });
    const warehouseId = activeWarehouseId ?? undefined;
    if (existing) return add.mutate({ id: existing.id, axes: cleanAxes, variants, warehouseId });
    create.mutate({ name: name.trim(), baseReference: baseReference.trim(), axes: cleanAxes, warehouseId, variants, common: { description: null, category: category.trim(), unit: unit.trim(), categoryId: categories.find(item => item.name === category.trim())?.id, unitId: units.find(item => item.name === unit.trim())?.id, retailPriceCents: toCents(retail), wholesalePriceCents: validMoney(wholesale) ? toCents(wholesale) : 0, purchasePriceCents: validMoney(purchase) ? toCents(purchase) : 0, minimumQuantity: Math.max(0, Math.floor(Number(minimum) || 0)), vatRateBasisPoints: null, supplierId: null, productType } });
  };

  return <Dialog open={open} onOpenChange={value => !value && !pending && onClose()}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle>{existing ? `Ajouter des variantes — ${existing.name}` : "Nouveau produit à variantes"}</DialogTitle>
        <DialogDescription>{existing ? "Ajoutez une taille, une couleur… puis choisissez les nouvelles combinaisons à créer." : "Un modèle (ex. T-shirt col V) et ses variantes (Noir / M, Blanc / L…). Chaque variante a sa référence, son prix et son stock."}</DialogDescription>
      </DialogHeader>

      {!existing && <section className="grid gap-3 sm:grid-cols-2">
        <Field label="Nom du modèle *"><Input value={name} maxLength={160} onChange={event => setName(event.target.value)} placeholder="Ex. T-shirt col V" /></Field>
        <Field label="Base de référence *"><Input value={baseReference} maxLength={40} onChange={event => setBaseReference(event.target.value.toUpperCase())} placeholder="Ex. TSH-V" /></Field>
        <Field label="Catégorie *"><Input list="variant-categories" value={category} onChange={event => setCategory(event.target.value)} placeholder="Saisir ou choisir" /><datalist id="variant-categories">{categories.map(item => <option key={item.id} value={item.name} />)}</datalist></Field>
        <Field label="Unité *"><Input list="variant-units" value={unit} onChange={event => setUnit(event.target.value)} /><datalist id="variant-units">{units.map(item => <option key={item.id} value={item.name} />)}</datalist></Field>
        <Field label={`Prix de vente (${currencyLabel()}) *`}><Input inputMode="decimal" value={retail} onChange={event => setRetail(event.target.value)} placeholder="Ex. 5000" /></Field>
        <Field label={`Coût d’achat (${currencyLabel()})`}><Input inputMode="decimal" value={purchase} onChange={event => setPurchase(event.target.value)} placeholder="Ex. 3000" /></Field>
        <Field label={`Prix de gros (${currencyLabel()})`}><Input inputMode="decimal" value={wholesale} onChange={event => setWholesale(event.target.value)} placeholder="Facultatif" /></Field>
        <Field label="Seuil d’alerte par variante"><Input type="number" min={0} value={minimum} onChange={event => setMinimum(event.target.value)} /></Field>
        {lotEnabled && <Field label="Suivi"><div className="flex gap-2">{(["standard", "lot"] as const).map(type => <button key={type} type="button" onClick={() => setProductType(type)} className={`rounded-lg border px-3 py-2 text-sm ${productType === type ? "border-primary bg-primary-soft text-primary" : "border-border"}`}>{type === "standard" ? "Quantité simple" : "Par lot et péremption"}</button>)}</div></Field>}
      </section>}
      {existing && <Field label="Base de référence des nouvelles variantes"><Input value={baseReference} maxLength={40} onChange={event => setBaseReference(event.target.value.toUpperCase())} className="sm:max-w-xs" /></Field>}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Axes de variation</h3>
          {!existing && axes.length < MAX_VARIANT_AXES && <div className="flex flex-wrap gap-1.5">{AXIS_SUGGESTIONS.filter(suggestion => !axes.some(axis => axis.name.toLowerCase() === suggestion.name.toLowerCase())).slice(0, 4).map(suggestion => <button key={suggestion.name} type="button" onClick={() => setAxes(current => [...current, { id: newAxisId(), name: suggestion.name, values: [...suggestion.values], input: "" }])} className="rounded-full border border-dashed border-border px-2.5 py-1 text-xs hover:border-primary hover:text-primary">+ {suggestion.name}</button>)}<button type="button" onClick={() => setAxes(current => [...current, { id: newAxisId(), name: "", values: [], input: "" }])} className="rounded-full border border-dashed border-border px-2.5 py-1 text-xs hover:border-primary hover:text-primary"><Plus className="inline h-3 w-3" /> Autre axe</button></div>}
        </div>
        {axes.map((axis, index) => { const used = usedValues(axis); return <div key={axis.id} className="space-y-2 rounded-xl border border-border p-3">
          <div className="flex items-center gap-2">
            <Input aria-label="Nom de l’axe" value={axis.name} maxLength={40} disabled={Boolean(existing)} onChange={event => setAxes(current => current.map((item, position) => position === index ? { ...item, name: event.target.value } : item))} placeholder="Ex. Taille" className="max-w-48" />
            {!existing && <Button type="button" variant="ghost" size="icon" aria-label="Retirer l’axe" onClick={() => setAxes(current => current.filter((_, position) => position !== index))}><Trash2 className="h-4 w-4" /></Button>}
          </div>
          <div className="flex flex-wrap gap-1.5">{axis.values.map(value => <span key={value} className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs font-medium">{value}{!used.has(value) && <button type="button" aria-label={`Retirer ${value}`} onClick={() => setAxes(current => current.map((item, position) => position === index ? { ...item, values: item.values.filter(other => other !== value) } : item))}><X className="h-3 w-3" /></button>}</span>)}</div>
          <Input aria-label={`Ajouter des valeurs à ${axis.name || "l’axe"}`} value={axis.input} onChange={event => setAxes(current => current.map((item, position) => position === index ? { ...item, input: event.target.value } : item))} onKeyDown={event => { if (event.key === "Enter" || event.key === ",") { event.preventDefault(); addValue(index, axis.input); } }} onBlur={() => addValue(index, axis.input)} placeholder="Ajouter une valeur puis Entrée (ou plusieurs séparées par des virgules)" />
        </div>; })}
      </section>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Variantes à créer · {selected.length}{existing ? ` nouvelle(s) · ${existingKeys.size} existante(s)` : ` sur ${combos.length}`}</h3><p className="text-xs text-muted-foreground">Stock initial dans : {activeWarehouse?.name ?? "entrepôt principal"}</p></div>
        {fresh.length ? <div className="max-h-80 overflow-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted text-xs text-muted-foreground"><tr><th className="w-8 p-2"></th><th className="p-2 text-left">Variante</th><th className="p-2 text-left">Référence</th><th className="p-2 text-left">Prix</th><th className="p-2 text-left">Stock initial</th></tr></thead>
            <tbody className="divide-y divide-border">{fresh.map(values => { const row = rowOf(values); return <tr key={variantKey(cleanAxes, values)} className={row.include ? "" : "opacity-50"}>
              <td className="p-2"><input type="checkbox" aria-label="Créer cette variante" checked={row.include} onChange={event => patchRow(values, { include: event.target.checked })} /></td>
              <td className="whitespace-nowrap p-2 font-medium">{variantLabel(cleanAxes, values)}</td>
              <td className="p-2"><Input className="h-8 min-w-32" value={referenceOf(values)} maxLength={80} disabled={!row.include} onChange={event => patchRow(values, { reference: event.target.value.toUpperCase() })} /></td>
              <td className="p-2"><Input className="h-8 w-28" inputMode="decimal" value={row.price} disabled={!row.include} onChange={event => patchRow(values, { price: event.target.value })} placeholder={existing ? String(existing.retailPriceCents / 100) : retail || "Prix commun"} /></td>
              <td className="p-2"><Input className="h-8 w-24" type="number" min={0} value={row.quantity} disabled={!row.include} onChange={event => patchRow(values, { quantity: event.target.value })} placeholder="0" /></td>
            </tr>; })}</tbody>
          </table>
        </div> : <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{cleanAxes.length ? "Toutes les combinaisons existent déjà : ajoutez une valeur." : "Ajoutez des valeurs aux axes pour voir les variantes."}</p>}
        {combos.length > MAX_VARIANTS_PER_MODEL && <p className="text-xs text-destructive">{combos.length} combinaisons : {MAX_VARIANTS_PER_MODEL} au maximum.</p>}
      </section>

      {needsLot && <section className="grid gap-3 rounded-xl border border-warning/30 bg-warning-soft/40 p-3 sm:grid-cols-2">
        <Field label="Lot du stock initial *"><Input value={lotNumber} maxLength={80} onChange={event => setLotNumber(event.target.value)} placeholder="Ex. L2027-03" /></Field>
        <Field label="Date de péremption *"><Input type="date" value={lotExpiry} onChange={event => setLotExpiry(event.target.value)} /></Field>
      </section>}

      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={pending}>Annuler</Button>
        <Button onClick={submit} disabled={pending || (!existing && !selected.length)}>{pending ? "Enregistrement…" : existing ? (selected.length ? `Ajouter ${selected.length} variante(s)` : "Enregistrer") : `Créer ${selected.length} variante(s)`}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">{label}</Label>{children}</div>;
}
