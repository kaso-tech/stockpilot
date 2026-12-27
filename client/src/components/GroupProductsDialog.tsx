import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cleanAxes, defaultAxes, VariantAxesEditor, type AxisDraft } from "@/components/VariantAxesEditor";
import { formatCurrency } from "@/lib/format";
import { matchesSearch } from "@/lib/search";
import { trpc } from "@/lib/trpc";
import { formatQuantity } from "@shared/quantity";
import { commonNamePrefix, guessAxisValue, variantKey, variantLabel, type VariantValues } from "@shared/variants";
import { ArrowLeft } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

/**
 * Regroupe des produits créés séparément (« T-shirt noir M », « T-shirt noir L »…) en un modèle à variantes.
 * Chaque produit garde son stock, ses ventes, sa référence et son code-barres.
 */
export function GroupProductsDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (modelId: number) => void }) {
  const utils = trpc.useUtils();
  const { data: candidates = [], isLoading } = trpc.productModels.attachable.useQuery(undefined, { enabled: open });
  const [step, setStep] = useState<"choose" | "values">("choose");
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<number[]>([]);
  const [name, setName] = useState("");
  const [baseReference, setBaseReference] = useState("");
  const [axes, setAxes] = useState<AxisDraft[]>(defaultAxes);
  const [picked, setPicked] = useState<Record<number, Record<string, string>>>({});

  useEffect(() => { if (open) { setStep("choose"); setQuery(""); setChosen([]); setPicked({}); setAxes(defaultAxes()); } }, [open]);

  const visible = useMemo(() => candidates.filter(item => matchesSearch(query, item.name, item.reference, item.category)), [candidates, query]);
  const selection = candidates.filter(item => chosen.includes(item.id));
  const clean = useMemo(() => cleanAxes(axes), [axes]);
  // Valeur choisie, sinon devinée dans le nom ou la référence du produit.
  const valuesOf = (item: { id: number; name: string; reference: string }): VariantValues => Object.fromEntries(clean.map(axis => {
    const explicit = picked[item.id]?.[axis.id];
    const value = explicit !== undefined ? explicit : guessAxisValue(axis, item.name, item.reference) ?? "";
    return [axis.id, axis.values.includes(value) ? value : ""];
  }));
  const keyCounts = new Map<string, number>();
  for (const item of selection) { const key = variantKey(clean, valuesOf(item)); keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1); }
  const incomplete = selection.filter(item => clean.some(axis => !valuesOf(item)[axis.id]));
  const duplicated = selection.filter(item => (keyCounts.get(variantKey(clean, valuesOf(item))) ?? 0) > 1 && clean.every(axis => valuesOf(item)[axis.id]));

  const group = trpc.productModels.groupProducts.useMutation({
    onSuccess: result => { void utils.products.invalidate(); void utils.productModels.invalidate(); toast.success(`${selection.length} produits regroupés en variantes.`); onDone(result.id); },
    onError: error => toast.error(error.message),
  });

  const next = () => {
    if (selection.length < 2) return toast.error("Choisissez au moins deux produits.");
    setName(commonNamePrefix(selection.map(item => item.name)) || selection[0]!.name);
    setBaseReference(commonNamePrefix(selection.map(item => item.reference.replace(/[-_.]/g, " "))).replace(/\s+/g, "-").toUpperCase() || selection[0]!.reference);
    setStep("values");
  };
  const submit = () => {
    if (name.trim().length < 2) return toast.error("Donnez un nom au modèle.");
    if (!baseReference.trim()) return toast.error("Indiquez une base de référence.");
    if (!clean.length) return toast.error("Ajoutez au moins un axe avec des valeurs.");
    if (incomplete.length) return toast.error(`${incomplete[0]!.name} : choisissez une valeur pour chaque axe.`);
    if (duplicated.length) return toast.error(`Deux produits correspondent à la même variante « ${variantLabel(clean, valuesOf(duplicated[0]!))} ».`);
    group.mutate({ name: name.trim(), baseReference: baseReference.trim(), axes: clean, items: selection.map(item => ({ productId: item.id, values: valuesOf(item) })) });
  };

  return <Dialog open={open} onOpenChange={value => !value && !group.isPending && onClose()}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle>Regrouper des produits en variantes</DialogTitle>
        <DialogDescription>{step === "choose" ? "Choisissez les produits qui sont des déclinaisons d’un même article (tailles, couleurs, contenances…)." : "Indiquez la variante de chaque produit. Chacun garde son stock, ses ventes, sa référence et son code-barres."}</DialogDescription>
      </DialogHeader>

      {step === "choose" ? <section className="space-y-3">
        <Input value={query} onChange={event => setQuery(event.target.value)} placeholder="Rechercher par nom, référence ou catégorie" aria-label="Rechercher un produit" />
        <div className="max-h-[52dvh] divide-y divide-border overflow-auto rounded-xl border border-border">
          {isLoading ? <p className="p-6 text-center text-sm text-muted-foreground">Chargement…</p> : !visible.length ? <p className="p-6 text-center text-sm text-muted-foreground">Aucun produit vendu seul ne correspond.</p> : visible.map(item => <label key={item.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/50">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={chosen.includes(item.id)} onChange={event => setChosen(state => event.target.checked ? [...state, item.id] : state.filter(id => id !== item.id))} />
            <span className="min-w-0 flex-1"><span className="block truncate font-medium">{item.name}</span><span className="block text-xs text-muted-foreground">{item.reference} · {item.category}</span></span>
            <span className="text-right text-xs text-muted-foreground">{formatCurrency(item.retailPriceCents)}<span className="block">{formatQuantity(item.quantity)} {item.unit}</span></span>
          </label>)}
        </div>
      </section> : <>
        <section className="grid gap-3 sm:grid-cols-2">
          <Field label="Nom du modèle *"><Input value={name} maxLength={160} onChange={event => setName(event.target.value)} placeholder="Ex. T-shirt col V" /></Field>
          <Field label="Base de référence *"><Input value={baseReference} maxLength={40} onChange={event => setBaseReference(event.target.value.toUpperCase())} /><p className="text-xs text-muted-foreground">Pour les variantes ajoutées plus tard ; les références actuelles ne changent pas.</p></Field>
        </section>
        <VariantAxesEditor axes={axes} onChange={setAxes} />
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Variante de chaque produit</h3>
          {clean.length ? <div className="overflow-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted text-xs text-muted-foreground"><tr><th className="p-2 text-left">Produit</th>{clean.map(axis => <th key={axis.id} className="p-2 text-left">{axis.name}</th>)}</tr></thead>
              <tbody className="divide-y divide-border">{selection.map(item => { const values = valuesOf(item); const clash = duplicated.includes(item); return <tr key={item.id} className={clash ? "bg-destructive-soft/40" : ""}>
                <td className="p-2"><span className="block font-medium">{item.name}</span><span className="block text-xs text-muted-foreground">{item.reference}{clash ? " · même variante qu’un autre produit" : ""}</span></td>
                {clean.map(axis => <td key={axis.id} className="p-2"><select aria-label={`${item.name} · ${axis.name}`} value={values[axis.id]} onChange={event => setPicked(state => ({ ...state, [item.id]: { ...state[item.id], [axis.id]: event.target.value } }))} className={`h-8 min-w-24 rounded-md border bg-card px-2 text-sm ${values[axis.id] ? "border-border" : "border-warning"}`}><option value="">— choisir —</option>{axis.values.map(value => <option key={value} value={value}>{value}</option>)}</select></td>)}
              </tr>; })}</tbody>
            </table>
          </div> : <p className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">Ajoutez des valeurs aux axes (ex. Taille : S, M, L).</p>}
          <p className="text-xs text-muted-foreground">Les valeurs trouvées dans le nom ou la référence sont proposées automatiquement. Les produits seront renommés « {name || "Modèle"} — valeur ».</p>
        </section>
      </>}

      <DialogFooter>
        {step === "values" && <Button variant="ghost" onClick={() => setStep("choose")} disabled={group.isPending} className="sm:mr-auto"><ArrowLeft className="mr-2 h-4 w-4" />Produits</Button>}
        <Button variant="outline" onClick={onClose} disabled={group.isPending}>Annuler</Button>
        {step === "choose" ? <Button onClick={next} disabled={chosen.length < 2}>Continuer ({chosen.length})</Button> : <Button onClick={submit} disabled={group.isPending || !clean.length}>{group.isPending ? "Enregistrement…" : `Regrouper ${selection.length} produits`}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">{label}</Label>{children}</div>;
}
