import { SerialChooser } from "@/components/SerialFields";
import { formatQuantity, parseQuantity, roundQty } from "@shared/quantity";
import { packagingLabel } from "@shared/packaging";
import { useAuth } from "@/_core/hooks/useAuth";
import { SearchableSelect } from "@/components/SearchableSelect";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { ArrowRight, CheckCircle2, CircleX, ClipboardPenLine, PackagePlus, Send, Trash2, Truck } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { VariantQuantityGrid } from "@/components/VariantQuantityGrid";
import { groupCatalog } from "@/lib/variantGroups";
import { Layers } from "lucide-react";
import { Restricted } from "./AuditLog";

type DraftLine = { productId: string; quantity: string; /** Produit à numéros de série : unités qui partent (sinon les plus anciennes). */ serialNumbers?: string[]; /** Quantité saisie en cartons (identifiant du conditionnement), envoyée en unités. */ countIn?: string };
const emptyLine = (): DraftLine => ({ productId: "unselected", quantity: "1" });

const statusTone = {
  draft: "bg-muted text-muted-foreground",
  in_transit: "bg-warning-soft text-warning",
  received: "bg-success-soft text-success",
  cancelled: "bg-destructive-soft text-destructive",
};
const statusLabel = { draft: "Brouillon", in_transit: "En transit", received: "Réceptionné", cancelled: "Annulé" };

