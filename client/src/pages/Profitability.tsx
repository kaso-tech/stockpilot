import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency, currencyLabel } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { marginRate } from "@shared/profitability";
import { formatQuantity } from "@shared/quantity";
import type { inferRouterOutputs } from "@trpc/server";
import { ArrowDownRight, ArrowUpRight, Download, Info, Search, TrendingUp, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import type { AppRouter } from "../../../server/routers";

type Report = inferRouterOutputs<AppRouter>["profitability"]["report"];
type Figures = Report["totals"];
type Row = { key: string; id: number | null; name: string; sub: string; invoices: number; partners: number; quantity?: number; unit?: string; owedCents?: number; revenueCents: number; costCents: number; lossCents: number; commissionCents: number; discountCents: number; marginCents: number; netMarginCents: number };
type View = "customers" | "products" | "categories";
type Sort = "netMarginCents" | "revenueCents" | "rate" | "discountCents";

const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
function preset(kind: string) {
  const now = new Date();
  if (kind === "last_month") return { from: iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: iso(new Date(now.getFullYear(), now.getMonth(), 0)) };
  if (kind === "quarter") return { from: iso(new Date(now.getFullYear(), now.getMonth() - 2, 1)), to: iso(now) };
  if (kind === "year") return { from: iso(new Date(now.getFullYear(), 0, 1)), to: iso(now) };
  return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: iso(now) };
}
const PRESETS = [["month", "Ce mois"], ["last_month", "Mois dernier"], ["quarter", "3 derniers mois"], ["year", "Cette année"]] as const;
const rateLabel = (rate: number | null) => (rate == null ? "—" : `${rate.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`);
const rateTone = (rate: number | null) => (rate == null ? "text-muted-foreground" : rate < 0 ? "text-destructive" : rate < 5 ? "text-warning" : "text-success");
const fcfa = (cents: number) => Math.round(cents / 100);

function Delta({ now, before }: { now: number; before: number }) {
  if (!before) return <span className="text-xs text-muted-foreground">pas de comparaison</span>;
  const change = Math.round(((now - before) / Math.abs(before)) * 1000) / 10;
  const up = change >= 0;
  return <span className={`inline-flex items-center gap-0.5 text-xs font-medium ${up ? "text-success" : "text-destructive"}`}>{up ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}{up ? "+" : ""}{change.toLocaleString("fr-FR")} % vs période précédente</span>;
}

function Kpi({ label, value, hint, children }: { label: string; value: string; hint?: string; children?: React.ReactNode }) {
  return <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-1 p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="text-xl font-bold tracking-tight text-foreground">{value}</p>{hint && <p className="text-xs text-muted-foreground">{hint}</p>}{children}</CardContent></Card>;
}

