import { Button } from "@/components/ui/button";
import { formatQuantity } from "@shared/quantity";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCurrency, currencyLabel } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { MAX_PACKAGINGS_PER_PRODUCT, packagingLabel, packagingPrices, plural, stockBreakdownLabel, validatePackagings } from "@shared/packaging";
import { Boxes, Plus, Printer, Trash2, Wand2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

export type PackagingRow = { id: number; name: string; unitsPerPackage: number; barcode: string | null; retailPriceCents: number | null; wholesalePriceCents: number | null; purchasePriceCents: number | null; sellable: boolean };
type ProductPrices = { id: number; name: string; unit: string; quantity: number; retailPriceCents: number; wholesalePriceCents: number; purchasePriceCents: number; productType: string };
type Draft = { id?: number; name: string; units: string; barcode: string; retail: string; wholesale: string; purchase: string; sellable: boolean };

const SUGGESTIONS = [{ name: "Carton", units: 24 }, { name: "Pack", units: 6 }, { name: "Paquet", units: 10 }, { name: "Sac", units: 50 }, { name: "Palette", units: 40 }];
const toDraft = (row: PackagingRow): Draft => ({ id: row.id, name: row.name, units: String(row.unitsPerPackage), barcode: row.barcode ?? "", retail: row.retailPriceCents == null ? "" : String(row.retailPriceCents / 100), wholesale: row.wholesalePriceCents == null ? "" : String(row.wholesalePriceCents / 100), purchase: row.purchasePriceCents == null ? "" : String(row.purchasePriceCents / 100), sellable: row.sellable });
const cents = (value: string) => value.trim() === "" ? null : Math.round(Number(value.replace(",", ".")) * 100);

/** Fiche produit : conditionnements (carton, pack…) avec leur code-barres, leurs prix et le stock exprimé en cartons. */
export function PackagingSection({ product, packagings, canManage, showCosts, wholesale, onPrintLabels }: { product: ProductPrices; packagings: PackagingRow[]; canManage: boolean; showCosts: boolean; wholesale: boolean; onPrintLabels?: () => void }) {
  const [editing, setEditing] = useState(false);
  if (product.productType === "service" || product.productType === "serial") return null;
  if (!packagings.length && !canManage) return null;
  const breakdown = stockBreakdownLabel(product.quantity, packagings, product.unit);
  return <section className="rounded-xl border border-border bg-card p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="flex items-center gap-2 text-sm font-semibold text-foreground"><Boxes className="h-4 w-4 text-primary" />Conditionnements</h2><p className="mt-1 text-xs text-muted-foreground">Achetez et vendez au carton, au pack… : le stock reste compté en {plural(product.unit, 2)}.</p></div>
      <div className="flex flex-wrap gap-2">{onPrintLabels && <Button size="sm" variant="outline" onClick={onPrintLabels}><Printer className="h-4 w-4" />Étiquettes</Button>}{canManage && <Button size="sm" variant="outline" onClick={() => setEditing(true)}>{packagings.length ? "Modifier" : <><Plus className="h-4 w-4" />Ajouter</>}</Button>}</div>
    </div>
    {packagings.length ? <>
      {breakdown && <p className="mt-3 rounded-lg bg-primary-soft px-3 py-2 text-sm text-primary">Stock : <strong>{breakdown}</strong> ({formatQuantity(product.quantity)} {plural(product.unit, product.quantity)})</p>}
      <ul className="mt-3 divide-y divide-border rounded-lg border border-border">{packagings.map(row => { const prices = packagingPrices(row, product); return <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5 text-sm">
        <span className="min-w-0 flex-1"><span className="font-medium">{packagingLabel(row, product.unit)}</span>{!row.sellable && <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">Achat seulement</span>}<span className="block font-mono text-xs text-muted-foreground">{row.barcode ?? "Sans code-barres"}</span></span>
        <span className="text-right text-xs text-muted-foreground"><span className="block text-sm font-semibold text-foreground">{formatCurrency(prices.retailPriceCents)}</span>{wholesale && prices.wholesalePriceCents > 0 && <span className="block">Gros {formatCurrency(prices.wholesalePriceCents)}</span>}{showCosts && <span className="block">Achat {formatCurrency(prices.purchasePriceCents)}</span>}</span>
      </li>; })}</ul>
    </> : <p className="mt-3 rounded-lg border border-dashed border-border px-3 py-4 text-center text-sm text-muted-foreground">Aucun conditionnement. Ajoutez par exemple « Carton de 24 » pour le recevoir et le vendre en un geste.</p>}
    {editing && <PackagingDialog product={product} packagings={packagings} showCosts={showCosts} wholesale={wholesale} onClose={() => setEditing(false)} />}
  </section>;
}

function PackagingDialog({ product, packagings, showCosts, wholesale, onClose }: { product: ProductPrices; packagings: PackagingRow[]; showCosts: boolean; wholesale: boolean; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [rows, setRows] = useState<Draft[]>(() => packagings.length ? packagings.map(toDraft) : [{ name: "Carton", units: "", barcode: "", retail: "", wholesale: "", purchase: "", sellable: true }]);
  const save = trpc.packagings.save.useMutation({ onSuccess: () => { toast.success("Conditionnements enregistrés."); void utils.products.invalidate(); onClose(); }, onError: error => toast.error(error.message) });
  const generate = trpc.packagings.generateBarcode.useMutation({ onError: error => toast.error(error.message) });
  const update = (index: number, values: Partial<Draft>) => setRows(current => current.map((row, position) => position === index ? { ...row, ...values } : row));
  const submit = () => {
    const payload = rows.map(row => ({ id: row.id, name: row.name.trim(), unitsPerPackage: Number(row.units), barcode: row.barcode.trim() || null, retailPriceCents: cents(row.retail), wholesalePriceCents: cents(row.wholesale), purchasePriceCents: showCosts ? cents(row.purchase) : packagings.find(item => item.id === row.id)?.purchasePriceCents ?? null, sellable: row.sellable }));
    if (payload.some(row => [row.retailPriceCents, row.wholesalePriceCents, row.purchasePriceCents].some(value => value != null && (!Number.isFinite(value) || value < 0)))) return toast.error("Un prix est invalide.");
    try { validatePackagings(payload); } catch (error) { return toast.error(error instanceof Error ? error.message : "Conditionnements invalides."); }
    save.mutate({ productId: product.id, packagings: payload });
  };
  return <Dialog open onOpenChange={open => !open && !save.isPending && onClose()}><DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
    <DialogHeader><DialogTitle>Conditionnements · {product.name}</DialogTitle><DialogDescription>Prix vides = prix à l’unité × nombre d’unités ({formatCurrency(product.retailPriceCents)} / {product.unit}). Fixez un prix pour accorder un tarif au carton.</DialogDescription></DialogHeader>
    <div className="space-y-3">{rows.map((row, index) => { const units = Number(row.units) || 0; const auto = units > 1 ? packagingPrices({ unitsPerPackage: units }, product) : null; return <div key={row.id ?? `new-${index}`} className="rounded-xl border border-border p-3">
      <div className="grid grid-cols-[minmax(0,1fr)_110px_36px] gap-2">
        <div><Label className="text-xs">Nom</Label><Input value={row.name} onChange={event => update(index, { name: event.target.value })} placeholder="Carton, Pack, Sac…" list="packaging-names" /></div>
        <div><Label className="text-xs">Nombre de {plural(product.unit, 2)}</Label><Input type="number" min="2" inputMode="numeric" value={row.units} onChange={event => update(index, { units: event.target.value })} placeholder="24" /></div>
        <Button type="button" size="icon" variant="ghost" className="mt-5 text-destructive" aria-label={`Retirer ${row.name || "ce conditionnement"}`} onClick={() => setRows(current => current.filter((_, position) => position !== index))}><Trash2 className="h-4 w-4" /></Button>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div><Label className="text-xs">Code-barres du {row.name.toLowerCase() || "conditionnement"}</Label><Input value={row.barcode} onChange={event => update(index, { barcode: event.target.value })} placeholder="Scannez le code imprimé dessus, ou générez-en un" className="font-mono" /></div>
        <Button type="button" variant="outline" className="self-end" disabled={generate.isPending} onClick={() => generate.mutate(undefined, { onSuccess: result => update(index, { barcode: result.code }) })}><Wand2 className="h-4 w-4" />Générer</Button>
      </div>
      <div className={`mt-2 grid gap-2 ${showCosts ? (wholesale ? "sm:grid-cols-3" : "sm:grid-cols-2") : (wholesale ? "sm:grid-cols-2" : "")}`}>
        <div><Label className="text-xs">Prix de vente ({currencyLabel()})</Label><Input type="number" min="0" inputMode="decimal" value={row.retail} onChange={event => update(index, { retail: event.target.value })} placeholder={auto ? String(auto.retailPriceCents / 100) : "Automatique"} /></div>
        {wholesale && <div><Label className="text-xs">Prix de gros ({currencyLabel()})</Label><Input type="number" min="0" inputMode="decimal" value={row.wholesale} onChange={event => update(index, { wholesale: event.target.value })} placeholder={auto && auto.wholesalePriceCents > 0 ? String(auto.wholesalePriceCents / 100) : "Automatique"} /></div>}
        {showCosts && <div><Label className="text-xs">Prix d’achat ({currencyLabel()})</Label><Input type="number" min="0" inputMode="decimal" value={row.purchase} onChange={event => update(index, { purchase: event.target.value })} placeholder={auto ? String(auto.purchasePriceCents / 100) : "Automatique"} /></div>}
      </div>
      <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={row.sellable} onChange={event => update(index, { sellable: event.target.checked })} className="h-4 w-4 accent-[var(--primary)]" />Vendable en caisse et sur facture (décochez pour un conditionnement d’achat seulement, ex. palette)</label>
    </div>; })}</div>
    <datalist id="packaging-names">{SUGGESTIONS.map(item => <option key={item.name} value={item.name} />)}</datalist>
    {rows.length < MAX_PACKAGINGS_PER_PRODUCT && <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" onClick={() => setRows(current => [...current, { name: "", units: "", barcode: "", retail: "", wholesale: "", purchase: "", sellable: true }])}><Plus className="h-4 w-4" />Ajouter un conditionnement</Button>{SUGGESTIONS.filter(item => !rows.some(row => row.name.trim().toLowerCase() === item.name.toLowerCase())).slice(0, 3).map(item => <Button key={item.name} type="button" variant="ghost" size="sm" onClick={() => setRows(current => [...current, { name: item.name, units: String(item.units), barcode: "", retail: "", wholesale: "", purchase: "", sellable: item.name !== "Palette" }])}>+ {item.name} de {item.units}</Button>)}</div>}
    <DialogFooter><Button variant="outline" onClick={onClose} disabled={save.isPending}>Annuler</Button><Button onClick={submit} disabled={save.isPending}>{save.isPending ? "Enregistrement…" : "Enregistrer"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
