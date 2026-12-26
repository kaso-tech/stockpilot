import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCurrency, currencyLabel } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { promotionDiscount, promotionLabel, type PromotionRule } from "@shared/promotions";
import type { inferRouterOutputs } from "@trpc/server";
import { AlertTriangle, Gift, Pencil, Plus, Search, Tag, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Link, useLocation } from "wouter";
import type { AppRouter } from "../../../server/routers";

type Promo = inferRouterOutputs<AppRouter>["promotions"]["list"]["promotions"][number];
const frDay = (value: string) => value.split("-").reverse().join("/");
const today = () => new Date().toISOString().slice(0, 10);
const toNumber = (value: string) => { const parsed = Number(value.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".")); return Number.isFinite(parsed) ? parsed : NaN; };
const CHANNELS = { all: "Caisse et factures", pos: "Caisse seulement", invoice: "Factures seulement" } as const;
const CUSTOMER_TYPES = { all: "Tous les clients", ordinary: "Clients ordinaires", wholesale: "Grossistes" } as const;
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

function promoStatus(promo: Pick<Promo, "active" | "startDate" | "endDate">, day: string) {
  if (!promo.active) return { label: "Arrêtée", style: "bg-muted text-muted-foreground" };
  if (promo.startDate > day) return { label: `Dès le ${frDay(promo.startDate)}`, style: "bg-primary/10 text-primary" };
  if (promo.endDate && promo.endDate < day) return { label: "Terminée", style: "bg-muted text-muted-foreground" };
  return { label: "En cours", style: "bg-success-soft text-success" };
}

function describe(promo: PromotionRule) {
  const what = promo.kind === "percent" ? `−${(promo.value / 100).toLocaleString("fr-FR")} %` : promo.kind === "amount" ? `−${formatCurrency(promo.value)} par unité` : `${promo.buyQuantity} achetés + ${promo.freeQuantity} offert${(promo.freeQuantity ?? 0) > 1 ? "s" : ""}`;
  const min = promo.kind !== "bundle" && promo.minQuantity > 0 ? ` dès ${promo.minQuantity.toLocaleString("fr-FR")}` : "";
  const scope = promo.scope === "all" ? "tous les produits" : promo.scope === "category" ? `catégorie ${promo.category}` : `${promo.productIds.length} produit${promo.productIds.length > 1 ? "s" : ""}`;
  return `${what}${min} · ${scope}`;
}

