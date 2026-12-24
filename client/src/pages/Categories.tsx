import { can } from "@shared/permissions";
import { ATTRIBUTE_TYPE_LABELS, ATTRIBUTE_TYPES, MAX_CATEGORY_ATTRIBUTES, type AttributeType, type CategoryAttribute } from "@shared/productTypes";
import { isTouchDevice } from "@/lib/utils";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { trpc } from "@/lib/trpc";
import { ArrowDown, ArrowUp, FolderPlus, ListPlus, Pencil, Tags, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Restricted } from "./AuditLog";

type Category = { id: number; name: string; attributes?: CategoryAttribute[] | null; expiryAlertDays?: number | null };
/** Ligne d'édition : les choix d'une liste sont saisis séparés par des virgules. */
type AttributeDraft = { id: string; label: string; type: AttributeType; options: string; required: boolean; showOnInvoice: boolean };

const newAttributeId = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const toDraft = (attribute: CategoryAttribute): AttributeDraft => ({ id: attribute.id, label: attribute.label, type: attribute.type, options: (attribute.options ?? []).join(", "), required: Boolean(attribute.required), showOnInvoice: Boolean(attribute.showOnInvoice) });
const fromDraft = (draft: AttributeDraft): CategoryAttribute => ({ id: draft.id, label: draft.label.trim(), type: draft.type, ...(draft.type === "list" ? { options: draft.options.split(",").map(option => option.trim()).filter(Boolean) } : {}), required: draft.required, showOnInvoice: draft.showOnInvoice });

