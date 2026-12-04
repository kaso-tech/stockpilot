import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { matchesSearch } from "@/lib/search";

export type PickerProduct = { id: number; name: string; reference: string; category?: string | null };
export type ProductScope = "all" | "selected";
const VISIBLE_LIMIT = 200;

/** Choix des produits proposés par un dépôt : tout le catalogue, ou une sélection (recherche, catégorie, tout cocher). */
export function WarehouseProductPicker({ products, scope, onScopeChange, selected, onSelectedChange, lockedIds }: {
  products: PickerProduct[];
  scope: ProductScope;
  onScopeChange: (scope: ProductScope) => void;
  selected: Set<number>;
  onSelectedChange: (selected: Set<number>) => void;
  /** Produits qui ont encore du stock dans le dépôt : ils restent proposés tant que le stock n’est pas à 0. */
  lockedIds?: Set<number>;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const categories = useMemo(() => Array.from(new Set(products.map(product => product.category?.trim()).filter((value): value is string => Boolean(value)))).sort((a, b) => a.localeCompare(b, "fr")), [products]);
  const filtered = useMemo(() => products.filter(product => (category === "all" || product.category?.trim() === category) && matchesSearch(search, product.name, product.reference, product.category)), [products, category, search]);
  const filteredSelected = filtered.filter(product => selected.has(product.id)).length;
  const allFilteredSelected = filtered.length > 0 && filteredSelected === filtered.length;
  const toggle = (id: number, checked: boolean) => { const next = new Set(selected); if (checked) next.add(id); else if (!lockedIds?.has(id)) next.delete(id); onSelectedChange(next); };
  const selectFiltered = (checked: boolean) => { const next = new Set(selected); for (const product of filtered) { if (checked) next.add(product.id); else if (!lockedIds?.has(product.id)) next.delete(product.id); } onSelectedChange(next); };
  const narrowed = search.trim() !== "" || category !== "all";

  return <div className="space-y-3">
    <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Produits proposés">
      {([["selected", "Produits choisis", "Seuls les produits cochés apparaissent dans ce dépôt."], ["all", "Tout le catalogue", "Tous les produits, présents et futurs."]] as const).map(([value, title, hint]) => <button key={value} type="button" role="radio" aria-checked={scope === value} onClick={() => onScopeChange(value)} className={`rounded-xl border px-3 py-2.5 text-left transition ${scope === value ? "border-primary bg-primary/10" : "border-border hover:bg-accent"}`}><span className="block text-sm font-medium text-foreground">{title}</span><span className="mt-0.5 block text-xs text-faint">{hint}</span></button>)}
    </div>
    {scope === "selected" && <div className="space-y-2 rounded-xl border border-border p-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" /><Input value={search} onChange={event => setSearch(event.target.value)} placeholder="Rechercher un produit ou une référence" aria-label="Rechercher un produit" className="h-9 pl-9" /></div>
        {categories.length > 0 && <Select value={category} onValueChange={setCategory}><SelectTrigger aria-label="Catégorie" className="h-9 sm:w-44"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Toutes les catégories</SelectItem>{categories.map(item => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge className="border-0 bg-primary/10 text-primary">{selected.size} / {products.length} produit(s) choisi(s)</Badge>
        <Button type="button" size="sm" variant="ghost" onClick={() => selectFiltered(!allFilteredSelected)} disabled={!filtered.length} className="h-8 px-2 text-xs text-primary">{allFilteredSelected ? (narrowed ? `Décocher ces ${filtered.length}` : "Tout désélectionner") : (narrowed ? `Cocher ces ${filtered.length}` : "Tout sélectionner")}</Button>
      </div>
      <div className="max-h-[38dvh] divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {filtered.slice(0, VISIBLE_LIMIT).map(product => { const locked = lockedIds?.has(product.id) ?? false; return <label key={product.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-accent/50"><input type="checkbox" checked={selected.has(product.id)} disabled={locked && selected.has(product.id)} onChange={event => toggle(product.id, event.target.checked)} className="h-4 w-4 shrink-0 accent-[#007B8B]" /><span className="min-w-0 flex-1"><span className="block truncate text-sm text-foreground">{product.name}</span><span className="block truncate text-xs text-faint">{product.reference}{product.category ? ` · ${product.category}` : ""}{locked ? " · a du stock ici" : ""}</span></span></label>; })}
        {!filtered.length && <p className="px-3 py-6 text-center text-sm text-faint">Aucun produit ne correspond.</p>}
        {filtered.length > VISIBLE_LIMIT && <p className="px-3 py-2 text-center text-xs text-faint">{filtered.length - VISIBLE_LIMIT} autres produits : affinez la recherche, ou utilisez « {narrowed ? `Cocher ces ${filtered.length}` : "Tout sélectionner"} ».</p>}
      </div>
    </div>}
  </div>;
}
