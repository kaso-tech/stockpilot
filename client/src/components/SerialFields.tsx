import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { normalizeSerialNumbers, parseSerialList, serialKey } from "@shared/serials";
import { Check, ScanBarcode, Search } from "lucide-react";
import { useMemo, useState } from "react";

/** Contrôle local d'une saisie : renvoie le message d'erreur à afficher, ou null. */
export function serialInputError(values: readonly string[], expected?: number): string | null {
  try { normalizeSerialNumbers(values, expected); return null; } catch (error) { return error instanceof Error ? error.message : "Numéros invalides."; }
}

/**
 * Saisie de numéros entrants : une ligne par unité. Une douchette envoie le numéro puis « Entrée » :
 * chaque scan ajoute donc une ligne.
 */
export function SerialEntry({ value, onChange, expected, label = "Numéros de série" }: { value: string; onChange: (text: string, serials: string[]) => void; expected?: number; label?: string }) {
  const serials = parseSerialList(value);
  const error = serials.length ? serialInputError(serials) : null;
  const countTone = expected !== undefined && serials.length !== expected ? "text-warning" : "text-muted-foreground";
  return <div className="space-y-1.5">
    <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-1.5 text-sm font-medium"><ScanBarcode className="h-4 w-4 text-primary" />{label} *</span><span className={`text-xs font-semibold ${countTone}`}>{serials.length}{expected !== undefined ? ` / ${expected}` : ""} saisi(s)</span></div>
    <Textarea rows={Math.min(8, Math.max(3, serials.length + 1))} value={value} onChange={event => onChange(event.target.value, parseSerialList(event.target.value))} className="font-mono text-sm" placeholder={"Un numéro par ligne (IMEI, numéro de série…)\nScannez-les l’un après l’autre."} aria-label={label} />
    {error && <p className="text-xs font-medium text-destructive">{error}</p>}
  </div>;
}

/** Choix des unités en stock d'un produit dans un entrepôt (sortie, vente, transfert, retour). */
export function SerialChooser({ productId, warehouseId, selected, onChange, max, exclude = [] }: { productId: number; warehouseId: number; selected: string[]; onChange: (serials: string[]) => void; max?: number; exclude?: readonly string[] }) {
  const { data, isLoading } = trpc.serials.available.useQuery({ productId, warehouseId }, { enabled: productId > 0 && warehouseId > 0 });
  const [search, setSearch] = useState("");
  const excluded = useMemo(() => new Set(exclude.map(serialKey)), [exclude]);
  const chosen = new Set(selected.map(serialKey));
  const serials = (data?.serials ?? []).filter(row => !excluded.has(serialKey(row.serialNumber)) || chosen.has(serialKey(row.serialNumber)));
  const shown = search.trim() ? serials.filter(row => serialKey(row.serialNumber).includes(serialKey(search))) : serials;
  const toggle = (serial: string) => {
    if (chosen.has(serialKey(serial))) onChange(selected.filter(item => serialKey(item) !== serialKey(serial)));
    else if (max === undefined || selected.length < max) onChange([...selected, serial]);
  };
  // Scan dans le champ de recherche : un numéro exact est coché directement.
  const pickExact = () => {
    const match = serials.find(row => serialKey(row.serialNumber) === serialKey(search));
    if (match) { if (!chosen.has(serialKey(match.serialNumber))) toggle(match.serialNumber); setSearch(""); }
  };
  if (isLoading) return <p className="text-sm text-muted-foreground">Chargement des numéros…</p>;
  return <div className="space-y-2">
    <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-1.5 text-sm font-medium"><ScanBarcode className="h-4 w-4 text-primary" />Unités choisies</span><span className="text-xs font-semibold text-muted-foreground">{selected.length}{max !== undefined ? ` / ${max}` : ""}</span></div>
    {serials.length > 6 && <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); pickExact(); } }} placeholder="Chercher ou scanner un numéro" className="pl-9 font-mono" aria-label="Chercher un numéro de série" /></div>}
    {!serials.length ? <p className="rounded-lg border border-dashed border-border px-3 py-3 text-sm text-muted-foreground">Aucune unité numérotée en stock dans cet entrepôt.</p>
      : <div className="grid max-h-56 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">{shown.map(row => { const on = chosen.has(serialKey(row.serialNumber)); const full = !on && max !== undefined && selected.length >= max; return <button key={row.id} type="button" disabled={full} onClick={() => toggle(row.serialNumber)} className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left font-mono text-sm transition ${on ? "border-primary bg-primary/10 text-foreground" : "border-border bg-card hover:border-primary/50"} disabled:opacity-40`} aria-pressed={on}><span className="truncate">{row.serialNumber}</span>{on && <Check className="h-4 w-4 shrink-0 text-primary" />}</button>; })}</div>}
    {(data?.untracked ?? 0) > 0 && <p className="text-xs text-muted-foreground">{data!.untracked} unité(s) sans numéro en stock (stock d’avant le suivi par numéro).</p>}
  </div>;
}

/** Panier : choix des unités vendues (IMEI…) d'un produit à numéros de série. */
export function SerialPickDialog({ productId, productName, warehouseId, initial, exclude = [], onConfirm, onAddWithout, onClose }: { productId: number; productName: string; warehouseId: number; initial: string[]; exclude?: readonly string[]; onConfirm: (serials: string[]) => void; onAddWithout?: () => void; onClose: () => void }) {
  const [selected, setSelected] = useState<string[]>(initial);
  return <Dialog open onOpenChange={open => !open && onClose()}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader><DialogTitle>{productName}</DialogTitle><DialogDescription>Touchez ou scannez le numéro de chaque unité remise au client : il sera imprimé sur le ticket avec la garantie.</DialogDescription></DialogHeader>
      <SerialChooser productId={productId} warehouseId={warehouseId} selected={selected} exclude={exclude} onChange={setSelected} />
      <DialogFooter className="gap-2 sm:justify-between">
        {onAddWithout ? <Button variant="ghost" onClick={onAddWithout}>Ajouter sans choisir</Button> : <span />}
        <Button onClick={() => onConfirm(selected)}>{selected.length ? `Valider ${selected.length} unité(s)` : "Valider"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

/** Numéros choisis, affichés sous la ligne du panier. */
export function CartSerials({ serials, onEdit }: { serials?: readonly string[]; onEdit?: () => void }) {
  return <div className="mt-1 flex flex-wrap items-center gap-1">
    {serials?.map(serial => <span key={serial} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">{serial}</span>)}
    {onEdit && <button type="button" onClick={onEdit} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"><ScanBarcode className="h-3 w-3" />{serials?.length ? "Modifier" : "Choisir le n° de série"}</button>}
  </div>;
}