export default function Categories() {
  const { user } = useAuth();
  const isAdmin = can(user?.role, "catalog.manage", user?.permissions);
  const utils = trpc.useUtils();
  const { data: categories = [], isLoading } = trpc.categories.list.useQuery(undefined, { enabled: isAdmin });
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [name, setName] = useState("");
  const [attributes, setAttributes] = useState<AttributeDraft[]>([]);
  const [alertDays, setAlertDays] = useState("");
  const refresh = () => { utils.categories.list.invalidate(); utils.products.invalidate(); };
  const close = () => { setOpen(false); setEditing(null); setName(""); setAttributes([]); };
  const openEditor = (category: Category | null) => { setEditing(category); setName(category?.name ?? ""); setAttributes((category?.attributes ?? []).map(toDraft)); setAlertDays(category?.expiryAlertDays == null ? "" : String(category.expiryAlertDays)); setOpen(true); };
  const create = trpc.categories.create.useMutation({ onSuccess: () => { refresh(); close(); toast.success("Catégorie créée."); }, onError: error => toast.error(error.message) });
  const update = trpc.categories.update.useMutation({ onSuccess: () => { refresh(); close(); toast.success("Catégorie enregistrée."); }, onError: error => toast.error(error.message) });
  const remove = trpc.categories.remove.useMutation({ onSuccess: () => { refresh(); toast.success("Catégorie supprimée."); }, onError: error => toast.error(error.message) });
  const save = () => {
    if (name.trim().length < 2) return toast.error("Saisissez un nom de catégorie d’au moins deux caractères.");
    const empty = attributes.find(attribute => !attribute.label.trim());
    if (empty) return toast.error("Donnez un nom à chaque caractéristique, ou retirez la ligne vide.");
    const list = attributes.find(attribute => attribute.type === "list" && !attribute.options.split(",").some(option => option.trim()));
    if (list) return toast.error(`Indiquez les choix de la liste « ${list.label.trim()} », séparés par des virgules.`);
    const days = alertDays.trim() === "" ? null : Number(alertDays);
    if (days !== null && (!Number.isInteger(days) || days < 0 || days > 365)) { toast.error("Le délai d’alerte doit être un nombre de jours entre 0 et 365."); return; }
    const payload = { name: name.trim(), attributes: attributes.map(fromDraft), expiryAlertDays: days };
    if (editing) update.mutate({ id: editing.id, ...payload }); else create.mutate(payload);
  };
  const patch = (index: number, value: Partial<AttributeDraft>) => setAttributes(current => current.map((item, position) => position === index ? { ...item, ...value } : item));
  const move = (index: number, offset: number) => setAttributes(current => { const next = [...current]; const target = index + offset; if (target < 0 || target >= next.length) return current; [next[index], next[target]] = [next[target], next[index]]; return next; });

  if (!isAdmin) return <Restricted title="Catégories" description="La gestion des catégories est réservée aux administrateurs." />;
  return <div className="mx-auto max-w-5xl space-y-6">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><h1 className="text-[22px] font-bold tracking-tight text-foreground">Catégories</h1><p className="mt-1 text-sm text-muted-foreground">Chaque catégorie peut avoir ses caractéristiques (marque, dosage, garantie…), demandées sur la fiche des produits.</p></div><Button onClick={() => openEditor(null)} className="bg-primary text-primary-foreground hover:bg-primary/90"><FolderPlus className="mr-2 h-4 w-4" />Nouvelle catégorie</Button></header>
    <Card className="border-border bg-card gap-0 py-0"><CardContent className="p-0">{isLoading ? <div className="px-6 py-16 text-center text-sm text-faint">Chargement des catégories…</div> : categories.length ? <div className="divide-y divide-border">{categories.map(category => { const list = (category.attributes ?? []) as CategoryAttribute[]; return <div key={category.id} className="flex items-center justify-between gap-4 px-5 py-4"><div className="flex min-w-0 items-center gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Tags className="h-4 w-4" /></span><div className="min-w-0"><p className="truncate font-medium text-foreground">{category.name}</p><p className="truncate text-xs text-faint">{list.length ? list.map(attribute => attribute.label).join(" · ") : "Aucune caractéristique"}</p></div></div><div className="flex shrink-0 gap-1"><Button size="icon" variant="ghost" aria-label={`Modifier ${category.name}`} onClick={() => openEditor({ ...category, attributes: list })} className="text-primary"><Pencil className="h-4 w-4" /></Button><Button size="icon" variant="ghost" aria-label={`Supprimer ${category.name}`} onClick={() => { if (window.confirm(`Supprimer la catégorie ${category.name} ? Elle ne peut être supprimée que si aucun produit ne l’utilise.`)) remove.mutate({ id: category.id }); }} className="text-destructive"><Trash2 className="h-4 w-4" /></Button></div></div>; })}</div> : <div className="px-6 py-16 text-center"><Tags className="mx-auto h-7 w-7 text-faint" /><p className="mt-3 font-medium text-muted-foreground">Aucune catégorie</p><p className="mt-1 text-sm text-faint">Créez une catégorie avant d’ajouter un produit.</p></div>}</CardContent></Card>
    <Dialog open={open} onOpenChange={value => !value && close()}><DialogContent className="max-h-[90dvh] overflow-y-auto border-border bg-popover text-foreground sm:max-w-2xl">
      <DialogHeader><DialogTitle>{editing ? "Modifier la catégorie" : "Nouvelle catégorie"}</DialogTitle><DialogDescription>Les caractéristiques apparaissent sur la fiche de chaque produit de la catégorie.</DialogDescription></DialogHeader>
      <div className="space-y-2"><Label htmlFor="category-name" className="text-xs text-muted-foreground">Nom de la catégorie</Label><Input id="category-name" autoFocus={!isTouchDevice()} value={name} onChange={event => setName(event.target.value)} placeholder="Ex. Téléphones" /></div>
      <div className="space-y-2"><Label htmlFor="category-expiry" className="text-xs text-muted-foreground">Alerte avant péremption (jours) — produits suivis par lot</Label><Input id="category-expiry" type="number" inputMode="numeric" min={0} max={365} className="w-32" value={alertDays} onChange={event => setAlertDays(event.target.value)} placeholder="Par défaut" /><p className="text-xs text-muted-foreground">Laissez vide pour reprendre le délai de l’entreprise (Paramètres › Types de produits).</p></div>
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold text-foreground">Caractéristiques</p><Button type="button" size="sm" variant="outline" disabled={attributes.length >= MAX_CATEGORY_ATTRIBUTES} onClick={() => setAttributes(current => [...current, { id: newAttributeId(), label: "", type: "text", options: "", required: false, showOnInvoice: false }])} className="border-primary/30 text-primary"><ListPlus className="h-4 w-4" />Ajouter</Button></div>
        {!attributes.length && <p className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-xs text-muted-foreground">Aucune caractéristique. Exemples : Marque, Modèle, Garantie (téléphones) · Dosage, Forme (pharmacie) · Matière (textile).</p>}
        {attributes.map((attribute, index) => <div key={attribute.id} className="space-y-3 rounded-xl border border-border p-3">
          <div className="flex flex-wrap items-center gap-2"><Input aria-label="Nom de la caractéristique" className="w-full sm:w-auto sm:flex-1" value={attribute.label} maxLength={60} onChange={event => patch(index, { label: event.target.value })} placeholder="Ex. Marque" /><Select value={attribute.type} onValueChange={value => patch(index, { type: value as AttributeType })}><SelectTrigger aria-label="Type de valeur" className="min-w-0 flex-1 sm:w-44 sm:flex-none"><SelectValue /></SelectTrigger><SelectContent>{ATTRIBUTE_TYPES.map(type => <SelectItem key={type} value={type}>{ATTRIBUTE_TYPE_LABELS[type]}</SelectItem>)}</SelectContent></Select><div className="flex shrink-0 gap-1"><Button type="button" size="icon" variant="ghost" aria-label="Monter" disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp className="h-4 w-4" /></Button><Button type="button" size="icon" variant="ghost" aria-label="Descendre" disabled={index === attributes.length - 1} onClick={() => move(index, 1)}><ArrowDown className="h-4 w-4" /></Button><Button type="button" size="icon" variant="ghost" aria-label="Retirer la caractéristique" onClick={() => setAttributes(current => current.filter((_, position) => position !== index))} className="text-destructive"><Trash2 className="h-4 w-4" /></Button></div></div>
          {attribute.type === "list" && <Input aria-label="Choix de la liste" value={attribute.options} onChange={event => patch(index, { options: event.target.value })} placeholder="Choix séparés par des virgules : 64 Go, 128 Go, 256 Go" />}
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-foreground"><label className="flex items-center gap-2"><Checkbox checked={attribute.required} onCheckedChange={value => patch(index, { required: value === true })} />Obligatoire</label><label className="flex items-center gap-2"><Checkbox checked={attribute.showOnInvoice} onCheckedChange={value => patch(index, { showOnInvoice: value === true })} />Imprimer sur la facture et le ticket</label></div>
        </div>)}
      </div>
      <DialogFooter><Button variant="ghost" onClick={close}>Annuler</Button><Button onClick={save} disabled={create.isPending || update.isPending} className="bg-primary text-primary-foreground hover:bg-primary/90">{editing ? "Enregistrer" : "Créer"}</Button></DialogFooter>
    </DialogContent></Dialog>
  </div>;
}
