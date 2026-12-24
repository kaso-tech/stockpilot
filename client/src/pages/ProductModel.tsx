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
import { formatCurrency } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { can } from "@shared/permissions";
import { variantKey, type VariantAxis, type VariantValues } from "@shared/variants";
import { Edit3, Layers, Link2, Plus, Unlink } from "lucide-react";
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
  const refresh = () => { void utils.productModels.invalidate(); void utils.products.invalidate(); };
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

  return <div className="mx-auto flex max-w-[1200px] flex-col gap-5">
    <PageHeader backHref="/produits" backLabel="Produits" title={data.model.name} description={`${variants.length} variante(s) · ${axes.map(axis => `${axis.name} (${axis.values.length})`).join(" × ")} · référence ${data.model.baseReference}`}
      actions={canManage ? <div className="flex flex-wrap gap-2">
        <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Ajouter des variantes</Button>
        <Button variant="outline" onClick={() => setEditing(true)}><Edit3 className="h-4 w-4" />Modifier</Button>
        <Button variant="outline" onClick={() => setAttaching(true)}><Link2 className="h-4 w-4" />Rattacher un produit</Button>
      </div> : undefined} />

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
      {axes.length === 2 ? <div className="overflow-x-auto p-4">
        <table className="border-separate border-spacing-1.5 text-sm">
          <thead><tr><th className="pr-3 text-left text-xs font-medium text-muted-foreground">{rowAxis.name} \ {colAxis.name}</th>{colAxis.values.map(value => <th key={value} className="min-w-16 text-xs font-semibold">{value}</th>)}<th className="min-w-16 text-xs font-semibold text-muted-foreground">Total</th></tr></thead>
          <tbody>{rowAxis.values.map(row => { const rowVariants = colAxis.values.map(col => byKey.get(variantKey(axes, { [rowAxis.id]: row, [colAxis.id]: col }))); return <tr key={row}>
            <th className="whitespace-nowrap pr-3 text-left font-semibold">{row}</th>
            {rowVariants.map((variant, index) => <td key={index}>{variant ? <Link href={`/produits/${variant.id}`} className={`grid h-11 place-items-center rounded-lg border font-semibold ${quantityOf(variant) <= 0 ? "border-destructive/30 bg-destructive-soft text-destructive" : quantityOf(variant) <= variant.minimumQuantity ? "border-warning/30 bg-warning-soft text-warning" : "border-border bg-card hover:border-primary"}`}>{quantityOf(variant)}</Link> : <span className="grid h-11 place-items-center rounded-lg border border-dashed border-border text-faint">—</span>}</td>)}
            <td className="text-center font-semibold text-muted-foreground">{rowVariants.reduce((sum, variant) => sum + (variant ? quantityOf(variant) : 0), 0)}</td>
          </tr>; })}</tbody>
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
    {canManage && <div className="flex justify-end"><Button variant="ghost" className="text-destructive" onClick={() => setUngrouping(true)}>Dissoudre le modèle</Button></div>}

    {template && <VariantModelDialog open={adding} onClose={() => setAdding(false)} onDone={() => setAdding(false)} existing={{ id: data.model.id, name: data.model.name, baseReference: data.model.baseReference, axes, variants, productType: template.productType, purchasePriceCents: template.purchasePriceCents, retailPriceCents: template.retailPriceCents }} />}
    {editing && <EditModelDialog model={data.model} template={template} categories={categories} units={units} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); refresh(); }} />}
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
      <ApplyRow checked={applyPrice} onChecked={setApplyPrice} label="Prix de vente (FCFA)"><Input inputMode="decimal" value={price} disabled={!applyPrice} onChange={event => setPrice(event.target.value)} /></ApplyRow>
      <ApplyRow checked={applyCost} onChecked={setApplyCost} label="Coût d’achat (FCFA)"><Input inputMode="decimal" value={cost} disabled={!applyCost} onChange={event => setCost(event.target.value)} /></ApplyRow>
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
