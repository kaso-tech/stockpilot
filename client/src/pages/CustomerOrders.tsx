import { useAuth } from "@/_core/hooks/useAuth";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { CheckoutSheet } from "@/components/CheckoutSheet";
import { SearchableSelect } from "@/components/SearchableSelect";
import { PortalRequests } from "@/components/PortalRequests";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { printCustomerOrder, printDeliveryNote } from "@/lib/customerOrderPrint";
import { formatCurrency, currencyLabel } from "@/lib/format";
import { createOperationId } from "@/lib/operationId";
import { priceForQuantityTier } from "@/lib/priceTiers";
import { trpc } from "@/lib/trpc";
import { ORDER_STATE_LABELS, type OrderState } from "@shared/customerOrders";
import { can } from "@shared/permissions";
import { formatQuantity, roundQty } from "@shared/quantity";
import { ArrowLeft, ClipboardList, FileText, Pencil, Plus, Printer, RotateCcw, Search, Trash2, Truck, XCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Link, useLocation, useRoute } from "wouter";

const STATE_TONES: Record<OrderState, string> = {
  to_deliver: "bg-primary/10 text-primary",
  partially_delivered: "bg-warning-soft text-warning",
  delivered: "bg-success-soft text-success",
  closed: "bg-muted text-muted-foreground",
  cancelled: "bg-destructive/10 text-destructive",
};
export function OrderStateBadge({ state }: { state: OrderState }) {
  return <Badge className={`border-0 ${STATE_TONES[state]}`}>{ORDER_STATE_LABELS[state]}</Badge>;
}
const dayLabel = (value: string | null | undefined) => (value ? new Date(`${value}T00:00:00`).toLocaleDateString("fr-FR") : "—");
const today = () => new Date().toISOString().slice(0, 10);

/* ───────────────────────── Liste ───────────────────────── */

export default function CustomerOrders() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const { data: orders = [], isLoading } = trpc.customerOrders.list.useQuery();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"open" | "delivered" | "all">("open");
  const rows = useMemo(() => orders.filter(order => {
    if (search.trim() && !`${order.orderNumber} ${order.customerName ?? ""}`.toLowerCase().includes(search.trim().toLowerCase())) return false;
    if (filter === "open") return order.state === "to_deliver" || order.state === "partially_delivered";
    if (filter === "delivered") return order.state === "delivered" || order.state === "closed";
    return true;
  }), [orders, search, filter]);
  const openOrders = orders.filter(order => order.state === "to_deliver" || order.state === "partially_delivered");
  const late = openOrders.filter(order => order.expectedDate && order.expectedDate < today()).length;
  const canCreate = user?.role === "agent" || can(user?.role, "sales.create", user?.permissions);
  return <div className="mx-auto max-w-5xl space-y-6">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary"><ClipboardList className="h-5 w-5" /></span><div><h1 className="text-[22px] font-bold tracking-tight text-foreground">Commandes clients</h1><p className="text-sm text-muted-foreground">Ce que vos clients ont commandé, livré en une ou plusieurs fois. Chaque livraison donne une facture et un bon de livraison.</p></div></div>
      {canCreate && <Button onClick={() => setLocation("/commandes/nouvelle")}><Plus className="mr-1.5 h-4 w-4" />Nouvelle commande</Button>}
    </header>
    {canCreate && user?.role !== "agent" && <PortalRequests />}
    <div className="grid gap-3 sm:grid-cols-3">
      {[["En cours", String(openOrders.length), "text-foreground"], ["Livraison en retard", String(late), late ? "text-destructive" : "text-foreground"], ["Montant en cours", formatCurrency(openOrders.reduce((sum, order) => sum + order.totalCents, 0)), "text-foreground"]].map(([label, value, tone]) => <Card key={label} className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="p-4"><p className="text-xs text-muted-foreground">{label}</p><p className={`mt-1 text-xl font-bold ${tone}`}>{value}</p></CardContent></Card>)}
    </div>
    <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-4 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="Rechercher une commande" value={search} onChange={event => setSearch(event.target.value)} placeholder="Numéro ou client" className="pl-9" /></label>
        {([["open", "En cours"], ["delivered", "Livrées"], ["all", "Toutes"]] as const).map(([value, label]) => <Button key={value} size="sm" variant={filter === value ? "default" : "outline"} onClick={() => setFilter(value)}>{label}</Button>)}
      </div>
      {isLoading ? <p className="text-sm text-muted-foreground">Chargement…</p> : rows.length ? <div className="divide-y divide-border rounded-xl border border-border">{rows.map(order => {
        const isLate = (order.state === "to_deliver" || order.state === "partially_delivered") && order.expectedDate && order.expectedDate < today();
        return <Link key={order.id} href={`/commandes/${order.id}`} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm hover:bg-accent/40">
          <div className="min-w-[200px] flex-1"><p className="font-medium text-foreground">{order.orderNumber} · {order.customerName}</p><p className="text-xs text-muted-foreground">{new Date(order.createdAt).toLocaleDateString("fr-FR")} · {order.lineCount} article(s){order.userName ? ` · ${order.userName}` : ""}{order.expectedDate ? <span className={isLate ? "font-medium text-destructive" : ""}> · livraison {dayLabel(order.expectedDate)}{isLate ? " (en retard)" : ""}</span> : null}</p></div>
          <div className="w-32"><div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{ width: `${order.deliveredPercent}%` }} /></div><p className="mt-1 text-xs text-muted-foreground">{order.deliveredPercent} % livré{order.preparing ? " · en préparation" : ""}</p></div>
          <div className="w-32 text-right"><p className="font-semibold text-foreground">{formatCurrency(order.totalCents)}</p><OrderStateBadge state={order.state} /></div>
        </Link>;
      })}</div> : <p className="py-8 text-center text-sm text-muted-foreground">{orders.length ? "Aucune commande ne correspond." : "Aucune commande pour le moment."}</p>}
    </CardContent></Card>
  </div>;
}