export default function Profitability() {
  const [range, setRange] = useState(preset("month"));
  const [active, setActive] = useState<string>("month");
  const [warehouseId, setWarehouseId] = useState<number | null>(null);
  const [view, setView] = useState<View>("customers");
  const [sort, setSort] = useState<Sort>("netMarginCents");
  const [search, setSearch] = useState("");
  const [detail, setDetail] = useState<{ view: View; row: Row } | null>(null);
  const { data, isLoading, error } = trpc.profitability.report.useQuery({ ...range, warehouseId }, { placeholderData: previous => previous });

  const rows = useMemo<Row[]>(() => {
    if (!data) return [];
    const base: Row[] = view === "customers"
      ? data.customers.map(row => ({ ...row, key: `c${row.customerId}`, id: row.customerId, sub: row.customerId == null ? "Ventes sans client enregistré" : `${row.type === "wholesale" ? "Grossiste" : "Client"}${row.phone ? ` · ${row.phone}` : ""}`, partners: row.partners }))
      : view === "products"
        ? data.products.map(row => ({ ...row, key: `p${row.productId}`, id: row.productId, sub: `${row.reference}${row.category ? ` · ${row.category}` : ""}` }))
        : data.categories.map(row => ({ ...row, key: `k${row.name}`, id: null, sub: `${row.products} produit(s)`, invoices: 0, partners: row.products }));
    const query = search.trim().toLowerCase();
    return base.filter(row => !query || `${row.name} ${row.sub}`.toLowerCase().includes(query)).sort((a, b) => sort === "rate" ? (marginRate(a) ?? -1e9) - (marginRate(b) ?? -1e9) : b[sort] - a[sort]);
  }, [data, view, sort, search]);

  const totals = data?.totals;
  const losing = data ? data.products.filter(row => row.netMarginCents < 0) : [];
  const weakCustomers = data ? data.customers.filter(row => row.customerId != null && row.revenueCents > 0 && (marginRate(row) ?? 0) < 5) : [];
  const maxMargin = Math.max(1, ...rows.map(row => Math.abs(row.netMarginCents)));

  const exportCsv = () => {
    if (!data) return;
    const headers = [view === "customers" ? "Client" : view === "products" ? "Produit" : "Catégorie", "Détail", ...(view === "products" ? ["Quantité nette"] : []), `Chiffre d'affaires HT (${currencyLabel()})`, `Coût d'achat (${currencyLabel()})`, `Remises accordées (${currencyLabel()})`, `Pertes sur retours (${currencyLabel()})`, `Commissions (${currencyLabel()})`, `Marge nette (${currencyLabel()})`, "Taux de marge (%)", ...(view === "customers" ? [`Reste dû aujourd'hui (${currencyLabel()})`] : [])];
    downloadCsv(`rentabilite-${view === "customers" ? "clients" : view === "products" ? "produits" : "categories"}-${range.from}-${range.to}.csv`, headers, rows.map(row => [row.name, row.sub, ...(view === "products" ? [row.quantity ?? 0] : []), fcfa(row.revenueCents), fcfa(row.costCents), fcfa(row.discountCents), fcfa(row.lossCents), fcfa(row.commissionCents), fcfa(row.netMarginCents), marginRate(row) ?? "", ...(view === "customers" ? [fcfa(row.owedCents ?? 0)] : [])]));
  };

  return <div className="mx-auto max-w-6xl space-y-6">
    <header className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
      <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary"><TrendingUp className="h-5 w-5" /></span><div><h1 className="text-[22px] font-bold tracking-tight text-foreground">Rentabilité</h1><p className="text-sm text-muted-foreground">Ce que rapportent vraiment vos clients et vos produits, après remises, retours et commissions.</p></div></div>
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map(([value, label]) => <Button key={value} size="sm" variant={active === value ? "default" : "outline"} onClick={() => { setActive(value); setRange(preset(value)); }}>{label}</Button>)}
      </div>
    </header>
    <div className="flex flex-wrap items-end gap-3">
      <label className="block text-xs text-muted-foreground">Du<Input type="date" className="mt-1 w-40" value={range.from} onChange={event => { setActive("custom"); setRange({ ...range, from: event.target.value }); }} /></label>
      <label className="block text-xs text-muted-foreground">Au<Input type="date" className="mt-1 w-40" value={range.to} onChange={event => { setActive("custom"); setRange({ ...range, to: event.target.value }); }} /></label>
      {(data?.warehouses.length ?? 0) > 1 && <label className="text-xs text-muted-foreground">Entrepôt<select value={warehouseId ?? ""} onChange={event => setWarehouseId(Number(event.target.value) || null)} className="mt-1 block h-9 rounded-md border border-border bg-card px-2 text-sm text-foreground"><option value="">Tous les entrepôts</option>{data!.warehouses.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
    </div>
    {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error.message}</p>}
    {isLoading && !data ? <p className="py-12 text-center text-sm text-muted-foreground">Calcul en cours…</p> : totals && data && <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Chiffre d’affaires HT" value={formatCurrency(totals.revenueCents)} hint={`${data.period.invoices} vente(s) encaissée(s)${totals.deliveryFeeCents ? ` · + ${formatCurrency(totals.deliveryFeeCents)} de frais de livraison` : ""}`}><Delta now={totals.revenueCents} before={data.previous.revenueCents} /></Kpi>
        <Kpi label="Marge brute" value={formatCurrency(totals.marginCents)} hint={`Coût d’achat ${formatCurrency(totals.costCents)}${totals.lossCents ? ` · pertes ${formatCurrency(totals.lossCents)}` : ""}`} />
        <Kpi label="Remises et commissions" value={formatCurrency(totals.discountCents + totals.commissionCents)} hint={`Remises ${formatCurrency(totals.discountCents)} · commissions ${formatCurrency(totals.commissionCents)}`} />
        <Kpi label="Marge nette" value={formatCurrency(totals.netMarginCents)} hint={`Taux de marge ${rateLabel(marginRate(totals))}`}><Delta now={totals.netMarginCents} before={data.previous.netMarginCents} /></Kpi>
      </div>
      {(losing.length > 0 || weakCustomers.length > 0) && <Card className="gap-0 border-warning/40 bg-warning-soft/40 py-0 shadow-none"><CardContent className="space-y-1.5 p-4 text-sm">
        <p className="flex items-center gap-2 font-semibold text-foreground"><TriangleAlert className="h-4 w-4 text-warning" />À surveiller</p>
        {losing.length > 0 && <p className="text-foreground">{losing.length} produit(s) vendu(s) à perte sur la période : {losing.slice(0, 4).map(row => <button key={row.productId} className="font-medium text-primary hover:underline" onClick={() => setDetail({ view: "products", row: { ...row, key: `p${row.productId}`, id: row.productId, sub: row.reference } })}>{row.name}</button>).reduce<React.ReactNode[]>((acc, node, index) => index ? [...acc, ", ", node] : [node], [])}{losing.length > 4 ? "…" : ""}</p>}
        {weakCustomers.length > 0 && <p className="text-foreground">{weakCustomers.length} client(s) à moins de 5 % de marge : {weakCustomers.slice(0, 4).map(row => <button key={row.customerId} className="font-medium text-primary hover:underline" onClick={() => setDetail({ view: "customers", row: { ...row, key: `c${row.customerId}`, id: row.customerId, sub: "" } })}>{row.name}</button>).reduce<React.ReactNode[]>((acc, node, index) => index ? [...acc, ", ", node] : [node], [])}{weakCustomers.length > 4 ? "…" : ""}</p>}
      </CardContent></Card>}
      <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-1 rounded-lg bg-muted p-1">{([["customers", "Clients"], ["products", "Produits"], ["categories", "Catégories"]] as const).map(([value, label]) => <button key={value} onClick={() => setView(value)} className={`rounded-md px-3 py-1.5 text-sm font-medium ${view === value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>{label}</button>)}</div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" /><Input aria-label="Rechercher" className="w-48 pl-8" value={search} onChange={event => setSearch(event.target.value)} placeholder="Rechercher" /></div>
            <select aria-label="Trier par" value={sort} onChange={event => setSort(event.target.value as Sort)} className="h-9 rounded-md border border-border bg-card px-2 text-sm"><option value="netMarginCents">Plus rentables d’abord</option><option value="revenueCents">Plus gros chiffre d’affaires</option><option value="rate">Taux de marge le plus faible</option><option value="discountCents">Plus de remises</option></select>
            <Button size="sm" variant="outline" disabled={!rows.length} onClick={exportCsv}><Download className="mr-1.5 h-4 w-4" />Exporter</Button>
          </div>
        </div>
        {rows.length ? <>
          <div className="hidden overflow-x-auto md:block"><table className="w-full text-sm [&_td:not(:first-child)]:whitespace-nowrap">
            <thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th className="py-2 pr-3 font-medium">{view === "customers" ? "Client" : view === "products" ? "Produit" : "Catégorie"}</th>{view === "products" && <th className="px-3 py-2 text-right font-medium">Qté nette</th>}<th className="px-3 py-2 text-right font-medium">CA HT</th><th className="px-3 py-2 text-right font-medium">Coût</th><th className="px-3 py-2 text-right font-medium">Remises</th><th className="px-3 py-2 text-right font-medium">Commissions + pertes</th><th className="px-3 py-2 text-right font-medium">Marge nette</th><th className="px-3 py-2 text-right font-medium">Taux</th>{view === "customers" && <th className="py-2 pl-3 text-right font-medium">Reste dû</th>}</tr></thead>
            <tbody>{rows.map(row => { const rate = marginRate(row); return <tr key={row.key} onClick={() => view !== "categories" && setDetail({ view, row })} className={`border-b border-border/60 ${view !== "categories" ? "cursor-pointer hover:bg-accent/40" : ""}`}>
              <td className="py-2.5 pr-3"><p className="font-medium text-foreground">{row.name}</p><p className="text-xs text-muted-foreground">{row.sub}{view === "customers" ? ` · ${row.invoices} facture(s)` : view === "products" ? ` · ${row.partners} client(s)` : ""}</p></td>
              {view === "products" && <td className="px-3 py-2.5 text-right">{formatQuantity(row.quantity ?? 0)} <span className="text-xs text-muted-foreground">{row.unit}</span></td>}
              <td className="px-3 py-2.5 text-right">{formatCurrency(row.revenueCents)}</td><td className="px-3 py-2.5 text-right text-muted-foreground">{formatCurrency(row.costCents)}</td><td className="px-3 py-2.5 text-right text-muted-foreground">{formatCurrency(row.discountCents)}</td><td className="px-3 py-2.5 text-right text-muted-foreground">{formatCurrency(row.commissionCents + row.lossCents)}</td>
              <td className="px-3 py-2.5 text-right"><p className={`font-semibold ${row.netMarginCents < 0 ? "text-destructive" : "text-foreground"}`}>{formatCurrency(row.netMarginCents)}</p><div className="ml-auto mt-1 h-1 w-24 overflow-hidden rounded-full bg-muted"><div className={`h-full ${row.netMarginCents < 0 ? "bg-destructive" : "bg-primary"}`} style={{ width: `${(Math.abs(row.netMarginCents) / maxMargin) * 100}%` }} /></div></td>
              <td className={`px-3 py-2.5 text-right font-medium ${rateTone(rate)}`}>{rateLabel(rate)}</td>
              {view === "customers" && <td className={`py-2.5 pl-3 text-right ${row.owedCents ? "font-medium text-warning" : "text-muted-foreground"}`}>{row.owedCents ? formatCurrency(row.owedCents) : "—"}</td>}
            </tr>; })}</tbody>
          </table></div>
          <div className="space-y-2 md:hidden">{rows.map(row => { const rate = marginRate(row); return <button key={row.key} onClick={() => view !== "categories" && setDetail({ view, row })} className="w-full rounded-xl border border-border p-3 text-left">
            <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="font-medium text-foreground">{row.name}</p><p className="text-xs text-muted-foreground">{row.sub}</p></div><Badge className={`shrink-0 border-0 bg-muted ${rateTone(rate)}`}>{rateLabel(rate)}</Badge></div>
            <div className="mt-2 grid grid-cols-2 gap-1 text-xs"><span className="text-muted-foreground">CA HT</span><span className="text-right">{formatCurrency(row.revenueCents)}</span><span className="text-muted-foreground">Marge nette</span><span className={`text-right font-semibold ${row.netMarginCents < 0 ? "text-destructive" : "text-foreground"}`}>{formatCurrency(row.netMarginCents)}</span>{view === "customers" && row.owedCents ? <><span className="text-muted-foreground">Reste dû</span><span className="text-right font-medium text-warning">{formatCurrency(row.owedCents)}</span></> : null}</div>
          </button>; })}</div>
        </> : <p className="py-10 text-center text-sm text-muted-foreground">Aucune vente encaissée sur cette période.</p>}
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />Montants hors TVA, sur les ventes encaissées (même en partie ou à crédit). Le coût est le prix d’achat enregistré au moment de la vente. Les retours sont déduits ; un article retourné non remis en stock compte comme une perte. Les frais de livraison facturés ne sont pas comptés dans la marge.</p>
      </CardContent></Card>
    </>}
    {detail && data && <DetailDialog data={data} view={detail.view} row={detail.row} onClose={() => setDetail(null)} />}
  </div>;
}

