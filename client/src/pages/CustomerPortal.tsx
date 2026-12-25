import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatCurrency } from "@/lib/format";
import { whatsappLink } from "@/lib/quoteShare";
import { trpc } from "@/lib/trpc";
import { formatQuantity } from "@shared/quantity";
import type { inferRouterOutputs } from "@trpc/server";
import { Check, Gift, MessageCircle, Minus, Phone, Plus, ReceiptText, Search, ShoppingBag, Tag, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useRoute } from "wouter";
import type { AppRouter } from "../../../server/routers";

type Product = inferRouterOutputs<AppRouter>["customerPortal"]["catalog"][number];
type CartLine = { product: Product; quantity: number };
const day = (value: string | Date | null) => value ? new Date(typeof value === "string" && value.length === 10 ? `${value}T00:00:00` : value).toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const ORDER_STATUS: Record<string, [string, string]> = { open: ["En cours", "bg-primary/10 text-primary"], closed: ["Terminée", "bg-success-soft text-success"], cancelled: ["Annulée", "bg-muted text-muted-foreground"] };
const REQUEST_STATUS: Record<string, [string, string]> = { new: ["En attente de validation", "bg-warning-soft text-warning"], accepted: ["Acceptée", "bg-success-soft text-success"], declined: ["Refusée", "bg-destructive/10 text-destructive"] };

