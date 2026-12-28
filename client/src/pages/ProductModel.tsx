import { VariantSalesPanel } from "@/components/VariantSalesPanel";
import { EmptyState, PageHeader, Panel, StatCard, StatGrid } from "@/components/page";
import { SearchableSelect } from "@/components/SearchableSelect";
import { VariantModelDialog } from "@/components/VariantModelDialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/_core/hooks/useAuth";
import { formatCurrency, currencyLabel } from "@/lib/format";
import { downloadCsv } from "@/lib/csv";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { trpc } from "@/lib/trpc";
import { can } from "@shared/permissions";
import { variantKey, type VariantAxis, type VariantValues } from "@shared/variants";
import { Download, Edit3, Layers, Link2, PackagePlus, Plus, Unlink } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Link, useLocation, useRoute } from "wouter";

type Variant = { id: number; reference: string; label: string; name: string; quantity: number; minimumQuantity: number; retailPriceCents: number; purchasePriceCents: number; unit: string; productType: string; variantValues: VariantValues | null; stocks: Array<{ warehouseId: number; quantity: number }> };

/** Page d'un modèle à variantes : grille de stock (Taille × Couleur), variantes et actions communes. */
export default function ProductModel() {
  const [, params] = useRoute("/produits/modeles/:id");
  const [, setLocation] = useLocation();
  const id = Number(params?.id);
  const { user } = useAuth();
  const { activeWarehouseId } = useActiveWarehouse();
  const canManage = can(user?.role, "catalog.manage", user?.permissions);
  const utils = trpc.useUtils();
  const { data, isLoading, error } = trpc.productModels.get.useQuery({ id }, { enabled: id > 0 });
  const { data: categories = [] } = trpc.categories.list.useQuery(undefined, { enabled: canManage });
  const { data: units = [] } = trpc.units.list.useQuery(undefined, { enabled: canManage });
  const [scope, setScope] = useState("all");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [ungrouping, setUngrouping] = useState(false);
  const [receiving, setReceiving] = useState(false);
  // Entrée de stock : mêmes droits que les mouvements (pas pour un vendeur).
  const canReceive = can(user?.role, "stock.adjust", user?.permissions) && user?.role !== "seller";
  const refresh = () => { void utils.productModels.invalidate(); void utils.products.invalidate(); void utils.movements.list.invalidate(); };
  const detach = trpc.productModels.detachProduct.useMutation({ onSuccess: () => { refresh(); toast.success("Variante retirée du modèle : elle reste un produit vendu seul."); }, onError: err => toast.error(err.message) });
  const ungroup = trpc.productModels.ungroup.useMutation({ onSuccess: () => { refresh(); toast.success("Modèle dissous : les variantes restent des produits."); setLocation("/produits"); }, onError: err => toast.error(err.message) });

  const variants = (data?.variants ?? []) as Variant[];
  const quantityOf = (variant: Variant) => scope === "all" ? variant.quantity : variant.stocks.find(stock => stock.warehouseId === Number(scope))?.quantity ?? 0;
  const axes = (data?.model.axes ?? []) as VariantAxis[];
  const byKey = useMemo(() => new Map(variants.map(variant => [variantKey(axes, variant.variantValues), variant])), [axes, variants]);
  const [rowAxis, colAxis] = axes.length === 2 && axes[1]!.values.length > axes[0]!.values.length ? [axes[1]!, axes[0]!] : [axes[0]!, axes[1]!];
  if (isLoading) return <p className="p-6 text-sm text-muted-foreground">Chargement…</p>;
  if (error || !data) return <EmptyState icon={Layers} title="Modèle introuvable" action={<Button variant="outline" onClick={() => setLocation("/produits")}>Retour aux produits</Button>} />;
  const total = variants.reduce((sum, variant) => sum + quantityOf(variant), 0);
  const outOfStock = variants.filter(variant => quantityOf(variant) <= 0).length;
  const prices = variants.map(variant => variant.retailPriceCents);
  const template = variants[0];
  const scopeName = scope === "all" ? "tous-entrepots" : data.warehouses.find(warehouse => warehouse.id === Number(scope))?.name ?? "entrepot";
  const exportCsv = () => downloadCsv(`stock-${data.model.name}-${scopeName}.csv`.replace(/\s+/g, "-").toLowerCase(), [...axes.map(axis => axis.name), "Référence", "Prix de vente", "Stock", "Seuil d’alerte"], variants.map(variant => [...axes.map(axis => variant.variantValues?.[axis.id] ?? ""), variant.reference, variant.retailPriceCents / 100, quantityOf(variant), variant.minimumQuantity]));

  return <div className="mx-auto flex max-w-[1200px] flex-col gap-5">
    <PageHeader backHref="/produits" backLabel="Produits" title={data.model.name} description={`${variants.length} variante(s) · ${axes.map(axis => `${axis.name} (${axis.values.length})`).join(" × ")} · référence ${data.model.baseReference}`}
      actions={canManage ? <div className="flex flex-wrap gap-2">
        <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Ajouter des variantes</Button>
        <Button variant="outline" onClick={() => setEditing(true)}><Edit3 className="h-4 w-4" />Modifier</Button>
        <Button variant="outline" onClick={() => setAttaching(true)}><Link2 className="h-4 w-4" />Rattacher un produit</Button>
        {canReceive && <Button variant="outline" onClick={() => setReceiving(true)}><PackagePlus className="h-4 w-4" />Entrée par grille</Button>}
        <Button variant="outline" onClick={exportCsv}><Download className="h-4 w-4" />Exporter</Button>
      </div> : <div className="flex gap-2">{canReceive && <Button variant="outline" onClick={() => setReceiving(true)}><PackagePlus className="h-4 w-4" />Entrée par grille</Button>}<Button variant="outline" onClick={exportCsv}><Download className="h-4 w-4" />Exporter</Button></div>} />

    <StatGrid>
      <StatCard label="Variantes" value={String(variants.length)} />
      <StatCard label="Stock" value={String(total)} note={scope === "all" ? "Tous entrepôts" : data.warehouses.find(warehouse => warehouse.id === Number(scope))?.name} />
      <StatCard label="En rupture" value={String(outOfStock)} tone={outOfStock ? "warning" : "default"} />
      <StatCard label="Prix de vente" value={prices.length ? formatCurrency(Math.min(...prices)) : "—"} note={prices.length && Math.max(...prices) !== Math.min(...prices) ? `jusqu’à ${formatCurrency(Math.max(...prices))}` : "Prix unique"} />
    </StatGrid>

    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">Stock par variante</h2>
        {data.warehouses.length > 1 && <div className="w-56"><SearchableSelect ariaLabel="Entrepôt" value={scope} onValueChange={setScope} options={[{ value: "all", label: "Tous les entrepôts" }, ...data.warehouses.map(warehouse => ({ value: String(warehouse.id), label: warehouse.name }))]} /></div>}
      </div>
      <div className="flex flex-col gap-2 border-b border-border px-4 py-3">{axes.map(axis => <div key={axis.id} className="flex flex-wrap items-center gap-1.5"><span className="mr-1 w-24 shrink-0 text-xs font-semibold text-muted-foreground">Par {axis.name.toLocaleLowerCase("fr")}</span>{axis.values.map(value => { const matching = variants.filter(variant => variant.variantValues?.[axis.id] === value); if (!matching.length) return null; const quantity = matching.reduce((sum, variant) => sum + quantityOf(variant), 0); return <span key={value} className={`rounded-full px-2.5 py-1 text-xs font-medium ${quantity <= 0 ? "bg-destructive-soft text-destructive" : "bg-muted text-foreground"}`}>{value} <strong>{quantity}</strong></span>; })}</div>)}</div>
      {axes.length === 2 ? <div className="overflow-x-auto p-4">
        <table className="border-separate border-spacing-1.5 text-sm">
          <thead><tr><th className="pr-3 text-left text-xs font-medium text-muted-foreground">{rowAxis.name} \ {colAxis.name}</th>{colAxis.values.map(value => <th key={value} className="min-w-16 text-xs font-semibold">{value}</th>)}<th className="min-w-16 text-xs font-semibold text-muted-foreground">Total</th></tr></thead>
          <tbody>{rowAxis.values.map(row => { const rowVariants = colAxis.values.map(col => byKey.get(variantKey(axes, { [rowAxis.id]: row, [colAxis.id]: col }))); return <tr key={row}>
            <th className="whitespace-nowrap pr-3 text-left font-semibold">{row}</th>
            {rowVariants.map((variant, index) => <td key={index}>{variant ? <Link href={`/produits/${variant.id}`} className={`grid h-11 place-items-center rounded-lg border font-semibold ${quantityOf(variant) <= 0 ? "border-destructive/30 bg-destructive-soft text-destructive" : quantityOf(variant) <= variant.minimumQuantity ? "border-warning/30 bg-warning-soft text-warning" : "border-border bg-card hover:border-primary"}`}>{quantityOf(variant)}</Link> : <span className="grid h-11 place-items-center rounded-lg border border-dashed border-border text-faint">—</span>}</td>)}
            <td className="text-center font-semibold text-muted-foreground">{rowVariants.reduce((sum, variant) => sum + (variant ? quantityOf(variant) : 0), 0)}</td>
          </tr>; })}</tbody>
          <tfoot><tr><th className="pr-3 pt-1 text-left text-xs font-semibold text-muted-foreground">Total</th>{colAxis.values.map(col => <td key={col} className="pt-1 text-center font-semibold text-muted-foreground">{rowAxis.values.reduce((sum, row) => { const variant = byKey.get(variantKey(axes, { [rowAxis.id]: row, [colAxis.id]: col })); return sum + (variant ? quantityOf(variant) : 0); }, 0)}</td>)}<td className="pt-1 text-center font-bold">{total}</td></tr></tfoot>
        </table>
        <p className="mt-2 text-xs text-muted-foreground">Rouge : rupture · orange : au seuil d’alerte. Touchez une case pour ouvrir la variante.</p>
      </div> : null}
      <ul className="divide-y divide-border border-t border-border">
        {variants.map(variant => <li key={variant.id} className="flex items-center gap-2 px-4 py-3 sm:gap-3">
          <Link href={`/produits/${variant.id}`} className="min-w-0 flex-1"><p className="text-sm font-semibold hover:text-primary">{variant.label}</p><p className="text-xs text-muted-foreground">{variant.reference}{variant.productType === "lot" ? " · suivi par lot" : ""}</p></Link>
          <div className="text-right sm:flex sm:items-center sm:gap-3"><p className="text-sm font-medium sm:w-28">{formatCurrency(variant.retailPriceCents)}</p><p className={`text-xs font-semibold sm:w-20 sm:text-sm ${quantityOf(variant) <= 0 ? "text-destructive" : "text-muted-foreground sm:text-foreground"}`}>{quantityOf(variant)} {variant.unit}</p></div>
          {canManage && <div className="flex gap-1">
            <Button size="sm" variant="ghost" aria-label={`Modifier ${variant.label}`} title="Modifier" onClick={() => setLocation(`/produits?modifier=${variant.id}`)}><Edit3 className="h-4 w-4" /></Button>
            <Button size="sm" variant="ghost" aria-label={`Retirer ${variant.label} du modèle`} title="Retirer du modèle" disabled={detach.isPending} onClick={() => detach.mutate({ productId: variant.id })}><Unlink className="h-4 w-4" /></Button>
          </div>}
        </li>)}
      </ul>
    </Panel>
    <VariantSalesPanel modelId={data.model.id} modelName={data.model.name} axes={axes} warehouseId={scope === "all" ? undefined : Number(scope)} />
    {canManage && <div className="flex justify-end"><Button variant="ghost" className="text-destructive" onClick={() => setUngrouping(true)}>Dissoudre le modèle</Button></div>}

    {template && <VariantModelDialog open={adding} onClose={() => setAdding(false)} onDone={() => setAdding(false)} existing={{ id: data.model.id, name: data.model.name, baseReference: data.model.baseReference, axes, variants, productType: template.productType, purchasePriceCents: template.purchasePriceCents, retailPriceCents: template.retailPriceCents }} />}
    {editing && <EditModelDialog model={data.model} template={template} categories={categories} units={units} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); refresh(); }} />}
    {receiving && <GridEntryDialog modelId={data.model.id} name={data.model.name} axes={axes} variants={variants} warehouses={data.warehouses} defaultWarehouseId={scope === "all" ? activeWarehouseId : Number(scope)} onClose={() => setReceiving(false)} onSaved={() => { setReceiving(false); refresh(); }} />}
    {attaching && <AttachDialog modelId={data.model.id} axes={axes} onClose={() => setAttaching(false)} onSaved={() => { setAttaching(false); refresh(); }} />}
    <AlertDialog open={ungrouping} onOpenChange={setUngrouping}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Dissoudre « {data.model.name} » ?</AlertDialogTitle><AlertDialogDescription>Les {variants.length} variantes deviennent des produits vendus séparément. Stock, prix et historique sont conservés.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Annuler</AlertDialogCancel><AlertDialogAction onClick={() => ungroup.mutate({ id: data.model.id })}>Dissoudre</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </div>;
}

