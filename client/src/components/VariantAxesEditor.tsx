import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AXIS_SUGGESTIONS, MAX_VARIANT_AXES, type VariantAxis } from "@shared/variants";
import { Plus, Trash2, X } from "lucide-react";

/** Axe en cours de saisie (Taille : S, M, L…) avec le champ d'ajout de valeurs. */
export type AxisDraft = { id: string; name: string; values: string[]; input: string };

export const newAxisId = () => `a${Math.random().toString(36).slice(2, 8)}`;
export const defaultAxes = (): AxisDraft[] => [{ id: newAxisId(), name: "Taille", values: ["S", "M", "L", "XL"], input: "" }, { id: newAxisId(), name: "Couleur", values: [], input: "" }];
/** Axes exploitables : nommés et avec au moins une valeur. */
export const cleanAxes = (axes: readonly AxisDraft[]): VariantAxis[] => axes.filter(axis => axis.name.trim() && axis.values.length).map(axis => ({ id: axis.id, name: axis.name.trim(), values: axis.values }));
export const toCents = (value: string) => Math.round(Number(value.replace(/\s/g, "").replace(",", ".")) * 100);
export const validMoney = (value: string) => value.trim() !== "" && Number.isFinite(toCents(value)) && toCents(value) >= 0;

/** Saisie des axes de variation : nom de l'axe, valeurs en pastilles, suggestions (Taille, Couleur, Pointure…). */
export function VariantAxesEditor({ axes, onChange }: { axes: AxisDraft[]; onChange: (axes: AxisDraft[]) => void }) {
  const patch = (index: number, change: Partial<AxisDraft>) => onChange(axes.map((axis, position) => position === index ? { ...axis, ...change } : axis));
  const addValue = (index: number, raw: string) => {
    const values = raw.split(",").map(value => value.trim()).filter(Boolean);
    if (!values.length) return;
    patch(index, { input: "", values: Array.from(new Set([...axes[index]!.values, ...values])) });
  };
  return <section className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Axes de variation</h3>
      {axes.length < MAX_VARIANT_AXES && <div className="flex flex-wrap gap-1.5">{AXIS_SUGGESTIONS.filter(suggestion => !axes.some(axis => axis.name.toLowerCase() === suggestion.name.toLowerCase())).slice(0, 4).map(suggestion => <button key={suggestion.name} type="button" onClick={() => onChange([...axes, { id: newAxisId(), name: suggestion.name, values: [...suggestion.values], input: "" }])} className="rounded-full border border-dashed border-border px-2.5 py-1 text-xs hover:border-primary hover:text-primary">+ {suggestion.name}</button>)}<button type="button" onClick={() => onChange([...axes, { id: newAxisId(), name: "", values: [], input: "" }])} className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2.5 py-1 text-xs hover:border-primary hover:text-primary"><Plus className="h-3 w-3" />Autre axe</button></div>}
    </div>
    {axes.map((axis, index) => <div key={axis.id} className="space-y-2 rounded-xl border border-border p-3">
      <div className="flex items-center gap-2">
        <Input aria-label="Nom de l’axe" value={axis.name} maxLength={40} onChange={event => patch(index, { name: event.target.value })} placeholder="Ex. Taille" className="max-w-48" />
        <Button type="button" variant="ghost" size="icon" aria-label="Retirer l’axe" onClick={() => onChange(axes.filter((_, position) => position !== index))}><Trash2 className="h-4 w-4" /></Button>
      </div>
      <div className="flex flex-wrap gap-1.5">{axis.values.map(value => <span key={value} className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs font-medium">{value}<button type="button" aria-label={`Retirer ${value}`} onClick={() => patch(index, { values: axis.values.filter(other => other !== value) })}><X className="h-3 w-3" /></button></span>)}</div>
      <Input aria-label={`Ajouter des valeurs à ${axis.name || "l’axe"}`} value={axis.input} onChange={event => patch(index, { input: event.target.value })} onKeyDown={event => { if (event.key === "Enter" || event.key === ",") { event.preventDefault(); addValue(index, axis.input); } }} onBlur={() => addValue(index, axis.input)} placeholder="Ajouter une valeur puis Entrée (ou plusieurs séparées par des virgules)" />
    </div>)}
  </section>;
}
