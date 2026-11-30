import { ArrowDownRight, ArrowUpRight, ChevronRight, Clock3, FilePlus2, PackageX, ReceiptText, ShoppingCart, Undo2, UserPlus, CheckCircle2 } from "lucide-react";
import { useLocation } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { MyEarningsCard } from "@/components/MyEarningsCard";
import { StatCard } from "@/components/page";
import { Button } from "@/components/ui/button";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { formatCurrency, formatDate } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { can } from "@shared/permissions";

const statusLabels: Record<string, { label: string; className: string }> = {
  paid: { label: "Payée", className: "bg-success-soft text-success" },
  partial: { label: "Paiement partiel", className: "bg-warning-soft text-warning" },
  draft: { label: "En attente", className: "bg-muted text-muted-foreground" },
  queued: { label: "En caisse", className: "bg-primary/10 text-primary" },
  parked: { label: "Mis de côté", className: "bg-muted text-muted-foreground" },
  returned: { label: "Renvoyé", className: "bg-warning-soft text-warning" },
};

/** Évolution par rapport au même jour de la semaine passée (null si rien à comparer). */
function trend(current: number, previous: number) {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

/** Accueil « Ma journée » du vendeur : ses ventes, ses tickets en caisse, ses gains ; pas d’alertes à traiter. */
export default function SellerSpace() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const { activeWarehouseId, activeWarehouse } = useActiveWarehouse();
  const { data, isLoading } = trpc.sellerSpace.today.useQuery({ warehouseId: activeWarehouseId ?? undefined }, { refetchInterval: 60_000 });
  const capabilities = trpc.posTickets.capabilities.useQuery({ warehouseId: activeWarehouseId ?? 0 }, { enabled: Boolean(activeWarehouseId) });
  const firstName = user?.name?.trim().split(/\s+/)[0];
  const todayRaw = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  const today = todayRaw.charAt(0).toUpperCase() + todayRaw.slice(1);
  const weekday = new Intl.DateTimeFormat("fr-FR", { weekday: "long" }).format(new Date());
  const canSell = can(user?.role, "sales.create", user?.permissions);
  const canAddCustomer = can(user?.role, "customers.manage", user?.permissions);
  const sales = data?.sales;
  const change = sales ? trend(sales.todayRevenueCents, sales.lastWeekRevenueCents) : null;
  const tickets = data?.tickets;
  const showTickets = Boolean(capabilities.data?.hasCashier || (tickets && tickets.queued + tickets.returned + tickets.collected > 0));
  const openSale = (sale: { id: number; channel: string }) => setLocation(sale.channel === "pos" ? `/tickets?ticket=${sale.id}` : `/factures/${sale.id}`);

  return <div className="stagger mx-auto max-w-4xl space-y-5">
    <header className="min-w-0">
      <p className="text-xs font-medium text-primary">Ma journée</p>
      <h1 className="text-[22px] font-bold tracking-tight text-foreground">Bonjour{firstName ? ` ${firstName}` : ""}</h1>
      <p className="mt-0.5 text-[13px] text-muted-foreground"><span>{today}</span>{activeWarehouse && <> · <span className="font-medium text-foreground">{activeWarehouse.name}</span></>}</p>
    </header>

    {canSell && <div className="grid grid-cols-2 gap-2">
      <Button onClick={() => setLocation("/pos")} className="col-span-2 h-12 text-base"><ShoppingCart className="h-5 w-5" />Vente rapide</Button>
      <Button onClick={() => setLocation("/factures/nouvelle")} variant="outline" className={`h-10 ${canAddCustomer ? "" : "col-span-2"}`}><FilePlus2 className="h-4 w-4" />Nouvelle facture</Button>
      {canAddCustomer && <Button onClick={() => setLocation("/clients?nouveau=1")} variant="outline" className="h-10"><UserPlus className="h-4 w-4" />Nouveau client</Button>}
    </div>}

    <section className="grid grid-cols-2 gap-3">
      <StatCard label="Mes ventes aujourd’hui" value={isLoading || !sales ? "…" : formatCurrency(sales.todayRevenueCents)} tone="primary" note={sales ? <span className="inline-flex flex-wrap items-center gap-1">{sales.todayCount} vente{sales.todayCount > 1 ? "s" : ""}{change !== null && <span className={`inline-flex items-center gap-0.5 font-medium ${change >= 0 ? "text-success" : "text-warning"}`}>{change >= 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}{change >= 0 ? "+" : ""}{change} % vs {weekday} dernier</span>}</span> : undefined} />
      <StatCard label="Panier moyen" value={isLoading || !sales ? "…" : formatCurrency(sales.averageBasketCents)} note={sales && sales.lastWeekCount ? `${sales.lastWeekCount} vente${sales.lastWeekCount > 1 ? "s" : ""} ${weekday} dernier` : "Aujourd’hui"} />
    </section>

    {showTickets && tickets && <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-5 py-4"><p className="font-semibold text-foreground">Mes tickets en caisse aujourd’hui</p>{tickets.returned > 0 && <Button size="sm" variant="ghost" onClick={() => setLocation("/pos")} className="h-8 px-2 text-xs text-warning">Voir les renvoyés</Button>}</div>
      <div className="grid grid-cols-3 divide-x divide-border">
        <div className="px-4 py-3"><p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Clock3 className="h-3.5 w-3.5" />En attente</p><p className="mt-1 text-xl font-bold text-foreground">{tickets.queued}</p>{tickets.queuedNumbers.length > 0 && <p className="truncate text-[11px] text-faint">n° {tickets.queuedNumbers.join(", ")}</p>}</div>
        <div className="px-4 py-3"><p className="flex items-center gap-1.5 text-xs text-muted-foreground"><CheckCircle2 className="h-3.5 w-3.5" />Encaissés</p><p className="mt-1 text-xl font-bold text-success">{tickets.collected}</p></div>
        <div className="px-4 py-3"><p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Undo2 className="h-3.5 w-3.5" />Renvoyés</p><p className={`mt-1 text-xl font-bold ${tickets.returned ? "text-warning" : "text-foreground"}`}>{tickets.returned}</p></div>
      </div>
    </section>}

    <MyEarningsCard />

    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-5 py-4"><p className="font-semibold text-foreground">Mes dernières ventes</p><Button size="sm" variant="ghost" onClick={() => setLocation("/tickets")} className="h-8 px-2 text-xs text-primary">Tout voir</Button></div>
      {data?.latest.length ? <div className="divide-y divide-border">{data.latest.map(sale => { const status = statusLabels[sale.stage ?? sale.status] ?? statusLabels.draft; return <button key={sale.id} type="button" onClick={() => openSale(sale)} className="group flex w-full items-center gap-3 px-5 py-3 text-left transition hover:bg-accent/50"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent text-primary"><ReceiptText className="h-4 w-4" /></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-foreground">{sale.channel === "pos" ? "Ticket" : "Facture"} {sale.invoiceNumber}</span><span className="block truncate text-xs text-faint">{formatDate(sale.createdAt, true)}{sale.customerName ? ` · ${sale.customerName}` : ""}</span></span><span className="shrink-0 text-right"><span className="block text-sm font-semibold tabular-nums text-foreground">{formatCurrency(sale.totalCents)}</span><span className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[10px] font-medium ${status.className}`}>{status.label}</span></span><ChevronRight className="h-4 w-4 shrink-0 text-faint transition group-hover:text-primary" /></button>; })}</div> : <p className="px-5 py-8 text-center text-sm text-faint">{isLoading ? "Chargement…" : "Aucune vente pour le moment. Touchez « Vente rapide » pour commencer."}</p>}
    </section>

    {data?.ruptures && data.ruptures.count > 0 && <section className="rounded-xl border border-border bg-card px-5 py-4">
      <p className="flex items-center gap-2 font-semibold text-foreground"><PackageX className="h-4 w-4 text-warning" />En rupture dans mon dépôt <span className="text-sm font-normal text-muted-foreground">({data.ruptures.count})</span></p>
      <p className="mt-1 text-xs text-muted-foreground">Pour information : ne les promettez pas au client. Votre gérant s’occupe du réapprovisionnement.</p>
      <div className="mt-3 flex flex-wrap gap-1.5">{data.ruptures.items.map(item => <span key={item.productId} className="rounded-full bg-muted px-2.5 py-1 text-xs text-foreground">{item.name}</span>)}{data.ruptures.count > data.ruptures.items.length && <span className="rounded-full px-2.5 py-1 text-xs text-faint">+ {data.ruptures.count - data.ruptures.items.length} autres</span>}</div>
    </section>}
  </div>;
}