function EditModelDialog({ model, template, categories, units, onClose, onSaved }: { model: { id: number; name: string; baseReference: string }; template?: Variant & { category?: string; unit: string }; categories: Array<{ id: number; name: string }>; units: Array<{ id: number; name: string }>; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(model.name);
  const [baseReference, setBaseReference] = useState(model.baseReference);
  const [applyPrice, setApplyPrice] = useState(false);
  const [price, setPrice] = useState(template ? String(template.retailPriceCents / 100) : "");
  const [applyCost, setApplyCost] = useState(false);
  const [cost, setCost] = useState(template ? String(template.purchasePriceCents / 100) : "");
  const [applyCategory, setApplyCategory] = useState(false);
  const [category, setCategory] = useState(String((template as any)?.category ?? ""));
  const update = trpc.productModels.update.useMutation({ onSuccess: () => { toast.success("Modèle mis à jour."); onSaved(); }, onError: error => toast.error(error.message) });
  const cents = (value: string) => Math.round(Number(value.replace(/\s/g, "").replace(",", ".")) * 100);
  const save = () => {
    const apply: Record<string, unknown> = {};
    if (applyPrice) { if (!Number.isFinite(cents(price)) || cents(price) < 0) return toast.error("Prix invalide."); apply.retailPriceCents = cents(price); }
    if (applyCost) { if (!Number.isFinite(cents(cost)) || cents(cost) < 0) return toast.error("Coût invalide."); apply.purchasePriceCents = cents(cost); }
    if (applyCategory) { if (category.trim().length < 2) return toast.error("Catégorie invalide."); apply.category = category.trim(); apply.unit = template?.unit ?? "pièce"; apply.categoryId = categories.find(item => item.name === category.trim())?.id; apply.unitId = units.find(item => item.name === template?.unit)?.id; }
    update.mutate({ id: model.id, name: name.trim(), baseReference: baseReference.trim(), ...(Object.keys(apply).length ? { apply } : {}) });
  };
  return <Dialog open onOpenChange={value => !value && onClose()}><DialogContent className="sm:max-w-lg">
    <DialogHeader><DialogTitle>Modifier le modèle</DialogTitle><DialogDescription>Le nom des variantes suit celui du modèle (« {name || model.name} — Noir / M »).</DialogDescription></DialogHeader>
    <div className="flex flex-col gap-3">
      <div className="space-y-1.5"><Label>Nom du modèle</Label><Input value={name} maxLength={160} onChange={event => setName(event.target.value)} /></div>
      <div className="space-y-1.5"><Label>Base de référence</Label><Input value={baseReference} maxLength={40} onChange={event => setBaseReference(event.target.value.toUpperCase())} /><p className="text-xs text-muted-foreground">Utilisée pour les prochaines variantes ; les références existantes ne changent pas.</p></div>
      <p className="pt-1 text-sm font-semibold">Appliquer à toutes les variantes</p>
      <ApplyRow checked={applyPrice} onChecked={setApplyPrice} label={`Prix de vente (${currencyLabel()})`}><Input inputMode="decimal" value={price} disabled={!applyPrice} onChange={event => setPrice(event.target.value)} /></ApplyRow>
      <ApplyRow checked={applyCost} onChecked={setApplyCost} label={`Coût d’achat (${currencyLabel()})`}><Input inputMode="decimal" value={cost} disabled={!applyCost} onChange={event => setCost(event.target.value)} /></ApplyRow>
      <ApplyRow checked={applyCategory} onChecked={setApplyCategory} label="Catégorie"><Input list="model-categories" value={category} disabled={!applyCategory} onChange={event => setCategory(event.target.value)} /><datalist id="model-categories">{categories.map(item => <option key={item.id} value={item.name} />)}</datalist></ApplyRow>
    </div>
    <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button onClick={save} disabled={update.isPending || name.trim().length < 2 || !baseReference.trim()}>{update.isPending ? "Enregistrement…" : "Enregistrer"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function ApplyRow({ checked, onChecked, label, children }: { checked: boolean; onChecked: (value: boolean) => void; label: string; children: React.ReactNode }) {
  return <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5"><Checkbox checked={checked} onCheckedChange={value => onChecked(value === true)} aria-label={label} /><Label className="text-sm font-normal">{label}</Label><span />{children}</div>;
}

function AttachDialog({ modelId, axes, onClose, onSaved }: { modelId: number; axes: VariantAxis[]; onClose: () => void; onSaved: () => void }) {
  const { data: candidates = [] } = trpc.productModels.attachable.useQuery();
  const [productId, setProductId] = useState("");
  const [values, setValues] = useState<VariantValues>({});
  const attach = trpc.productModels.attachProduct.useMutation({ onSuccess: () => { toast.success("Produit rattaché au modèle."); onSaved(); }, onError: error => toast.error(error.message) });
  const complete = Boolean(productId) && axes.every(axis => values[axis.id]);
  return <Dialog open onOpenChange={value => !value && onClose()}><DialogContent className="sm:max-w-lg">
    <DialogHeader><DialogTitle>Rattacher un produit existant</DialogTitle><DialogDescription>Le produit garde sa référence, son prix, son stock et son historique. Son nom est remplacé par celui de la variante (« Modèle — Taille / Couleur »).</DialogDescription></DialogHeader>
    <div className="flex flex-col gap-3">
      <div className="space-y-1.5"><Label>Produit</Label><SearchableSelect ariaLabel="Produit" value={productId} onValueChange={setProductId} placeholder="Choisir un produit" searchPlaceholder="Nom ou référence" options={candidates.map(product => ({ value: String(product.id), label: `${product.name} · ${product.reference}` }))} /></div>
      {axes.map(axis => <div key={axis.id} className="space-y-1.5"><Label>{axis.name}</Label><div className="flex flex-wrap gap-1.5">{axis.values.map(value => <button key={value} type="button" onClick={() => setValues(current => ({ ...current, [axis.id]: value }))} className={`rounded-lg border px-3 py-1.5 text-sm ${values[axis.id] === value ? "border-primary bg-primary-soft text-primary" : "border-border"}`}>{value}</button>)}</div></div>)}
      <p className="text-xs text-muted-foreground">Valeur absente ? Ajoutez-la d’abord avec « Ajouter des variantes » (sans créer de nouvelle variante).</p>
    </div>
    <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button disabled={!complete || attach.isPending} onClick={() => attach.mutate({ id: modelId, productId: Number(productId), values })}>Rattacher</Button></DialogFooter>
  </DialogContent></Dialog>;
}

/** Arrivage : quantité reçue saisie dans chaque case de la grille, validée en une fois. */
function GridEntryDialog({ modelId, name, axes, variants, warehouses, defaultWarehouseId, onClose, onSaved }: { modelId: number; name: string; axes: VariantAxis[]; variants: Variant[]; warehouses: Array<{ id: number; name: string }>; defaultWarehouseId: number | null; onClose: () => void; onSaved: () => void }) {
  const [warehouseId, setWarehouseId] = useState(String(defaultWarehouseId ?? warehouses[0]?.id ?? ""));
  const [reason, setReason] = useState("Arrivage");
  const [quantities, setQuantities] = useState<Record<number, string>>({});
  const [lotNumber, setLotNumber] = useState("");
  const [lotExpiry, setLotExpiry] = useState("");
  const receive = trpc.productModels.receiveGrid.useMutation({ onSuccess: result => { toast.success(`${result.units} unité(s) entrée(s) sur ${result.variants} variante(s).`); onSaved(); }, onError: error => toast.error(error.message) });
  const byKey = new Map(variants.map(variant => [variantKey(axes, variant.variantValues), variant]));
  const [rowAxis, colAxis] = axes.length === 2 && axes[1]!.values.length > axes[0]!.values.length ? [axes[1]!, axes[0]!] : [axes[0]!, axes[1]!];
  const lines = variants.map(variant => ({ productId: variant.id, quantity: Math.floor(Number(quantities[variant.id]) || 0) })).filter(line => line.quantity > 0);
  const invalid = Object.values(quantities).some(value => value.trim() !== "" && (!Number.isInteger(Number(value)) || Number(value) < 0));
  const needsLot = variants.some(variant => variant.productType === "lot");
  const units = lines.reduce((sum, line) => sum + line.quantity, 0);
  const input = (variant: Variant | undefined) => variant ? <Input aria-label={`Quantité ${variant.label}`} type="number" inputMode="numeric" min={0} className="h-10 w-16 text-center" value={quantities[variant.id] ?? ""} onChange={event => setQuantities(current => ({ ...current, [variant.id]: event.target.value }))} placeholder="0" /> : <span className="grid h-10 w-16 place-items-center rounded-md border border-dashed border-border text-faint">—</span>;
  const submit = () => {
    if (invalid) return toast.error("Les quantités doivent être des nombres entiers positifs.");
    if (!lines.length) return toast.error("Saisissez au moins une quantité.");
    if (needsLot && (!lotNumber.trim() || !lotExpiry)) return toast.error("Indiquez le lot et la date de péremption.");
    receive.mutate({ id: modelId, warehouseId: Number(warehouseId) || undefined, reason: reason.trim(), lines, ...(needsLot ? { lot: { lotNumber: lotNumber.trim(), expiryDate: lotExpiry } } : {}) });
  };
  return <Dialog open onOpenChange={value => !value && !receive.isPending && onClose()}><DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
    <DialogHeader><DialogTitle>Entrée par grille — {name}</DialogTitle><DialogDescription>Saisissez les quantités reçues dans chaque case ; chaque case remplie devient une entrée de stock tracée.</DialogDescription></DialogHeader>
    <div className="grid gap-3 sm:grid-cols-2">
      {warehouses.length > 1 && <div className="space-y-1.5"><Label>Entrepôt</Label><SearchableSelect ariaLabel="Entrepôt" value={warehouseId} onValueChange={setWarehouseId} options={warehouses.map(warehouse => ({ value: String(warehouse.id), label: warehouse.name }))} /></div>}
      <div className="space-y-1.5"><Label htmlFor="grid-reason">Motif</Label><Input id="grid-reason" value={reason} maxLength={200} onChange={event => setReason(event.target.value)} placeholder="Ex. Arrivage fournisseur du 24/12" /></div>
    </div>
    {axes.length === 2 ? <div className="overflow-x-auto"><table className="border-separate border-spacing-1.5 text-sm">
      <thead><tr><th className="pr-2 text-left text-xs font-medium text-muted-foreground">{rowAxis.name} \ {colAxis.name}</th>{colAxis.values.map(value => <th key={value} className="text-xs font-semibold">{value}</th>)}</tr></thead>
      <tbody>{rowAxis.values.filter(row => colAxis.values.some(col => byKey.has(variantKey(axes, { [rowAxis.id]: row, [colAxis.id]: col })))).map(row => <tr key={row}><th className="whitespace-nowrap pr-2 text-left font-semibold">{row}</th>{colAxis.values.map(col => <td key={col}>{input(byKey.get(variantKey(axes, { [rowAxis.id]: row, [colAxis.id]: col })))}</td>)}</tr>)}</tbody>
    </table></div> : <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{variants.map(variant => <label key={variant.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"><span className="text-sm font-medium">{variant.label}</span>{input(variant)}</label>)}</div>}
    {needsLot && <div className="grid gap-3 rounded-xl border border-warning/30 bg-warning-soft/40 p-3 sm:grid-cols-2"><div className="space-y-1.5"><Label>Numéro de lot *</Label><Input value={lotNumber} maxLength={80} onChange={event => setLotNumber(event.target.value)} /></div><div className="space-y-1.5"><Label>Date de péremption *</Label><Input type="date" value={lotExpiry} onChange={event => setLotExpiry(event.target.value)} /></div></div>}
    <DialogFooter><Button variant="outline" onClick={onClose} disabled={receive.isPending}>Annuler</Button><Button onClick={submit} disabled={receive.isPending || !units || reason.trim().length < 3}>{receive.isPending ? "Enregistrement…" : units ? `Entrer ${units} unité(s)` : "Entrer le stock"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