export default function StockTransfers() {
  const { user } = useAuth();
  const canAccessTransfers = Boolean(user);
  const utils = trpc.useUtils();
  const { data: warehouses = [] } = trpc.warehouses.list.useQuery(undefined, { enabled: canAccessTransfers });
  const { data: catalogProducts = [] } = trpc.products.list.useQuery(undefined, { enabled: canAccessTransfers });
  // Les services n'ont pas de stock : ni achat, ni transfert, ni mouvement.
  const products = useMemo(() => catalogProducts.filter(product => product.productType !== "service"), [catalogProducts]);
  const { data: transfers = [], isLoading } = trpc.stockTransfers.list.useQuery(undefined, { enabled: canAccessTransfers });
  const activeWarehouses = useMemo(() => warehouses.filter(warehouse => warehouse.active), [warehouses]);
  const [open, setOpen] = useState(false);
  const [sourceWarehouseId, setSourceWarehouseId] = useState("none");
  const [destinationWarehouseId, setDestinationWarehouseId] = useState("none");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([emptyLine()]);
  const refresh = () => { void utils.stockTransfers.list.invalidate(); void utils.warehouses.list.invalidate(); };
  const close = () => { setOpen(false); setNotes(""); setLines([emptyLine()]); setSourceWarehouseId("none"); setDestinationWarehouseId("none"); };
  const openCreate = () => { const primary = activeWarehouses.find(warehouse => warehouse.isDefault); setSourceWarehouseId(primary ? String(primary.id) : "none"); setDestinationWarehouseId("none"); setNotes(""); setLines([emptyLine()]); setOpen(true); };
  const create = trpc.stockTransfers.create.useMutation({ onSuccess: result => { refresh(); close(); toast.success(`Transfert ${result.transferNumber} créé.`); }, onError: error => toast.error(error.message) });
  const dispatch = trpc.stockTransfers.dispatch.useMutation({ onSuccess: result => { refresh(); toast.success(result.alreadyDispatched ? "Ce transfert est déjà en transit." : "Transfert expédié."); }, onError: error => toast.error(error.message) });
  const receive = trpc.stockTransfers.receive.useMutation({ onSuccess: result => { refresh(); toast.success(result.alreadyReceived ? "Ce transfert est déjà réceptionné." : "Stock réceptionné dans l’entrepôt de destination."); }, onError: error => toast.error(error.message) });
  const cancel = trpc.stockTransfers.cancel.useMutation({ onSuccess: result => { refresh(); toast.success(result.alreadyCancelled ? "Ce transfert est déjà annulé." : "Transfert annulé."); }, onError: error => toast.error(error.message) });
  const save = () => {
    const source = Number(sourceWarehouseId);
    const destination = Number(destinationWarehouseId);
    const unitsFor = (line: DraftLine) => line.countIn ? products.find(product => String(product.id) === line.productId)?.packagings.find(item => String(item.id) === line.countIn)?.unitsPerPackage ?? 1 : 1;
    const payloadLines = lines.map(line => ({ productId: Number(line.productId), quantity: roundQty((parseQuantity(line.quantity) ?? 0) * unitsFor(line)), ...(line.serialNumbers?.length ? { serialNumbers: line.serialNumbers } : {}) }));
    if (!Number.isInteger(source) || source <= 0 || !Number.isInteger(destination) || destination <= 0) return toast.error("Sélectionnez l’entrepôt source et l’entrepôt de destination.");
    if (source === destination) return toast.error("La source et la destination doivent être différentes.");
    if (payloadLines.some(line => !Number.isInteger(line.productId) || line.productId <= 0 || !(line.quantity > 0))) return toast.error("Chaque ligne doit contenir un produit et une quantité positive.");
    if (new Set(payloadLines.map(line => line.productId)).size !== payloadLines.length) return toast.error("Un produit ne peut apparaître qu’une seule fois.");
    create.mutate({ sourceWarehouseId: source, destinationWarehouseId: destination, notes: notes.trim() || null, items: payloadLines });
  };
  const unitsForLine = (line: DraftLine) => line.countIn ? products.find(product => String(product.id) === line.productId)?.packagings.find(item => String(item.id) === line.countIn)?.unitsPerPackage ?? 1 : 1;
  // Transfert par grille : les variantes d'un modèle (5 S, 5 M, 3 L) en un tableau, stock de la source sous chaque case.
  const sourceId = Number(sourceWarehouseId) || 0;
  const { data: sourceStock = [] } = trpc.products.list.useQuery({ warehouseId: sourceId }, { enabled: open && sourceId > 0 });
  const transferModels = useMemo(() => groupCatalog(products).flatMap(entry => entry.kind === "model" && entry.variants.length > 1 ? [entry] : []), [products]);
  const [gridModelId, setGridModelId] = useState<number | null>(null);
  const [gridQuantities, setGridQuantities] = useState<Record<number, string>>({});
  const gridModel = transferModels.find(entry => entry.modelId === gridModelId) ?? null;
  const stockAtSource = (productId: number) => sourceStock.find(product => product.id === productId)?.quantity ?? 0;
  const openGrid = (modelId: string) => { const entry = transferModels.find(item => String(item.modelId) === modelId); if (!entry) return; setGridQuantities(Object.fromEntries(entry.variants.flatMap(variant => { const line = lines.find(candidate => candidate.productId === String(variant.id) && !candidate.countIn); return line ? [[variant.id, line.quantity]] : []; }))); setGridModelId(entry.modelId); };
  const applyGrid = () => {
    if (!gridModel) return;
    const bad = gridModel.variants.find(variant => { const raw = gridQuantities[variant.id]?.trim(); const value = raw ? parseQuantity(raw) : 0; return value === null || value < 0 || (!variant.decimalQuantities && !Number.isInteger(value)) || (sourceId > 0 && value > stockAtSource(variant.id)); });
    if (bad) return toast.error(`${bad.name} : quantité invalide ou supérieure au stock de l’entrepôt source.`);
    const ids = new Set(gridModel.variants.map(variant => String(variant.id)));
    setLines(current => {
      const kept = current.filter(line => !ids.has(line.productId) && line.productId !== "unselected");
      const added = gridModel.variants.flatMap(variant => { const value = parseQuantity(gridQuantities[variant.id] ?? "") ?? 0; return value > 0 ? [{ productId: String(variant.id), quantity: String(value) }] : []; });
      const next = [...kept, ...added];
      return next.length ? next : [emptyLine()];
    });
    setGridModelId(null);
  };
  const updateLine = (index: number, values: Partial<DraftLine>) => setLines(current => current.map((line, position) => position === index ? { ...line, ...values } : line));

  if (!canAccessTransfers) return <Restricted title="Transferts de stock" description="Connectez-vous pour consulter les transferts de vos entrepôts attribués." />;

  return <div className="mx-auto max-w-7xl space-y-6">
    <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"><div><h1 className="text-[22px] font-bold tracking-tight text-foreground">Transferts de stock</h1><p className="mt-2 max-w-2xl text-sm text-muted-foreground">Préparez un transfert, expédiez uniquement le stock disponible et confirmez la réception dans l’entrepôt destinataire.</p></div><Button onClick={openCreate} disabled={activeWarehouses.length < 2} className="bg-primary text-primary-foreground hover:bg-primary/90"><PackagePlus className="mr-2 h-4 w-4" />Nouveau transfert</Button></header>
    {activeWarehouses.length < 2 && <Card className="border-warning/25 bg-warning-soft gap-0 py-0"><CardContent className="flex gap-3 p-4 text-sm text-warning"><Truck className="mt-0.5 h-5 w-5 shrink-0 text-warning" /><span>Créez et activez au moins deux entrepôts avant de pouvoir effectuer un transfert.</span></CardContent></Card>}
    <Card className="border-border bg-card gap-0 py-0"><CardContent className="p-0">{isLoading ? <div className="px-6 py-16 text-center text-sm text-faint">Chargement des transferts…</div> : transfers.length ? <div className="divide-y divide-border">{transfers.map(transfer => <div key={transfer.id} className="px-5 py-4"><div className="flex flex-col gap-4 lg:flex-row lg:items-center"><div className="flex min-w-0 flex-1 items-start gap-3"><span className={`mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl ${transfer.status === "received" ? "bg-success-soft text-success" : transfer.status === "cancelled" ? "bg-destructive-soft text-destructive" : "bg-primary/10 text-primary"}`}><Truck className="h-5 w-5" /></span><span className="min-w-0"><span className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm font-semibold text-foreground">{transfer.transferNumber}</span><Badge className={`border-0 ${statusTone[transfer.status]}`}>{statusLabel[transfer.status]}</Badge></span><span className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><span className="truncate">{transfer.sourceWarehouse?.name ?? "Entrepôt source"}</span><ArrowRight className="h-4 w-4 shrink-0 text-faint" /><span className="truncate">{transfer.destinationWarehouse?.name ?? "Entrepôt destination"}</span></span><span className="mt-1 block text-xs text-faint">{transfer.items.length} ligne{transfer.items.length > 1 ? "s" : ""} · {transfer.items.map(item => `${item.productReference} × ${formatQuantity(item.quantity)}`).join(" · ")}</span>{transfer.notes && <span className="mt-1 block truncate text-xs text-faint">{transfer.notes}</span>}</span></div><div className="flex shrink-0 flex-wrap items-center gap-2">{transfer.status === "draft" && <><Button size="sm" variant="outline" onClick={() => { const reason = window.prompt("Motif d’annulation (3 caractères minimum) :"); if (reason) cancel.mutate({ id: transfer.id, reason }); }} disabled={cancel.isPending} className="border-destructive/25 text-destructive hover:bg-destructive-soft hover:text-destructive"><CircleX className="mr-2 h-4 w-4" />Annuler</Button><Button size="sm" onClick={() => dispatch.mutate({ id: transfer.id })} disabled={dispatch.isPending} className="bg-primary text-primary-foreground hover:bg-primary/90"><Send className="mr-2 h-4 w-4" />Expédier</Button></>}{transfer.status === "in_transit" && <><Button size="sm" variant="outline" onClick={() => { const reason = window.prompt("Motif d’annulation (3 caractères minimum) :"); if (reason) cancel.mutate({ id: transfer.id, reason }); }} disabled={cancel.isPending} className="border-destructive/25 text-destructive hover:bg-destructive-soft hover:text-destructive"><CircleX className="mr-2 h-4 w-4" />Retourner</Button><Button size="sm" onClick={() => receive.mutate({ id: transfer.id })} disabled={receive.isPending} className="bg-success text-success-foreground hover:bg-success/90"><CheckCircle2 className="mr-2 h-4 w-4" />Réceptionner</Button></>}{transfer.status === "received" && <span className="inline-flex items-center gap-1.5 text-xs font-medium text-success"><CheckCircle2 className="h-4 w-4" />Réception confirmée</span>}</div></div></div>)}</div> : <div className="px-6 py-16 text-center"><ClipboardPenLine className="mx-auto h-8 w-8 text-faint" /><p className="mt-3 font-medium text-muted-foreground">Aucun transfert</p><p className="mt-1 text-sm text-faint">Préparez un transfert pour déplacer le stock entre vos entrepôts.</p></div>}</CardContent></Card>

    {gridModel && <Dialog open onOpenChange={value => !value && setGridModelId(null)}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"><DialogHeader><DialogTitle>Transfert par grille — {gridModel.name}</DialogTitle></DialogHeader><p className="text-sm text-muted-foreground">{sourceId ? "Quantité à transférer dans chaque case ; stock de l’entrepôt source sous la case." : "Choisissez d’abord l’entrepôt source pour voir son stock."}</p><VariantQuantityGrid label="Transférer" axes={gridModel.axes} decimal={gridModel.variants.some(variant => variant.decimalQuantities)} cells={gridModel.variants.map(variant => ({ id: variant.id, values: variant.variantValues, hint: sourceId ? `stock ${formatQuantity(stockAtSource(variant.id))}` : undefined }))} values={gridQuantities} onChange={(id, value) => setGridQuantities(current => ({ ...current, [id]: value }))} /><DialogFooter><Button variant="ghost" onClick={() => setGridModelId(null)}>Annuler</Button><Button onClick={applyGrid}>Ajouter au transfert</Button></DialogFooter></DialogContent></Dialog>}<Dialog open={open} onOpenChange={value => !value && close()}><DialogContent className="max-h-[90dvh] overflow-y-auto border-border bg-card text-foreground sm:max-w-2xl"><DialogHeader><DialogTitle>Nouveau transfert de stock</DialogTitle></DialogHeader><div className="space-y-5"><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label>Entrepôt source</Label><Select value={sourceWarehouseId} onValueChange={setSourceWarehouseId}><SelectTrigger><SelectValue placeholder="Sélectionner" /></SelectTrigger><SelectContent><SelectItem value="none">Sélectionner un entrepôt</SelectItem>{activeWarehouses.map(warehouse => <SelectItem key={warehouse.id} value={String(warehouse.id)}>{warehouse.name} · {warehouse.code}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label>Entrepôt destination</Label><Select value={destinationWarehouseId} onValueChange={setDestinationWarehouseId}><SelectTrigger><SelectValue placeholder="Sélectionner" /></SelectTrigger><SelectContent><SelectItem value="none">Sélectionner un entrepôt</SelectItem>{activeWarehouses.filter(warehouse => String(warehouse.id) !== sourceWarehouseId).map(warehouse => <SelectItem key={warehouse.id} value={String(warehouse.id)}>{warehouse.name} · {warehouse.code}</SelectItem>)}</SelectContent></Select></div></div><div className="space-y-2"><Label>Motif ou note</Label><Textarea value={notes} onChange={event => setNotes(event.target.value)} placeholder="Ex. Réassort hebdomadaire du point de vente" className="min-h-20" /></div><div className="space-y-3"><div className="flex items-center justify-between"><Label>Lignes du transfert</Label><div className="flex flex-wrap items-center gap-1">{transferModels.length > 0 && <div className="w-48"><SearchableSelect ariaLabel="Ajouter par grille" value="" onValueChange={openGrid} placeholder="Ajouter par grille…" searchPlaceholder="Nom du modèle" options={transferModels.map(entry => ({ value: String(entry.modelId), label: entry.name, hint: `${entry.variants.length} variantes` }))} /></div>}<Button type="button" variant="ghost" size="sm" onClick={() => setLines(current => [...current, emptyLine()])} className="text-primary"><PackagePlus className="mr-2 h-4 w-4" />Ajouter une ligne</Button></div></div>{lines.map((line, index) => <div key={index} className="grid grid-cols-[minmax(0,1fr)_84px_36px] gap-2"><SearchableSelect ariaLabel="Produit" value={line.productId === "unselected" ? "" : line.productId} onValueChange={value => updateLine(index, { productId: value, serialNumbers: [], countIn: "" })} placeholder="Choisir un produit" searchPlaceholder="Nom ou référence du produit" options={products.filter(product => !lines.some((candidate, candidateIndex) => candidateIndex !== index && candidate.productId === String(product.id))).map(product => ({ value: String(product.id), label: product.name, hint: product.reference, keywords: [product.category] }))} /><Input type="text" inputMode="decimal" value={line.quantity} onChange={event => updateLine(index, { quantity: event.target.value.replace(/[^\d,.]/g, "") })} aria-label="Quantité" /> <Button type="button" size="icon" variant="ghost" disabled={lines.length === 1} onClick={() => setLines(current => current.filter((_, position) => position !== index))} aria-label="Supprimer la ligne" className="text-destructive"><Trash2 className="h-4 w-4" /></Button>{(products.find(product => String(product.id) === line.productId)?.packagings.length ?? 0) > 0 && <label className="col-span-3 -mt-1 flex items-center gap-2 text-xs text-muted-foreground">Compter en<select aria-label="Compter en" value={line.countIn ?? ""} onChange={event => updateLine(index, { countIn: event.target.value })} className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"><option value="">{products.find(product => String(product.id) === line.productId)!.unit}</option>{products.find(product => String(product.id) === line.productId)!.packagings.map(item => <option key={item.id} value={item.id}>{packagingLabel(item, products.find(product => String(product.id) === line.productId)!.unit)}</option>)}</select>{line.countIn && (parseQuantity(line.quantity) ?? 0) > 0 ? <span className="text-primary">= {formatQuantity((parseQuantity(line.quantity) ?? 0) * unitsForLine(line))} {products.find(product => String(product.id) === line.productId)!.unit}</span> : null}</label>}{products.find(product => String(product.id) === line.productId)?.productType === "serial" && Number(sourceWarehouseId) > 0 && <div className="col-span-3 rounded-lg border border-border bg-muted/20 p-3"><SerialChooser productId={Number(line.productId)} warehouseId={Number(sourceWarehouseId)} selected={line.serialNumbers ?? []} onChange={serials => updateLine(index, { serialNumbers: serials, quantity: String(Math.max(serials.length, (parseQuantity(line.quantity) ?? 0) || 0)) })} /><p className="mt-1 text-[11px] text-muted-foreground">Sans choix, les unités les plus anciennes partent.</p></div>}</div>)}</div></div><DialogFooter><Button variant="ghost" onClick={close}>Annuler</Button><Button onClick={save} disabled={create.isPending} className="bg-primary text-primary-foreground hover:bg-primary/90">Créer le transfert</Button></DialogFooter></DialogContent></Dialog>
  </div>;
}
