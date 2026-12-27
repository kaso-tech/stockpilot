import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cleanAxes, defaultAxes, toCents, validMoney, VariantAxesEditor, type AxisDraft } from "@/components/VariantAxesEditor";
import { formatCurrency } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { formatQuantity, parseQuantity, roundQty } from "@shared/quantity";
import { MAX_VARIANTS_PER_MODEL, variantCombinations, variantKey, variantLabel, variantReference, type VariantValues } from "@shared/variants";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

type RowDraft = { include: boolean; reference?: string; price: string };
const bucketId = (bucket: { warehouseId: number; lotId: number | null }) => `${bucket.warehouseId}:${bucket.lotId ?? "-"}`;

/**
 * Ajout de variantes à un produit vendu seul : il devient l'une des variantes (il garde son stock, ses ventes,
 * sa référence et son code-barres) et son stock actuel peut être réparti entre les variantes.
 */
export function ConvertToVariantsDialog({ open, productId, onClose, onDone }: { open: boolean; productId: number; onClose: () => void; onDone: (modelId: number) => void }) {
  const utils = trpc.useUtils();
  const source = trpc.productModels.conversionSource.useQuery({ productId }, { enabled: open });
  const product = source.data?.product;
  const buckets = source.data?.buckets ?? [];
  const serials = source.data?.serials ?? [];
  const [modelName, setModelName] = useState("");
  const [baseReference, setBaseReference] = useState("");
  const [axes, setAxes] = useState<AxisDraft[]>(defaultAxes);
  const [current, setCurrent] = useState<VariantValues>({});
  const [rows, setRows] = useState<Record<string, RowDraft>>({});
  const [moves, setMoves] = useState<Record<string, Record<string, string>>>({});
  const [serialOwner, setSerialOwner] = useState<Record<number, string>>({});

  useEffect(() => {
    if (!open || !product) return;
    setModelName(product.name); setBaseReference(product.reference); setAxes(defaultAxes()); setCurrent({}); setRows({}); setMoves({}); setSerialOwner({});
  }, [open, product?.id]);

  const clean = useMemo(() => cleanAxes(axes), [axes]);
  // Valeurs du produit actuel : la première valeur de chaque axe tant qu'il n'en a pas choisi d'autre.
  const currentValues = useMemo(() => Object.fromEntries(clean.map(axis => [axis.id, axis.values.includes(current[axis.id] ?? "") ? current[axis.id]! : axis.values[0]!])) as VariantValues, [clean, current]);
  const currentKey = variantKey(clean, currentValues);
  const combos = useMemo(() => variantCombinations(clean), [clean]);
  const others = combos.filter(values => variantKey(clean, values) !== currentKey);
  const rowOf = (values: VariantValues): RowDraft => rows[variantKey(clean, values)] ?? { include: true, price: "" };
  const patchRow = (values: VariantValues, patch: Partial<RowDraft>) => setRows(state => ({ ...state, [variantKey(clean, values)]: { ...rowOf(values), ...patch } }));
  const selected = others.filter(values => rowOf(values).include);
  const referenceOf = (values: VariantValues) => rowOf(values).reference ?? variantReference(baseReference, clean, values);
  const quantityOf = (key: string, bucket: string) => parseQuantity(moves[key]?.[bucket] ?? "") ?? 0;
  const remaining = (bucket: { warehouseId: number; lotId: number | null; quantity: number }) => roundQty(bucket.quantity - selected.reduce((sum, values) => sum + quantityOf(variantKey(clean, values), bucketId(bucket)), 0));
  const overdrawn = buckets.some(bucket => remaining(bucket) < 0);
  const ownerOf = (serialId: number) => { const key = serialOwner[serialId]; return key && selected.some(values => variantKey(clean, values) === key) ? key : currentKey; };

  const convert = trpc.productModels.convertProduct.useMutation({
    onSuccess: result => { void utils.products.invalidate(); void utils.productModels.invalidate(); toast.success(`${result.productIds.length} variantes : le stock est réparti.`); onDone(result.modelId); },
    onError: error => toast.error(error.message),
  });

  const submit = () => {
    if (!product) return;
    if (modelName.trim().length < 2) return toast.error("Donnez un nom au modèle.");
    if (!baseReference.trim()) return toast.error("Indiquez une base de référence.");
    if (!clean.length) return toast.error("Ajoutez au moins un axe avec des valeurs.");
    if (!selected.length) return toast.error("Gardez au moins une autre variante.");
    if (combos.length > MAX_VARIANTS_PER_MODEL) return toast.error(`${MAX_VARIANTS_PER_MODEL} variantes au maximum.`);
    if (overdrawn) return toast.error("La répartition dépasse le stock disponible.");
    const badPrice = selected.find(values => rowOf(values).price.trim() && !validMoney(rowOf(values).price));
    if (badPrice) return toast.error(`${variantLabel(clean, badPrice)} : prix invalide.`);
    for (const values of selected) for (const bucket of buckets) {
      const raw = moves[variantKey(clean, values)]?.[bucketId(bucket)] ?? "";
      const value = parseQuantity(raw);
      if (raw.trim() && (value === null || value < 0)) return toast.error(`${variantLabel(clean, values)} : quantité invalide.`);
      if (value && !product.decimalQuantities && !Number.isInteger(value)) return toast.error(`${variantLabel(clean, values)} : ce produit se compte à l’unité.`);
    }
    convert.mutate({
      productId: product.id, modelName: modelName.trim(), baseReference: baseReference.trim(), axes: clean, values: currentValues,
      variants: selected.map(values => {
        const key = variantKey(clean, values);
        const row = rowOf(values);
        return {
          values, reference: referenceOf(values), ...(row.price.trim() ? { retailPriceCents: toCents(row.price) } : {}), initialQuantity: 0,
          moves: buckets.map(bucket => ({ warehouseId: bucket.warehouseId, lotId: bucket.lotId, quantity: quantityOf(key, bucketId(bucket)) })).filter(move => move.quantity > 0),
          serialIds: serials.filter(serial => ownerOf(serial.id) === key).map(serial => serial.id),
        };
      }),
    });
  };

  const unit = product?.unit ?? "";
  const hasStock = buckets.length > 0 || serials.length > 0;
  return <Dialog open={open} onOpenChange={value => !value && !convert.isPending && onClose()}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle>Ajouter des variantes{product ? ` — ${product.name}` : ""}</DialogTitle>
        <DialogDescription>Le produit devient l’une des variantes : il garde son stock, ses ventes, sa référence et son code-barres. Les nouvelles variantes reprennent ses réglages (catégorie, prix, TVA, paliers…).</DialogDescription>
      </DialogHeader>
      {!product ? <p className="py-8 text-center text-sm text-muted-foreground">{source.error?.message ?? "Chargement…"}</p> : <>
        <section className="grid gap-3 sm:grid-cols-2">
          <Field label="Nom du modèle *"><Input value={modelName} maxLength={160} onChange={event => setModelName(event.target.value)} /></Field>
          <Field label="Base des nouvelles références *"><Input value={baseReference} maxLength={40} onChange={event => setBaseReference(event.target.value.toUpperCase())} /></Field>
        </section>

        <VariantAxesEditor axes={axes} onChange={setAxes} />

        {clean.length > 0 && <section className="space-y-2 rounded-xl border border-primary/25 bg-primary-soft/40 p-3">
          <h3 className="text-sm font-semibold">« {product.name} » ({product.reference}) correspond à</h3>
          <div className="flex flex-wrap gap-3">{clean.map(axis => <label key={axis.id} className="space-y-1 text-xs text-muted-foreground">{axis.name}<select aria-label={`Valeur actuelle : ${axis.name}`} value={currentValues[axis.id]} onChange={event => setCurrent(state => ({ ...state, [axis.id]: event.target.value }))} className="block h-9 min-w-28 rounded-md border border-border bg-card px-2 text-sm text-foreground">{axis.values.map(value => <option key={value} value={value}>{value}</option>)}</select></label>)}</div>
        </section>}

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Nouvelles variantes · {selected.length}</h3>
          {others.length ? <div className="max-h-72 overflow-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted text-xs text-muted-foreground"><tr><th className="w-8 p-2"></th><th className="p-2 text-left">Variante</th><th className="p-2 text-left">Référence</th><th className="p-2 text-left">Prix</th></tr></thead>
              <tbody className="divide-y divide-border">{others.map(values => { const row = rowOf(values); return <tr key={variantKey(clean, values)} className={row.include ? "" : "opacity-50"}>
                <td className="p-2"><input type="checkbox" aria-label="Créer cette variante" checked={row.include} onChange={event => patchRow(values, { include: event.target.checked })} /></td>
                <td className="whitespace-nowrap p-2 font-medium">{variantLabel(clean, values)}</td>
                <td className="p-2"><Input className="h-8 min-w-32" value={referenceOf(values)} maxLength={80} disabled={!row.include} onChange={event => patchRow(values, { reference: event.target.value.toUpperCase() })} /></td>
                <td className="p-2"><Input className="h-8 w-28" inputMode="decimal" value={row.price} disabled={!row.include} onChange={event => patchRow(values, { price: event.target.value })} placeholder={String(product.retailPriceCents / 100)} /></td>
              </tr>; })}</tbody>
            </table>
          </div> : <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Ajoutez des valeurs aux axes pour voir les variantes.</p>}
        </section>

        {hasStock && selected.length > 0 && <section className="space-y-2">
          <div><h3 className="text-sm font-semibold">Répartition du stock actuel</h3><p className="text-xs text-muted-foreground">Indiquez ce qui, dans le stock déjà enregistré, appartient à chaque variante. Le reste demeure sur « {variantLabel(clean, currentValues)} ».</p></div>
          {buckets.length > 0 && <div className="overflow-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted text-xs text-muted-foreground"><tr><th className="p-2 text-left">Variante</th>{buckets.map(bucket => <th key={bucketId(bucket)} className="p-2 text-left font-medium"><span className="block text-foreground">{bucket.warehouseName}</span>{bucket.lotNumber ? <span className="block">Lot {bucket.lotNumber}{bucket.expiryDate ? ` · ${bucket.expiryDate}` : ""}</span> : null}<span className="block">{formatQuantity(bucket.quantity)} {unit}</span></th>)}</tr></thead>
              <tbody className="divide-y divide-border">
                <tr className="bg-primary-soft/30"><td className="whitespace-nowrap p-2 font-medium">{variantLabel(clean, currentValues)} <span className="text-xs font-normal text-muted-foreground">(produit actuel)</span></td>{buckets.map(bucket => { const left = remaining(bucket); return <td key={bucketId(bucket)} className={`p-2 font-semibold ${left < 0 ? "text-destructive" : ""}`}>{formatQuantity(left)}</td>; })}</tr>
                {selected.map(values => { const key = variantKey(clean, values); return <tr key={key}><td className="whitespace-nowrap p-2">{variantLabel(clean, values)}</td>{buckets.map(bucket => <td key={bucketId(bucket)} className="p-2"><Input aria-label={`${variantLabel(clean, values)} · ${bucket.warehouseName}${bucket.lotNumber ? ` · lot ${bucket.lotNumber}` : ""}`} className="h-8 w-24" inputMode={product.decimalQuantities ? "decimal" : "numeric"} placeholder="0" value={moves[key]?.[bucketId(bucket)] ?? ""} onChange={event => setMoves(state => ({ ...state, [key]: { ...state[key], [bucketId(bucket)]: event.target.value } }))} /></td>)}</tr>; })}
              </tbody>
            </table>
          </div>}
          {overdrawn && <p className="text-xs text-destructive">La répartition dépasse le stock d’un entrepôt ou d’un lot.</p>}
          {serials.length > 0 && <div className="max-h-72 space-y-1 overflow-auto rounded-xl border border-border p-2">
            {serials.map(serial => <div key={serial.id} className="flex items-center justify-between gap-3 rounded-lg px-2 py-1 text-sm hover:bg-muted/50"><span className="font-mono">{serial.serialNumber}<span className="ml-2 font-sans text-xs text-muted-foreground">{serial.warehouseName ?? ""}</span></span>
              <select aria-label={`Variante du numéro ${serial.serialNumber}`} value={ownerOf(serial.id)} onChange={event => setSerialOwner(state => ({ ...state, [serial.id]: event.target.value }))} className="h-8 rounded-md border border-border bg-card px-2 text-sm"><option value={currentKey}>{variantLabel(clean, currentValues)}</option>{selected.map(values => <option key={variantKey(clean, values)} value={variantKey(clean, values)}>{variantLabel(clean, values)}</option>)}</select>
            </div>)}
          </div>}
        </section>}
        {!hasStock && <p className="text-xs text-muted-foreground">Aucun stock à répartir : les nouvelles variantes démarrent à zéro.</p>}
        <p className="text-xs text-muted-foreground">Prix laissé vide : celui du produit ({formatCurrency(product.retailPriceCents)}).</p>
      </>}
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={convert.isPending}>Annuler</Button>
        <Button onClick={submit} disabled={convert.isPending || !product || !selected.length || overdrawn}>{convert.isPending ? "Enregistrement…" : `Créer ${selected.length} variante(s)`}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">{label}</Label>{children}</div>;
}