/** Croisement : produits achetés par un client, ou clients d'un produit (avec le prix moyen obtenu). */
function DetailDialog({ data, view, row, onClose }: { data: Report; view: View; row: Row; onClose: () => void }) {
  const lines = data.pairs.filter(pair => (view === "customers" ? pair.customerId === row.id : pair.productId === row.id)).sort((a, b) => b.netMarginCents - a.netMarginCents);
  const nameOf = (pair: (typeof lines)[number]) => view === "customers" ? (data.products.find(item => item.productId === pair.productId)?.name ?? "") : (data.customers.find(item => item.customerId === pair.customerId)?.name ?? "");
  const unit = view === "products" ? data.products.find(item => item.productId === row.id)?.unit : null;
  const rate = marginRate(row);
  return <Dialog open onOpenChange={value => { if (!value) onClose(); }}>
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader><DialogTitle>{row.name}</DialogTitle><DialogDescription>{data.period.from.split("-").reverse().join("/")} au {data.period.to.split("-").reverse().join("/")} · CA HT {formatCurrency(row.revenueCents)} · marge nette <span className={rateTone(rate)}>{formatCurrency(row.netMarginCents)} ({rateLabel(rate)})</span></DialogDescription></DialogHeader>
      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        {[["Coût d’achat", row.costCents], ["Remises", row.discountCents], ["Commissions", row.commissionCents], ["Pertes retours", row.lossCents]].map(([label, value]) => <div key={label as string} className="rounded-lg border border-border p-2"><p className="text-xs text-muted-foreground">{label}</p><p className="font-medium">{formatCurrency(value as number)}</p></div>)}
      </div>
      <h3 className="pt-1 text-sm font-semibold text-foreground">{view === "customers" ? "Produits achetés" : "Clients"}</h3>
      <div className="divide-y divide-border rounded-xl border border-border">{lines.map(pair => { const lineRate = marginRate(pair); const average = pair.quantity > 0 ? Math.round(pair.revenueCents / pair.quantity) : 0; return <div key={`${pair.customerId}:${pair.productId}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
        <div className="min-w-0"><p className="font-medium text-foreground">{nameOf(pair) || "Clients comptoir"}</p><p className="text-xs text-muted-foreground">{formatQuantity(pair.quantity)} {unit ?? data.products.find(item => item.productId === pair.productId)?.unit ?? ""} · prix moyen HT {formatCurrency(average)} · coût moyen {formatCurrency(pair.quantity > 0 ? Math.round(pair.costCents / pair.quantity) : 0)}</p></div>
        <div className="text-right"><p className={`font-semibold ${pair.netMarginCents < 0 ? "text-destructive" : "text-foreground"}`}>{formatCurrency(pair.netMarginCents)}</p><p className={`text-xs ${rateTone(lineRate)}`}>{rateLabel(lineRate)} · CA {formatCurrency(pair.revenueCents)}</p></div>
      </div>; })}</div>
    </DialogContent>
  </Dialog>;
}