/** Portail client public : ouvert par le lien personnel envoyé au client, sans compte ni mot de passe. */
export default function CustomerPortal() {
  const [, params] = useRoute("/portail/:token");
  const token = params?.token ?? "";
  const valid = /^[A-Za-z0-9_-]{43}$/.test(token);
  const { data, error, isLoading } = trpc.customerPortal.view.useQuery({ token }, { enabled: valid, retry: false, refetchOnWindowFocus: false });
  const [tab, setTab] = useState<"account" | "order">("account");
  useEffect(() => { if (data) document.title = `${data.company.name || "Espace client"} · ${data.customer.name}`; }, [data]);

  if (!valid || error) return <Shell><Card className="gap-0 py-0"><CardContent className="p-8 text-center"><p className="font-semibold text-foreground">Lien indisponible</p><p className="mt-2 text-sm text-muted-foreground">{error?.message ?? "Ce lien n’est pas valable."}</p></CardContent></Card></Shell>;
  if (isLoading || !data) return <Shell><p className="py-16 text-center text-sm text-muted-foreground">Chargement de votre espace…</p></Shell>;
  const contact = data.company.phone;

  return <Shell>
    <header className="flex items-center gap-3">
      {data.company.logoUrl ? <img src={data.company.logoUrl} alt="" className="h-12 w-12 rounded-xl border border-border bg-white object-contain" /> : <span className="grid h-12 w-12 place-items-center rounded-xl bg-primary text-lg font-bold text-primary-foreground">{(data.company.name || "?").slice(0, 1)}</span>}
      <div className="min-w-0"><p className="truncate text-sm font-medium text-muted-foreground">{data.company.name}</p><h1 className="truncate text-xl font-bold text-foreground">Bonjour {data.customer.name}</h1></div>
    </header>

    <Card className="gap-0 py-0"><CardContent className="p-5">
      <p className="text-sm text-muted-foreground">Reste à régler</p>
      <p className={`mt-1 text-3xl font-bold ${data.balance.overdueCents ? "text-destructive" : "text-foreground"}`}>{formatCurrency(data.balance.outstandingCents)}</p>
      <p className="mt-1 text-sm text-muted-foreground">{data.balance.outstandingCents ? <>{data.balance.openCount} facture{data.balance.openCount > 1 ? "s" : ""} à régler{data.balance.overdueCents ? <>, dont <span className="font-semibold text-destructive">{formatCurrency(data.balance.overdueCents)} en retard</span></> : ""}.</> : "Vous êtes à jour. Merci !"}</p>
      {contact && <div className="mt-4 flex flex-wrap gap-2"><Button size="sm" variant="outline" asChild><a href={`tel:${contact.replace(/[^\d+]/g, "")}`}><Phone className="h-4 w-4" />Appeler</a></Button><Button size="sm" variant="outline" asChild><a href={whatsappLink(contact, `Bonjour, je suis ${data.customer.name}.`)} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4" />WhatsApp</a></Button></div>}
    </CardContent></Card>

    {data.loyalty && <Card className="gap-0 py-0"><CardContent className="flex items-center gap-3 p-5"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Gift className="h-5 w-5" /></span><div><p className="font-semibold text-foreground">{data.loyalty.points.toLocaleString("fr-FR")} points de fidélité</p><p className="text-sm text-muted-foreground">Soit {formatCurrency(data.loyalty.valueCents)} de remise{data.loyalty.points < data.loyalty.minRedeemPoints ? `, utilisables dès ${data.loyalty.minRedeemPoints.toLocaleString("fr-FR")} points` : " à utiliser sur votre prochain achat"}. 1 point tous les {formatCurrency(data.loyalty.earnPerCents)} payés.</p></div></CardContent></Card>}

    {data.promotions.length > 0 && <Card className="gap-0 border-primary/30 bg-primary/5 py-0"><CardContent className="space-y-2 p-5"><p className="flex items-center gap-2 font-semibold text-foreground"><Tag className="h-4 w-4 text-primary" />Promotions en cours</p>{data.promotions.map(promo => <p key={promo.name} className="text-sm text-foreground">{promo.label}{promo.endDate ? <span className="text-muted-foreground"> · jusqu’au {day(promo.endDate)}</span> : null}</p>)}</CardContent></Card>}

    {data.ordering && <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">{([["account", "Mes factures", ReceiptText], ["order", "Commander", ShoppingBag]] as const).map(([value, label, Icon]) => <button key={value} type="button" onClick={() => setTab(value)} className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm ${tab === value ? "bg-card font-semibold text-foreground shadow-sm" : "text-muted-foreground"}`}><Icon className="h-4 w-4" />{label}</button>)}</div>}

    {(tab === "account" || !data.ordering) && <Card className="gap-0 py-0"><CardContent className="p-0">
      <h2 className="border-b border-border px-5 py-3 font-semibold text-foreground">Mes factures</h2>
      {data.invoices.length ? <div className="divide-y divide-border">{data.invoices.map(invoice => <div key={invoice.invoiceNumber} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
        <div className="min-w-0"><p className="font-medium text-foreground">{invoice.invoiceNumber}</p><p className="text-xs text-muted-foreground">{day(invoice.createdAt)}{invoice.dueDate ? ` · échéance ${day(invoice.dueDate)}` : ""}</p></div>
        <div className="text-right"><p className="font-semibold text-foreground">{formatCurrency(invoice.totalCents)}</p>{invoice.owedCents ? <Badge className={`border-0 ${invoice.overdue ? "bg-destructive/10 text-destructive" : "bg-warning-soft text-warning"}`}>{invoice.overdue ? "En retard" : "Reste"} {formatCurrency(invoice.owedCents)}</Badge> : <Badge className="border-0 bg-success-soft text-success">Payée</Badge>}</div>
      </div>)}</div> : <p className="px-5 py-8 text-center text-sm text-muted-foreground">Aucune facture pour le moment.</p>}
    </CardContent></Card>}

    {data.ordering && tab === "order" && <OrderTab token={token} requests={data.requests} orders={data.orders} />}
    <p className="pb-6 text-center text-xs text-muted-foreground">Ce lien vous est personnel : ne le partagez pas. {data.company.email ? `Contact : ${data.company.email}` : ""}</p>
  </Shell>;
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-dvh bg-background"><main className="mx-auto max-w-xl space-y-4 px-4 py-6">{children}</main></div>;
}

type View = inferRouterOutputs<AppRouter>["customerPortal"]["view"];
function OrderTab({ token, requests, orders }: { token: string; requests: View["requests"]; orders: View["orders"] }) {
  const utils = trpc.useUtils();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => { const timer = setTimeout(() => setQuery(search.trim()), 300); return () => clearTimeout(timer); }, [search]);
  const { data: products = [], isFetching } = trpc.customerPortal.catalog.useQuery({ token, search: query }, { placeholderData: previous => previous });
  const [cart, setCart] = useState<CartLine[]>([]);
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  const total = useMemo(() => cart.reduce((sum, line) => sum + Math.round(line.product.unitPriceCents * line.quantity), 0), [cart]);
  const submit = trpc.customerPortal.submitRequest.useMutation({ onSuccess: () => { setCart([]); setNote(""); setSent(true); void utils.customerPortal.view.invalidate(); }, onError: () => undefined });
  const setQty = (product: Product, quantity: number) => setCart(current => quantity <= 0 ? current.filter(line => line.product.id !== product.id) : current.some(line => line.product.id === product.id) ? current.map(line => line.product.id === product.id ? { ...line, quantity } : line) : [...current, { product, quantity }]);
  const qtyOf = (id: number) => cart.find(line => line.product.id === id)?.quantity ?? 0;

  return <>
    {sent && <Card className="gap-0 border-success/40 bg-success-soft py-0"><CardContent className="flex items-start gap-2 p-4 text-sm text-success"><Check className="mt-0.5 h-4 w-4 shrink-0" /><p>Demande envoyée. Votre fournisseur la confirme puis prépare la commande ; suivez son état ci-dessous.</p></CardContent></Card>}
    <Card className="gap-0 py-0"><CardContent className="space-y-3 p-5">
      <label className="relative block"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={event => setSearch(event.target.value)} placeholder="Rechercher un produit…" aria-label="Rechercher un produit" className="pl-9" /></label>
      <div className="divide-y divide-border">{products.map(product => { const quantity = qtyOf(product.id); return <div key={product.id} className="flex items-center gap-3 py-2.5">
        {product.imageThumbUrl ? <img src={product.imageThumbUrl} alt="" className="h-11 w-11 shrink-0 rounded-lg border border-border object-cover" /> : <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><ShoppingBag className="h-4 w-4" /></span>}
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-foreground">{product.name}</p><p className="text-xs text-muted-foreground">{formatCurrency(product.unitPriceCents)} / {product.unit}</p></div>
        {quantity ? <div className="flex items-center gap-1"><Button size="icon" variant="outline" className="h-8 w-8" aria-label={`Retirer un ${product.name}`} onClick={() => setQty(product, quantity - 1)}><Minus className="h-3.5 w-3.5" /></Button><Input aria-label={`Quantité de ${product.name}`} inputMode="decimal" className="h-8 w-14 px-1 text-center" value={String(quantity)} onChange={event => { const value = Number(event.target.value.replace(",", ".")); if (Number.isFinite(value)) setQty(product, value); }} /><Button size="icon" variant="outline" className="h-8 w-8" aria-label={`Ajouter un ${product.name}`} onClick={() => setQty(product, quantity + 1)}><Plus className="h-3.5 w-3.5" /></Button></div>
          : <Button size="sm" variant="outline" onClick={() => { setQty(product, 1); setSent(false); }}><Plus className="h-4 w-4" />Ajouter</Button>}
      </div>; })}</div>
      {!products.length && <p className="py-4 text-center text-sm text-muted-foreground">{isFetching ? "Recherche…" : "Aucun produit trouvé."}</p>}
    </CardContent></Card>

    {cart.length > 0 && <Card className="sticky bottom-3 gap-0 border-primary/40 py-0 shadow-lg"><CardContent className="space-y-3 p-4">
      <div className="space-y-1 text-sm">{cart.map(line => <div key={line.product.id} className="flex items-center justify-between gap-2"><span className="min-w-0 truncate">{formatQuantity(line.quantity)} × {line.product.name}</span><span className="flex items-center gap-1 text-muted-foreground">{formatCurrency(Math.round(line.product.unitPriceCents * line.quantity))}<button type="button" aria-label={`Retirer ${line.product.name}`} onClick={() => setQty(line.product, 0)}><Trash2 className="h-3.5 w-3.5 text-destructive" /></button></span></div>)}</div>
      <Textarea rows={2} maxLength={1000} value={note} onChange={event => setNote(event.target.value)} placeholder="Précision pour la livraison (facultatif)" aria-label="Précision pour la livraison" />
      {submit.error && <p className="text-sm text-destructive">{submit.error.message}</p>}
      <Button className="w-full" disabled={submit.isPending} onClick={() => submit.mutate({ token, note: note.trim() || undefined, items: cart.map(line => ({ productId: line.product.id, quantity: line.quantity })) })}>Envoyer la demande · {formatCurrency(total)}</Button>
      <p className="text-center text-xs text-muted-foreground">Prix indicatifs : le montant final est confirmé par votre fournisseur.</p>
    </CardContent></Card>}

    {(requests.length > 0 || orders.length > 0) && <Card className="gap-0 py-0"><CardContent className="p-0">
      <h2 className="border-b border-border px-5 py-3 font-semibold text-foreground">Mes commandes</h2>
      <div className="divide-y divide-border">
        {requests.filter(request => request.status !== "accepted").map(request => <div key={`r${request.id}`} className="flex items-center justify-between gap-3 px-5 py-3 text-sm"><div><p className="font-medium text-foreground">Demande du {day(request.createdAt)}</p><p className="text-xs text-muted-foreground">{request.itemCount} article(s) · {formatCurrency(request.totalCents)}{request.declineReason ? ` · ${request.declineReason}` : ""}</p></div><Badge className={`border-0 ${REQUEST_STATUS[request.status][1]}`}>{REQUEST_STATUS[request.status][0]}</Badge></div>)}
        {orders.map(order => <div key={order.orderNumber} className="flex items-center justify-between gap-3 px-5 py-3 text-sm"><div><p className="font-medium text-foreground">{order.orderNumber}</p><p className="text-xs text-muted-foreground">{day(order.createdAt)}{order.expectedDate ? ` · livraison prévue le ${day(order.expectedDate)}` : ""} · {formatCurrency(order.totalCents)}</p></div><Badge className={`border-0 ${ORDER_STATUS[order.status]?.[1] ?? ""}`}>{ORDER_STATUS[order.status]?.[0] ?? order.status}</Badge></div>)}
      </div>
    </CardContent></Card>}
  </>;
}