export default function Promotions() {
  const [location] = useLocation();
  const { data: settings } = trpc.promotions.settings.useQuery();
  const tab = location.startsWith("/fidelite") ? "loyalty" : "promotions";
  return <div className="mx-auto max-w-5xl space-y-6">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-2xl font-semibold tracking-tight">{tab === "loyalty" ? "Fidélité" : "Promotions"}</h1><p className="mt-1 text-sm text-muted-foreground">{tab === "loyalty" ? "Les clients gagnent des points quand leurs factures sont payées et les utilisent en remise." : "Remises appliquées d’office en caisse et sur les factures, pendant la période choisie."}</p></div>
      {settings?.promotionsEnabled && settings.loyalty.enabled && <div className="flex rounded-lg border border-border bg-muted/40 p-1 text-sm">
        <Link href="/promotions" className={`rounded-md px-3 py-1.5 font-medium ${tab === "promotions" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>Promotions</Link>
        <Link href="/fidelite" className={`rounded-md px-3 py-1.5 font-medium ${tab === "loyalty" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>Fidélité</Link>
      </div>}
    </div>
    {settings && (tab === "loyalty" ? settings.loyalty.enabled : settings.promotionsEnabled) === false
      ? <Card><CardContent className="p-6 text-sm text-muted-foreground">{tab === "loyalty" ? "La fidélité" : "Les promotions"} ne sont pas activées. L’administrateur les active dans <Link href="/parametres/modules" className="font-medium text-primary hover:underline">Paramètres › Modules</Link>.</CardContent></Card>
      : tab === "loyalty" ? <LoyaltyTab /> : <PromotionsTab />}
  </div>;
}

function PromotionsTab() {
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.promotions.list.useQuery();
  const [editing, setEditing] = useState<Promo | "new" | null>(null);
  const refresh = () => utils.promotions.invalidate();
  const setActive = trpc.promotions.setActive.useMutation({ onSuccess: refresh, onError: error => toast.error(error.message) });
  const remove = trpc.promotions.remove.useMutation({ onSuccess: async result => { await refresh(); toast.success(result.outcome === "deleted" ? "Promotion supprimée." : "Promotion déjà utilisée : elle est arrêtée et reste visible sur les ventes passées."); }, onError: error => toast.error(error.message) });
  const day = data?.today ?? today();
  const promos = data?.promotions ?? [];
  const running = promos.filter(promo => promoStatus(promo, day).label === "En cours");
  const totals = promos.reduce((sum, promo) => ({ sales: sum.sales + promo.sales, discount: sum.discount + promo.discountCents, revenue: sum.revenue + promo.revenueCents }), { sales: 0, discount: 0, revenue: 0 });
  return <>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">En cours</p><p className="mt-1 text-xl font-semibold">{running.length}</p></CardContent></Card>
      <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Ventes avec promotion</p><p className="mt-1 text-xl font-semibold">{totals.sales}</p></CardContent></Card>
      <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Chiffre d’affaires concerné</p><p className="mt-1 text-xl font-semibold">{formatCurrency(totals.revenue)}</p></CardContent></Card>
      <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Remises accordées</p><p className="mt-1 text-xl font-semibold text-success">{formatCurrency(totals.discount)}</p></CardContent></Card>
    </div>
    <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">Promotions</h2>{data?.canManage && <Button onClick={() => setEditing("new")}><Plus className="h-4 w-4" />Nouvelle promotion</Button>}</div>
    {isLoading ? <p className="text-sm text-muted-foreground">Chargement…</p> : !promos.length ? <Card><CardContent className="p-8 text-center text-sm text-muted-foreground"><Tag className="mx-auto h-6 w-6 text-primary" /><p className="mt-2">Aucune promotion pour l’instant.</p><p className="mt-1">Exemples : « 10 sacs achetés = 1 offert », « −10 % sur les huiles ce mois-ci », « −500 F par carton dès 5 cartons ».</p></CardContent></Card>
      : <div className="space-y-3">{promos.map(promo => { const status = promoStatus(promo, day); return <Card key={promo.id}><CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><p className="font-semibold">{promo.name}</p><Badge className={`${status.style} border-0`}>{status.label}</Badge></div>
          <p className="mt-1 text-sm text-muted-foreground">{describe(promo)}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Du {frDay(promo.startDate)}{promo.endDate ? ` au ${frDay(promo.endDate)}` : ", sans date de fin"} · {CHANNELS[promo.channel]}{promo.customerType !== "all" ? ` · ${CUSTOMER_TYPES[promo.customerType].toLowerCase()}` : ""}</p>
          {promo.sales > 0 && <p className="mt-1 text-xs"><span className="font-medium">{promo.sales} vente{promo.sales > 1 ? "s" : ""}</span> · {formatCurrency(promo.revenueCents)} vendus · <span className="text-success">{formatCurrency(promo.discountCents)} de remise</span></p>}
        </div>
        {data?.canManage && <div className="flex shrink-0 flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setEditing(promo)}><Pencil className="h-3.5 w-3.5" />Modifier</Button>
          <Button variant="outline" size="sm" disabled={setActive.isPending} onClick={() => setActive.mutate({ id: promo.id, active: !promo.active })}>{promo.active ? "Arrêter" : "Relancer"}</Button>
          <Button variant="ghost" size="icon" aria-label={`Supprimer ${promo.name}`} className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => { if (window.confirm(`Supprimer la promotion « ${promo.name} » ?`)) remove.mutate({ id: promo.id }); }}><Trash2 className="h-4 w-4" /></Button>
        </div>}
      </CardContent></Card>; })}</div>}
    <Card><CardContent className="p-4 text-xs text-muted-foreground">La promotion s’applique seule aux lignes vendues au tarif normal. Elle ne s’ajoute pas à une remise saisie, à un prix négocié ou à un prix modifié à la main. Si plusieurs promotions concernent une ligne, la plus avantageuse pour le client est retenue.</CardContent></Card>
    {editing && <PromotionDialog promo={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
  </>;
}

function PromotionDialog({ promo, onClose }: { promo: Promo | null; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data: products = [] } = trpc.products.list.useQuery({ includeUnlisted: true });
  const { data: categories = [] } = trpc.categories.list.useQuery();
  const [name, setName] = useState(promo?.name ?? "");
  const [kind, setKind] = useState<PromotionRule["kind"]>(promo?.kind ?? "percent");
  const [value, setValue] = useState(promo ? String(promo.kind === "percent" ? promo.value / 100 : promo.kind === "amount" ? promo.value / 100 : "") : "");
  const [minQuantity, setMinQuantity] = useState(promo?.minQuantity ? String(promo.minQuantity) : "");
  const [buy, setBuy] = useState(String(promo?.buyQuantity ?? 10));
  const [free, setFree] = useState(String(promo?.freeQuantity ?? 1));
  const [scope, setScope] = useState<PromotionRule["scope"]>(promo?.scope ?? "products");
  const [category, setCategory] = useState(promo?.category ?? "");
  const [productIds, setProductIds] = useState<number[]>(promo?.productIds ?? []);
  const [channel, setChannel] = useState<PromotionRule["channel"]>(promo?.channel ?? "all");
  const [customerType, setCustomerType] = useState<PromotionRule["customerType"]>(promo?.customerType ?? "all");
  const [startDate, setStartDate] = useState(promo?.startDate ?? today());
  const [endDate, setEndDate] = useState(promo?.endDate ?? "");
  const [search, setSearch] = useState("");
  const save = trpc.promotions.save.useMutation({ onSuccess: async () => { await utils.promotions.invalidate(); toast.success(promo ? "Promotion modifiée." : "Promotion créée."); onClose(); }, onError: error => toast.error(error.message) });
  const amount = toNumber(value);
  const rule: PromotionRule = { id: promo?.id ?? 0, name: name.trim() || "Promotion", kind, value: kind === "percent" ? Math.round(amount * 100) : Math.round(amount * 100), minQuantity: toNumber(minQuantity) || 0, buyQuantity: Number(buy) || null, freeQuantity: Number(free) || null, scope, category: category || null, productIds, channel, customerType, startDate, endDate: endDate || null, active: promo?.active ?? true };
  const concerned = useMemo(() => products.filter(product => scope === "all" || (scope === "category" ? (product.category ?? "").toLowerCase() === category.toLowerCase() : productIds.includes(product.id))), [products, scope, category, productIds]);
  // Produits que la promotion ferait vendre sous leur prix d'achat (au tarif détail, à la quantité qui la déclenche).
  const belowCost = concerned.filter(product => {
    const quantity = kind === "bundle" ? (rule.buyQuantity ?? 0) + (rule.freeQuantity ?? 0) : Math.max(1, rule.minQuantity);
    if (!quantity || !product.retailPriceCents || !product.purchasePriceCents) return false;
    const subtotal = product.retailPriceCents * quantity;
    return subtotal - promotionDiscount(rule, { quantity, lineSubtotalCents: subtotal }) < product.purchasePriceCents * quantity;
  });
  const shown = products.filter(product => !search.trim() || `${product.name} ${product.reference}`.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 60);
  const invalid = name.trim().length < 2 || (kind !== "bundle" && !(amount > 0)) || (kind === "percent" && amount > 100) || (kind === "bundle" && !(Number(buy) > 0 && Number(free) > 0)) || (scope === "category" && !category) || (scope === "products" && !productIds.length) || !startDate || Boolean(endDate && endDate < startDate);
  const submit = () => save.mutate({ ...(promo ? { id: promo.id } : {}), name: name.trim(), kind, value: kind === "bundle" ? 0 : Math.round(amount * 100), minQuantity: kind === "bundle" ? 0 : rule.minQuantity, buyQuantity: kind === "bundle" ? Number(buy) : null, freeQuantity: kind === "bundle" ? Number(free) : null, scope, category: scope === "category" ? category : null, productIds: scope === "products" ? productIds : [], channel, customerType, startDate, endDate: endDate || null, active: promo?.active ?? true });
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
      <DialogHeader><DialogTitle>{promo ? "Modifier la promotion" : "Nouvelle promotion"}</DialogTitle><DialogDescription>Elle s’applique d’office pendant sa période. Les vendeurs la voient sur la ligne du panier.</DialogDescription></DialogHeader>
      <div className="space-y-4">
        <div className="space-y-1.5"><Label htmlFor="promo-name">Nom</Label><Input id="promo-name" value={name} onChange={event => setName(event.target.value)} maxLength={120} placeholder="Ex. : Riz 10 + 1 offert" /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="promo-kind">Type de remise</Label><select id="promo-kind" value={kind} onChange={event => setKind(event.target.value as PromotionRule["kind"])} className={selectClass}><option value="percent">Pourcentage</option><option value="amount">Montant par unité</option><option value="bundle">X achetés + Y offerts</option></select></div>
          {kind === "bundle" ? <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5"><Label htmlFor="promo-buy">Achetés</Label><Input id="promo-buy" type="number" min={1} step={1} inputMode="numeric" value={buy} onChange={event => setBuy(event.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="promo-free">Offerts</Label><Input id="promo-free" type="number" min={1} step={1} inputMode="numeric" value={free} onChange={event => setFree(event.target.value)} /></div>
          </div> : <div className="space-y-1.5"><Label htmlFor="promo-value">{kind === "percent" ? "Remise (%)" : `Remise par unité (${currencyLabel()})`}</Label><Input id="promo-value" inputMode="decimal" value={value} onChange={event => setValue(event.target.value)} placeholder={kind === "percent" ? "10" : "500"} /></div>}
        </div>
        {kind === "bundle" ? <p className="text-xs text-muted-foreground">Pour {Number(buy) + Number(free) || "…"} unités sur la ligne, le client en paie {buy || "…"}. Les unités offertes sont comptées au prix de la ligne.</p>
          : <div className="space-y-1.5"><Label htmlFor="promo-min">À partir de (quantité, facultatif)</Label><Input id="promo-min" inputMode="decimal" value={minQuantity} onChange={event => setMinQuantity(event.target.value)} placeholder="Dès la première unité" className="sm:w-48" /></div>}
        <div className="space-y-1.5"><Label htmlFor="promo-scope">Produits concernés</Label><select id="promo-scope" value={scope} onChange={event => setScope(event.target.value as PromotionRule["scope"])} className={selectClass}><option value="products">Produits choisis</option><option value="category">Une catégorie</option><option value="all">Tous les produits</option></select></div>
        {scope === "category" && <select aria-label="Catégorie" value={category} onChange={event => setCategory(event.target.value)} className={selectClass}><option value="">Choisir une catégorie</option>{categories.map(item => <option key={item.id} value={item.name}>{item.name}</option>)}</select>}
        {scope === "products" && <div className="space-y-2 rounded-lg border border-border p-3">
          <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" /><Input aria-label="Chercher un produit" value={search} onChange={event => setSearch(event.target.value)} placeholder="Chercher un produit" className="pl-8" /></div>
          <div className="max-h-48 space-y-1 overflow-y-auto">{shown.map(product => <label key={product.id} className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50"><span className="flex min-w-0 items-center gap-2"><input type="checkbox" checked={productIds.includes(product.id)} onChange={event => setProductIds(current => event.target.checked ? [...current, product.id] : current.filter(id => id !== product.id))} /><span className="truncate">{product.name}</span></span><span className="shrink-0 text-xs text-muted-foreground">{formatCurrency(product.retailPriceCents)}</span></label>)}</div>
          <p className="text-xs text-muted-foreground">{productIds.length} produit{productIds.length > 1 ? "s" : ""} choisi{productIds.length > 1 ? "s" : ""}</p>
        </div>}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="promo-start">Début</Label><Input id="promo-start" type="date" value={startDate} onChange={event => setStartDate(event.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="promo-end">Fin (facultatif)</Label><Input id="promo-end" type="date" value={endDate} min={startDate} onChange={event => setEndDate(event.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="promo-channel">Où</Label><select id="promo-channel" value={channel} onChange={event => setChannel(event.target.value as PromotionRule["channel"])} className={selectClass}>{Object.entries(CHANNELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
          <div className="space-y-1.5"><Label htmlFor="promo-customers">Pour qui</Label><select id="promo-customers" value={customerType} onChange={event => setCustomerType(event.target.value as PromotionRule["customerType"])} className={selectClass}>{Object.entries(CUSTOMER_TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
        </div>
        {!invalid && <p className="rounded-lg bg-success-soft px-3 py-2 text-sm text-success"><Tag className="mr-1 inline h-3.5 w-3.5" />{promotionLabel(rule)} · {describe(rule)}</p>}
        {!invalid && belowCost.length > 0 && <p className="flex gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>Vendu sous le prix d’achat : {belowCost.slice(0, 3).map(product => product.name).join(", ")}{belowCost.length > 3 ? ` et ${belowCost.length - 3} autre(s)` : ""}. Ces ventes seront refusées tant que la remise est aussi forte.</span></p>}
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button onClick={submit} disabled={invalid || save.isPending}>{save.isPending ? "Enregistrement…" : promo ? "Enregistrer" : "Créer la promotion"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function LoyaltyTab() {
  const { data: settings } = trpc.promotions.settings.useQuery();
  const { data: top = [], isLoading } = trpc.promotions.topCustomers.useQuery();
  const rules = settings?.loyalty;
  if (!rules) return null;
  const totalPoints = top.reduce((sum, customer) => sum + Math.max(0, customer.points), 0);
  return <>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Gain</p><p className="mt-1 text-lg font-semibold">1 point / {formatCurrency(rules.earnPerCents)}</p></CardContent></Card>
      <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Valeur d’un point</p><p className="mt-1 text-lg font-semibold">{formatCurrency(rules.pointValueCents)}</p></CardContent></Card>
      <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Utilisables dès</p><p className="mt-1 text-lg font-semibold">{rules.minRedeemPoints.toLocaleString("fr-FR")} points</p></CardContent></Card>
      <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Points en circulation</p><p className="mt-1 text-lg font-semibold">{totalPoints.toLocaleString("fr-FR")}</p><p className="text-xs text-muted-foreground">soit {formatCurrency(totalPoints * rules.pointValueCents)}</p></CardContent></Card>
    </div>
    <h2 className="font-semibold">Clients fidèles</h2>
    {isLoading ? <p className="text-sm text-muted-foreground">Chargement…</p> : !top.length ? <Card><CardContent className="p-8 text-center text-sm text-muted-foreground"><Gift className="mx-auto h-6 w-6 text-primary" /><p className="mt-2">Aucun client n’a encore de points.</p><p className="mt-1">Ils en gagnent dès qu’une facture ou un ticket à leur nom est entièrement payé.</p></CardContent></Card>
      : <Card><CardContent className="divide-y divide-border p-0">{top.map(customer => <Link key={customer.id} href={`/clients/${customer.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted/40">
        <div className="min-w-0"><p className="truncate font-medium">{customer.name}</p>{customer.phone && <p className="text-xs text-muted-foreground">{customer.phone}</p>}</div>
        <div className="shrink-0 text-right"><p className="font-semibold">{customer.points.toLocaleString("fr-FR")} pts</p><p className="text-xs text-muted-foreground">{formatCurrency(customer.points * rules.pointValueCents)}{customer.points >= rules.minRedeemPoints ? " · utilisables" : ""}</p></div>
      </Link>)}</CardContent></Card>}
    <Card><CardContent className="p-4 text-xs text-muted-foreground">Les points sont gagnés quand la vente est entièrement payée (y compris par un règlement de créance). Ils sont repris à proportion en cas de retour ou de remboursement. Les points utilisés sur une facture sont déduits au premier encaissement et rendus si la vente est remboursée. L’administrateur et le gérant peuvent corriger un solde depuis la fiche du client.</CardContent></Card>
  </>;
}