/* ───────────────────────── Saisie ───────────────────────── */

type FormLine = { key: string; id?: number; productId: number; quantity: string; price: string; priceEdited: boolean; locked: number };
const toCents = (value: string) => { const parsed = Number(value.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".")); return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) : 0; };
const toQty = (value: string) => { const parsed = Number(value.replace(",", ".")); return Number.isFinite(parsed) ? roundQty(parsed) : 0; };

export function CustomerOrderForm() {
  const [, editParams] = useRoute("/commandes/:id/modifier");
  const editId = editParams ? Number(editParams.id) : null;
  const [, setLocation] = useLocation();
  const { activeWarehouseId } = useActiveWarehouse();
  const utils = trpc.useUtils();
  const { data: existing } = trpc.customerOrders.get.useQuery({ id: editId ?? 0 }, { enabled: Boolean(editId) });
  const { data: warehouses = [] } = trpc.warehouses.list.useQuery();
  const { data: customers = [] } = trpc.commerce.customers.list.useQuery();
  const [customerId, setCustomerId] = useState(() => new URLSearchParams(window.location.search).get("client") ?? "");
  const [warehouseId, setWarehouseId] = useState<number | null>(null);
  const [expectedDate, setExpectedDate] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<FormLine[]>([]);
  const [productToAdd, setProductToAdd] = useState("");
  const operationId = useRef(createOperationId("cord"));
  const loaded = useRef(false);
  useEffect(() => { if (!editId && warehouseId === null && activeWarehouseId) setWarehouseId(activeWarehouseId); }, [activeWarehouseId, editId, warehouseId]);
  useEffect(() => {
    if (!existing || loaded.current) return;
    loaded.current = true;
    setCustomerId(String(existing.order.customerId)); setWarehouseId(existing.order.warehouseId); setExpectedDate(existing.order.expectedDate ?? ""); setDeliveryAddress(existing.order.deliveryAddress ?? ""); setNote(existing.order.note ?? "");
    setLines(existing.lines.map(line => ({ key: `l${line.id}`, id: line.id, productId: line.productId, quantity: String(line.quantity), price: String(line.unitPriceCents / 100), priceEdited: true, locked: roundQty(line.delivered + line.preparing) })));
  }, [existing]);
  const { data: products = [] } = trpc.products.list.useQuery(warehouseId ? { warehouseId } : undefined, { enabled: Boolean(warehouseId) });
  const { data: creditSettings } = trpc.customerCredit.settings.useQuery();
  const { data: negotiatedRows = [] } = trpc.customerCredit.prices.useQuery({ customerId: Number(customerId) }, { enabled: Boolean(creditSettings?.enabled) && Number(customerId) > 0 });
  const customer = customers.find(item => item.id === Number(customerId));
  const warehouse = warehouses.find(item => item.id === warehouseId);
  const wholesale = customer?.type === "wholesale" && warehouse?.wholesaleEnabled !== false;
  const negotiated = new Map(negotiatedRows.map(row => [row.productId, row.priceCents]));
  const tariff = (productId: number, quantity: number) => {
    const product = products.find(item => item.id === productId);
    if (!product) return 0;
    const special = negotiated.get(productId);
    if (special !== undefined) return special;
    const base = wholesale && product.wholesalePriceCents > 0 ? product.wholesalePriceCents : product.retailPriceCents;
    return priceForQuantityTier(base, quantity, wholesale ? product.wholesalePriceTiers : (product.retailPriceTiers ?? product.priceTiers)).unitPriceCents;
  };
  // Prix proposé tant que la ligne n'a pas été modifiée à la main : il suit le client, l'entrepôt et la quantité.
  useEffect(() => { setLines(current => current.map(line => line.priceEdited ? line : { ...line, price: String(tariff(line.productId, toQty(line.quantity) || 1) / 100) })); }, [customerId, warehouseId, products.length, negotiatedRows.length]);
  useEffect(() => { if (!editId && customer && !deliveryAddress) setDeliveryAddress(customer.address ?? ""); }, [customer?.id]);
  const addProduct = (value: string) => {
    const productId = Number(value);
    if (!productId) return;
    if (lines.some(line => line.productId === productId)) { toast.info("Ce produit est déjà dans la commande : modifiez sa quantité."); setProductToAdd(""); return; }
    setLines(current => [...current, { key: `n${Date.now()}`, productId, quantity: "1", price: String(tariff(productId, 1) / 100), priceEdited: false, locked: 0 }]);
    setProductToAdd("");
  };
  const total = lines.reduce((sum, line) => sum + Math.round(toCents(line.price) * toQty(line.quantity)), 0);
  const onSaved = async (id: number) => { await utils.customerOrders.invalidate(); setLocation(`/commandes/${id}`); };
  const create = trpc.customerOrders.create.useMutation({ onSuccess: async result => { toast.success(`Commande ${result.orderNumber} enregistrée.`); await onSaved(result.id); }, onError: error => toast.error(error.message) });
  const update = trpc.customerOrders.update.useMutation({ onSuccess: async () => { toast.success("Commande modifiée."); await onSaved(editId!); }, onError: error => toast.error(error.message) });
  const submit = () => {
    if (!customerId) return toast.error("Choisissez le client.");
    if (!warehouseId) return toast.error("Choisissez l’entrepôt de livraison.");
    if (!lines.length) return toast.error("Ajoutez au moins un produit.");
    const items = lines.map(line => ({ id: line.id, productId: line.productId, quantity: toQty(line.quantity), unitPriceCents: toCents(line.price) || null }));
    if (items.some(item => item.quantity <= 0)) return toast.error("Chaque ligne doit avoir une quantité.");
    const payload = { customerId: Number(customerId), warehouseId, expectedDate: expectedDate || null, deliveryAddress: deliveryAddress.trim() || null, note: note.trim() || null, items };
    if (editId) update.mutate({ ...payload, id: editId }); else create.mutate({ ...payload, operationId: operationId.current });
  };
  const pending = create.isPending || update.isPending;
  return <div className="mx-auto max-w-5xl space-y-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-[22px] font-bold tracking-tight text-foreground">{editId ? `Modifier ${existing?.order.orderNumber ?? "la commande"}` : "Nouvelle commande client"}</h1>
      <Button variant="outline" onClick={() => setLocation(editId ? `/commandes/${editId}` : "/commandes")}><ArrowLeft className="mr-1.5 h-4 w-4" />Retour</Button>
    </header>
    <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="grid gap-4 p-5 sm:grid-cols-2">
      <div className="space-y-1.5"><Label>Client <span className="text-destructive">*</span></Label><SearchableSelect ariaLabel="Client" value={customerId} disabled={Boolean(editId)} onValueChange={setCustomerId} placeholder="Choisir le client" searchPlaceholder="Nom ou téléphone" options={customers.map(item => ({ value: String(item.id), label: item.name, hint: [item.type === "wholesale" ? "Grossiste" : "Ordinaire", item.phone].filter(Boolean).join(" · "), keywords: [item.phone ?? ""] }))} />{customer && <p className="text-xs text-muted-foreground">Tarif {negotiatedRows.length ? "négocié / " : ""}{wholesale ? "grossiste" : "détail"} proposé</p>}</div>
      <div className="space-y-1.5"><Label htmlFor="order-warehouse">Livré depuis</Label><select id="order-warehouse" value={warehouseId ?? ""} onChange={event => setWarehouseId(Number(event.target.value) || null)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm">{warehouses.filter(item => item.active).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
      <div className="space-y-1.5"><Label htmlFor="order-date">Livraison souhaitée le</Label><Input id="order-date" type="date" value={expectedDate} onChange={event => setExpectedDate(event.target.value)} /></div>
      <div className="space-y-1.5"><Label htmlFor="order-address">Adresse de livraison</Label><Input id="order-address" value={deliveryAddress} onChange={event => setDeliveryAddress(event.target.value)} placeholder="Quartier, repère, contact sur place" /></div>
      <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="order-note">Note</Label><Textarea id="order-note" rows={2} value={note} onChange={event => setNote(event.target.value)} placeholder="Consignes, horaires…" /></div>
    </CardContent></Card>
    <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-4 p-5">
      <div className="flex flex-wrap items-end justify-between gap-3"><h2 className="font-semibold text-foreground">Articles commandés</h2><div className="w-full sm:w-80"><SearchableSelect ariaLabel="Ajouter un produit" value={productToAdd} onValueChange={addProduct} placeholder="+ Ajouter un produit" searchPlaceholder="Nom ou référence" disabled={!warehouseId} options={products.filter(product => !lines.some(line => line.productId === product.id)).map(product => ({ value: String(product.id), label: product.name, hint: `${product.reference} · stock ${formatQuantity(product.quantity)} ${product.unit ?? ""}`, keywords: [product.reference] }))} /></div></div>
      {lines.length ? <div className="divide-y divide-border rounded-xl border border-border">{lines.map(line => {
        const product = products.find(item => item.id === line.productId) ?? existing?.lines.find(item => item.productId === line.productId);
        const name = product && "name" in product ? product.name : (product as any)?.productName ?? "Produit";
        const quantity = toQty(line.quantity);
        const stock = products.find(item => item.id === line.productId)?.quantity;
        return <div key={line.key} className="grid gap-2 px-4 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_110px_140px_120px_36px] sm:items-center">
          <div className="min-w-0"><p className="truncate font-medium text-foreground">{name}</p><p className="text-xs text-muted-foreground">{stock !== undefined ? `Stock ${formatQuantity(stock)}` : ""}{line.locked > 0 ? ` · ${formatQuantity(line.locked)} déjà livré(s) ou en préparation` : ""}</p></div>
          <Input aria-label={`Quantité ${name}`} inputMode="decimal" value={line.quantity} onChange={event => setLines(current => current.map(item => item.key === line.key ? { ...item, quantity: event.target.value, price: item.priceEdited ? item.price : String(tariff(item.productId, toQty(event.target.value) || 1) / 100) } : item))} />
          <Input aria-label={`Prix unitaire ${name}`} inputMode="decimal" value={line.price} onChange={event => setLines(current => current.map(item => item.key === line.key ? { ...item, price: event.target.value, priceEdited: true } : item))} />
          <p className="text-right font-semibold text-foreground">{formatCurrency(Math.round(toCents(line.price) * quantity))}</p>
          <Button size="icon" variant="ghost" disabled={line.locked > 0} aria-label={`Retirer ${name}`} onClick={() => setLines(current => current.filter(item => item.key !== line.key))}><Trash2 className="h-4 w-4 text-destructive" /></Button>
        </div>;
      })}</div> : <p className="rounded-xl border border-dashed border-border py-8 text-center text-sm text-muted-foreground">Ajoutez les produits commandés.</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4"><p className="text-sm text-muted-foreground">Frais de livraison et TVA s’ajoutent sur chaque facture de livraison.</p><p className="text-lg font-bold text-foreground">Total : {formatCurrency(total)}</p></div>
      <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setLocation(editId ? `/commandes/${editId}` : "/commandes")}>Annuler</Button><Button disabled={pending} onClick={submit}>{pending ? "Enregistrement…" : editId ? "Enregistrer les modifications" : "Enregistrer la commande"}</Button></div>
    </CardContent></Card>
  </div>;
}

/* ───────────────────────── Détail ───────────────────────── */

export function CustomerOrderDetail() {
  const [, params] = useRoute("/commandes/:id");
  const id = Number(params?.id);
  const [, setLocation] = useLocation();
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.customerOrders.get.useQuery({ id }, { enabled: Number.isInteger(id) && id > 0 });
  const { data: identity } = trpc.commerce.settings.get.useQuery();
  const { data: agents = [] } = trpc.commerce.agents.list.useQuery(undefined, { retry: false });
  const [delivering, setDelivering] = useState(false);
  const [closing, setClosing] = useState(false);
  const [checkout, setCheckout] = useState<any>(null);
  const refresh = () => Promise.all([utils.customerOrders.invalidate(), utils.transactions.list.invalidate(), utils.products.invalidate()]);
  const reopen = trpc.customerOrders.reopen.useMutation({ onSuccess: async () => { await refresh(); toast.success("Commande reprise."); }, onError: error => toast.error(error.message) });
  if (isLoading || !data) return <div className="py-16 text-center text-sm text-muted-foreground">Chargement de la commande…</div>;
  const { order, customer, warehouse, lines, deliveries } = data;
  const remaining = lines.some(line => line.remaining > 0);
  const printBl = async (saleId: number) => {
    const detail = await utils.commerce.sales.detail.fetch({ id: saleId });
    const unitOf = new Map(lines.map(line => [line.id, line.unit]));
    if (!printDeliveryNote({ identity: identity as never, number: detail.sale.deliveryNoteNumber ?? detail.sale.invoiceNumber, date: detail.sale.createdAt, invoiceNumber: detail.sale.invoiceNumber, orderNumber: order.orderNumber, warehouseName: warehouse?.name, customer, deliveryAddress: detail.sale.deliveryAddress ?? order.deliveryAddress, note: order.note, lines: detail.items.map((item: any) => ({ reference: item.productReference, name: item.productName, quantity: Number(item.quantity), unit: unitOf.get(item.customerOrderItemId) ?? null })) })) toast.error("Autorisez les fenêtres pour imprimer.");
  };
  const printOrder = () => { if (!printCustomerOrder({ identity: identity as never, number: order.orderNumber, date: order.createdAt, expectedDate: order.expectedDate, customer, deliveryAddress: order.deliveryAddress, note: order.note, totalCents: order.totalCents, lines: lines.map(line => ({ reference: line.reference, name: line.productName, quantity: line.quantity, unit: line.unit, unitPriceCents: line.unitPriceCents, delivered: line.delivered })) })) toast.error("Autorisez les fenêtres pour imprimer."); };
  const deliveryStatus = (row: typeof deliveries[number]) => row.status === "draft" ? { label: "En préparation", tone: "bg-warning-soft text-warning" } : row.status === "void" ? { label: row.refundedAt ? "Remboursée" : "Annulée", tone: "bg-destructive/10 text-destructive" } : { label: row.status === "paid" ? "Livrée · payée" : "Livrée · reste à payer", tone: row.status === "paid" ? "bg-success-soft text-success" : "bg-primary/10 text-primary" };
  return <div className="mx-auto max-w-5xl space-y-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <Button variant="outline" onClick={() => setLocation("/commandes")}><ArrowLeft className="mr-1.5 h-4 w-4" />Commandes</Button>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={printOrder}><Printer className="mr-1.5 h-4 w-4" />Imprimer</Button>
        {data.canEdit && <Button variant="outline" onClick={() => setLocation(`/commandes/${order.id}/modifier`)}><Pencil className="mr-1.5 h-4 w-4" />Modifier</Button>}
        {data.canEdit && <Button variant="outline" onClick={() => setClosing(true)}><XCircle className="mr-1.5 h-4 w-4" />{lines.some(line => line.delivered > 0) ? "Solder" : "Annuler"}</Button>}
        {order.status === "closed" && <Button variant="outline" disabled={reopen.isPending} onClick={() => reopen.mutate({ id: order.id })}><RotateCcw className="mr-1.5 h-4 w-4" />Reprendre</Button>}
        {data.canDeliver && remaining && <Button onClick={() => setDelivering(true)}><Truck className="mr-1.5 h-4 w-4" />Livrer</Button>}
      </div>
    </header>
    <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-4 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold text-primary">Commande client</p><h1 className="text-[22px] font-bold tracking-tight text-foreground">{order.orderNumber}</h1><p className="text-sm text-muted-foreground">{new Date(order.createdAt).toLocaleDateString("fr-FR")}{data.authorName ? ` · prise par ${data.authorName}` : ""}</p></div><div className="sm:text-right"><OrderStateBadge state={order.state} /><p className="mt-2 text-xl font-bold text-foreground">{formatCurrency(order.totalCents)}</p></div></div>
      <div className="grid gap-3 text-sm sm:grid-cols-4">
        <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">Client</p>{customer ? <Link href={`/clients/${customer.id}`} className="font-medium text-primary hover:underline">{customer.name}</Link> : "—"}{customer?.phone && <p className="text-xs text-muted-foreground">{customer.phone}</p>}</div>
        <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">Livraison souhaitée</p><p className={`font-medium ${order.expectedDate && order.expectedDate < today() && remaining && order.status === "open" ? "text-destructive" : "text-foreground"}`}>{dayLabel(order.expectedDate)}</p></div>
        <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">Depuis</p><p className="font-medium text-foreground">{warehouse?.name ?? "—"}</p></div>
        <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">Adresse</p><p className="font-medium text-foreground">{order.deliveryAddress || customer?.address || "—"}</p></div>
      </div>
      {order.note && <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">{order.note}</p>}
      {order.closedReason && <p className="text-sm text-muted-foreground">Motif : {order.closedReason}</p>}
    </CardContent></Card>
    <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-3 p-5">
      <h2 className="font-semibold text-foreground">Articles</h2>
      <div className="divide-y divide-border rounded-xl border border-border sm:hidden">{lines.map(line => <div key={line.id} className="space-y-1 px-3 py-2.5 text-sm"><div className="flex justify-between gap-2"><p className="font-medium text-foreground">{line.productName}</p><p className="shrink-0">{formatCurrency(line.unitPriceCents)}</p></div><p className="text-xs text-muted-foreground">Commandé {formatQuantity(line.quantity)} {line.unit} · <span className="text-success">livré {formatQuantity(line.delivered)}</span>{line.preparing ? ` · en préparation ${formatQuantity(line.preparing)}` : ""} · <span className="font-semibold text-foreground">reste {formatQuantity(line.remaining)}</span>{line.stock !== null ? <span className={line.remaining > line.stock ? "font-medium text-destructive" : ""}> · stock {formatQuantity(line.stock)}</span> : null}</p></div>)}</div>
      <div className="hidden overflow-x-auto sm:block"><table className="w-full min-w-[640px] text-sm"><thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th className="py-2 pr-3 font-medium">Produit</th><th className="py-2 pr-3 text-right font-medium">Commandé</th><th className="py-2 pr-3 text-right font-medium">Livré</th><th className="py-2 pr-3 text-right font-medium">En préparation</th><th className="py-2 pr-3 text-right font-medium">Reste</th><th className="py-2 pr-3 text-right font-medium">Stock</th><th className="py-2 text-right font-medium">Prix</th></tr></thead>
        <tbody>{lines.map(line => <tr key={line.id} className="border-b border-border last:border-0">
          <td className="py-2.5 pr-3"><p className="font-medium text-foreground">{line.productName}</p><p className="text-xs text-muted-foreground">{line.reference}</p></td>
          <td className="py-2.5 pr-3 text-right">{formatQuantity(line.quantity)} {line.unit}</td>
          <td className="py-2.5 pr-3 text-right text-success">{formatQuantity(line.delivered)}</td>
          <td className="py-2.5 pr-3 text-right">{line.preparing ? formatQuantity(line.preparing) : "—"}</td>
          <td className="py-2.5 pr-3 text-right font-semibold">{formatQuantity(line.remaining)}</td>
          <td className={`py-2.5 pr-3 text-right ${line.stock !== null && line.remaining > line.stock ? "font-medium text-destructive" : "text-muted-foreground"}`}>{line.stock === null ? "—" : formatQuantity(line.stock)}</td>
          <td className="py-2.5 text-right">{formatCurrency(line.unitPriceCents)}</td>
        </tr>)}</tbody></table></div>
    </CardContent></Card>
    <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-3 p-5">
      <h2 className="font-semibold text-foreground">Livraisons</h2>
      {deliveries.length ? <div className="divide-y divide-border rounded-xl border border-border">{deliveries.map(row => {
        const status = deliveryStatus(row);
        return <div key={row.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
          <div className="min-w-[200px] flex-1"><p className="font-medium text-foreground">{row.deliveryNoteNumber}</p><p className="text-xs text-muted-foreground">{new Date(row.createdAt).toLocaleDateString("fr-FR")} · facture <Link href={`/factures/${row.id}`} className="text-primary hover:underline">{row.invoiceNumber}</Link> · {formatCurrency(row.totalCents)}</p></div>
          <Badge className={`border-0 ${status.tone}`}>{status.label}</Badge>
          <div className="flex gap-2">
            {row.status !== "void" && <Button size="sm" variant="outline" onClick={() => void printBl(row.id)}><FileText className="mr-1.5 h-4 w-4" />Bon de livraison</Button>}
            {row.status === "draft" && data.canDeliver && <Button size="sm" onClick={() => setCheckout({ id: row.id, totalCents: row.totalCents, amountPaidCents: row.amountPaidCents, invoiceNumber: row.invoiceNumber, channel: "invoice", salesAgentId: row.salesAgentId, cashierId: row.cashierId })}>Encaisser et livrer</Button>}
          </div>
        </div>;
      })}</div> : <p className="text-sm text-muted-foreground">Aucune livraison. Cliquez sur « Livrer » quand la marchandise part : une facture des quantités livrées est créée, et le stock sort à son encaissement (comptant, partiel ou à crédit).</p>}
    </CardContent></Card>
    {delivering && <DeliveryDialog data={data} onClose={() => setDelivering(false)} onCreated={async sale => { setDelivering(false); await refresh(); setCheckout(sale); }} />}
    {closing && <CloseOrderDialog orderId={order.id} delivered={lines.some(line => line.delivered > 0)} onClose={() => setClosing(false)} onDone={refresh} />}
    <CheckoutSheet open={Boolean(checkout)} onOpenChange={open => { if (!open) { setCheckout(null); void refresh(); } }} sale={checkout} agents={agents as never} settings={identity as never} onComplete={() => { const saleId = checkout?.id; setCheckout(null); void refresh(); toast.success("Livraison enregistrée : le stock est sorti.", { action: saleId ? { label: "Bon de livraison", onClick: () => void printBl(saleId) } : undefined }); }} />
  </div>;
}

type OrderData = inferRouterOutputs<AppRouter>["customerOrders"]["get"];

function DeliveryDialog({ data, onClose, onCreated }: { data: OrderData; onClose: () => void; onCreated: (sale: { id: number; totalCents: number; invoiceNumber: string; channel: "invoice"; salesAgentId: number | null; cashierId: number | null }) => void }) {
  const open = data.lines.filter(line => line.remaining > 0);
  const initial = (line: typeof open[number]) => { const max = line.stock === null ? line.remaining : Math.max(0, Math.min(line.remaining, line.stock)); return String(line.decimalQuantities ? roundQty(max) : Math.floor(max)); };
  const [quantities, setQuantities] = useState<Record<number, string>>(() => Object.fromEntries(open.map(line => [line.id, initial(line)])));
  const [deliveryFee, setDeliveryFee] = useState("");
  const create = trpc.transactions.createDraft.useMutation({ onError: error => toast.error(error.message) });
  const { data: runSettings } = trpc.deliveryRuns.settings.useQuery();
  const utils = trpc.useUtils();
  const items = open.map(line => ({ line, quantity: toQty(quantities[line.id] ?? "0") })).filter(item => item.quantity > 0);
  const total = items.reduce((sum, item) => sum + Math.round(item.line.unitPriceCents * item.quantity), 0) + toCents(deliveryFee);
  const tooMuch = items.find(item => item.quantity > item.line.remaining);
  const short = items.find(item => item.line.stock !== null && item.quantity > item.line.stock);
  const submit = async (collectNow = true) => {
    const result = await create.mutateAsync({ channel: "invoice", customerOrderId: data.order.id, customerId: data.order.customerId, warehouseId: data.order.warehouseId, note: `Livraison de la commande ${data.order.orderNumber}`, deliveryAddress: data.order.deliveryAddress, deliveryFeeCents: toCents(deliveryFee), salesAgentId: null, cashierId: null, items: items.map(item => ({ productId: item.line.productId, quantity: item.quantity, customerOrderItemId: item.line.id, discount: { type: "none" as const, value: 0 } })) }).catch(() => null);
    if (result && !collectNow) { await utils.customerOrders.invalidate(); toast.success(`Livraison ${result.invoiceNumber} prête : ajoutez-la à une tournée, le livreur l’encaissera chez le client.`); onClose(); return; }
    if (result) onCreated({ id: result.id, totalCents: result.totalCents, invoiceNumber: result.invoiceNumber, channel: "invoice", salesAgentId: result.salesAgentId, cashierId: result.cashierId });
  };
  return <Dialog open onOpenChange={value => { if (!value) onClose(); }}>
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
      <DialogHeader><DialogTitle><Truck className="mr-2 inline h-5 w-5 text-primary" />Livrer {data.order.orderNumber}</DialogTitle><DialogDescription>Indiquez ce qui part maintenant. La facture de ces quantités est créée au prix de la commande ; le stock sort à son encaissement.</DialogDescription></DialogHeader>
      <div className="divide-y divide-border rounded-xl border border-border">{open.map(line => <div key={line.id} className="grid grid-cols-[minmax(0,1fr)_110px] items-center gap-3 px-3 py-2.5 text-sm">
        <div className="min-w-0"><p className="truncate font-medium text-foreground">{line.productName}</p><p className={`text-xs ${line.stock !== null && line.remaining > line.stock ? "text-destructive" : "text-muted-foreground"}`}>Reste {formatQuantity(line.remaining)} {line.unit}{line.stock !== null ? ` · stock ${formatQuantity(line.stock)}` : ""}</p></div>
        <Input aria-label={`Quantité livrée ${line.productName}`} inputMode="decimal" value={quantities[line.id] ?? ""} onChange={event => setQuantities(current => ({ ...current, [line.id]: event.target.value }))} />
      </div>)}</div>
      <div className="grid gap-3 sm:grid-cols-2"><div><Label htmlFor="delivery-fee" className="text-xs text-muted-foreground">Frais de livraison ({currencyLabel()})</Label><Input id="delivery-fee" inputMode="decimal" value={deliveryFee} onChange={event => setDeliveryFee(event.target.value)} placeholder="0" /></div><div className="self-end text-right"><p className="text-xs text-muted-foreground">Montant de la livraison (hors TVA)</p><p className="text-lg font-bold text-foreground">{formatCurrency(total)}</p></div></div>
      {tooMuch && <p className="text-sm text-destructive">{tooMuch.line.productName} : il reste {formatQuantity(tooMuch.line.remaining)} à livrer.</p>}
      {!tooMuch && short && <p className="text-sm text-destructive">{short.line.productName} : stock insuffisant ({formatQuantity(short.line.stock ?? 0)}).</p>}
      <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button>{runSettings?.enabled && <Button variant="outline" disabled={!items.length || Boolean(tooMuch) || Boolean(short) || create.isPending} onClick={() => void submit(false)}>Préparer pour une tournée</Button>}<Button disabled={!items.length || Boolean(tooMuch) || Boolean(short) || create.isPending} onClick={() => void submit()}>{create.isPending ? "Création…" : "Créer la livraison et encaisser"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function CloseOrderDialog({ orderId, delivered, onClose, onDone }: { orderId: number; delivered: boolean; onClose: () => void; onDone: () => Promise<unknown> }) {
  const [reason, setReason] = useState("");
  const close = trpc.customerOrders.close.useMutation({ onSuccess: async result => { await onDone(); toast.success(result.status === "closed" ? "Commande soldée : le reste ne sera pas livré." : "Commande annulée."); onClose(); }, onError: error => toast.error(error.message) });
  return <Dialog open onOpenChange={value => { if (!value) onClose(); }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>{delivered ? "Solder la commande ?" : "Annuler la commande ?"}</DialogTitle><DialogDescription>{delivered ? "Ce qui a été livré reste facturé ; le reste ne sera pas livré. Vous pourrez reprendre la commande." : "Rien n’a été livré : la commande est annulée."}</DialogDescription></DialogHeader>
      <div><Label htmlFor="close-reason" className="text-xs text-muted-foreground">Motif (facultatif)</Label><Input id="close-reason" value={reason} maxLength={300} onChange={event => setReason(event.target.value)} placeholder="Rupture, client a changé d’avis…" /></div>
      <DialogFooter><Button variant="outline" onClick={onClose}>Retour</Button><Button variant="destructive" disabled={close.isPending} onClick={() => close.mutate({ id: orderId, reason: reason.trim() || null })}>{delivered ? "Solder" : "Annuler la commande"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
