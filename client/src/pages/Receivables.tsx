import { CollectPaymentDialog, dayLabel } from "@/components/CustomerAccount";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/_core/hooks/useAuth";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { can } from "@shared/permissions";
import { FileDown, HandCoins, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "wouter";

/** Créances clients : encours, retards, ancienneté et règlements. */
export default function Receivables() {
  const { user } = useAuth();
  const canCollect = can(user?.role, "sales.create", user?.permissions);
  const { data, isLoading } = trpc.customerCredit.overview.useQuery();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "overdue" | "limit">("all");
  const [collecting, setCollecting] = useState<{ id: number; name: string } | null>(null);
  const rows = useMemo(() => (data?.customers ?? []).filter(row => {
    if (search.trim() && !`${row.name} ${row.phone ?? ""}`.toLowerCase().includes(search.trim().toLowerCase())) return false;
    if (filter === "overdue") return row.overdueCents > 0;
    if (filter === "limit") return row.creditLimitCents !== null && row.outstandingCents >= row.creditLimitCents * 0.9;
    return true;
  }), [data, search, filter]);
  const totals = data?.totals;
  const aging = totals?.aging;
  const exportCsv = () => downloadCsv(`creances-${new Date().toISOString().slice(0, 10)}.csv`, ["Client", "Téléphone", "Encours", "Échu", "Retard max (j)", "Factures", "Plafond", "Délai (j)", "Crédit suspendu"],
    rows.map(row => [row.name, row.phone, row.outstandingCents / 100, row.overdueCents / 100, row.maxOverdueDays, row.openCount, row.creditLimitCents === null ? "" : row.creditLimitCents / 100, row.paymentTermDays ?? "", row.creditBlocked ? "oui" : ""]));
  return <div className="mx-auto max-w-5xl space-y-6">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary"><HandCoins className="h-5 w-5" /></span><div><h1 className="text-[22px] font-bold tracking-tight text-foreground">Créances clients</h1><p className="text-sm text-muted-foreground">Ce que vos clients vous doivent : factures non soldées et ventes réglées « à crédit ».</p></div></div>
      <Button size="sm" variant="outline" disabled={!rows.length} onClick={exportCsv}><FileDown className="mr-1.5 h-4 w-4" />Exporter CSV</Button>
    </header>
    <div className="grid gap-3 sm:grid-cols-3">
      {[["Encours total", formatCurrency(totals?.outstandingCents ?? 0), "text-foreground"], ["Échu impayé", formatCurrency(totals?.overdueCents ?? 0), totals?.overdueCents ? "text-destructive" : "text-foreground"], ["Clients débiteurs", String(totals?.customerCount ?? 0), "text-foreground"]].map(([label, value, tone]) => <Card key={label} className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="p-4"><p className="text-xs text-muted-foreground">{label}</p><p className={`mt-1 text-xl font-bold ${tone}`}>{value}</p></CardContent></Card>)}
    </div>
    {aging && (totals?.outstandingCents ?? 0) > 0 && <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-2 p-4">
      <p className="text-sm font-semibold text-foreground">Ancienneté</p>
      <div className="flex h-3 overflow-hidden rounded-full bg-muted">{([["current", "bg-primary"], ["late30", "bg-warning"], ["late60", "bg-orange-500"], ["late90", "bg-destructive"]] as const).map(([key, tone]) => aging[key] > 0 && <div key={key} className={tone} style={{ width: `${(aging[key] / totals!.outstandingCents) * 100}%` }} />)}</div>
      <div className="grid gap-2 text-xs sm:grid-cols-4">{([["current", "À échoir", "bg-primary"], ["late30", "1 à 30 j de retard", "bg-warning"], ["late60", "31 à 60 j", "bg-orange-500"], ["late90", "Plus de 60 j", "bg-destructive"]] as const).map(([key, label, tone]) => <p key={key} className="flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-full ${tone}`} /><span className="text-muted-foreground">{label} :</span><span className="font-semibold text-foreground">{formatCurrency(aging[key])}</span></p>)}</div>
    </CardContent></Card>}
    <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-4 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="Rechercher un client" value={search} onChange={event => setSearch(event.target.value)} placeholder="Rechercher un client" className="pl-9" /></label>
        {([["all", "Tous"], ["overdue", "En retard"], ["limit", "Proches du plafond"]] as const).map(([value, label]) => <Button key={value} size="sm" variant={filter === value ? "default" : "outline"} onClick={() => setFilter(value)}>{label}</Button>)}
      </div>
      {isLoading ? <p className="text-sm text-muted-foreground">Chargement…</p> : rows.length ? <div className="divide-y divide-border rounded-xl border border-border">{rows.map(row => {
        const usage = row.creditLimitCents ? Math.min(100, Math.round((row.outstandingCents / row.creditLimitCents) * 100)) : null;
        return <div key={row.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
          <div className="min-w-[180px] flex-1"><Link href={`/clients/${row.id}`} className="font-medium text-primary hover:underline">{row.name}</Link>{row.creditBlocked && <span className="ml-2 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">Crédit suspendu</span>}<p className="text-xs text-muted-foreground">{row.phone ?? "—"} · {row.openCount} facture(s){row.oldestDue ? ` · plus ancienne échéance ${dayLabel(row.oldestDue)}` : ""}</p></div>
          <div className="w-40">{usage !== null ? <><div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={`h-full ${usage >= 90 ? "bg-destructive" : usage >= 70 ? "bg-warning" : "bg-primary"}`} style={{ width: `${usage}%` }} /></div><p className="mt-1 text-xs text-muted-foreground">{usage} % du plafond ({formatCurrency(row.creditLimitCents!)})</p></> : <p className="text-xs text-muted-foreground">Sans plafond</p>}</div>
          <div className="w-36 text-right"><p className="font-semibold text-foreground">{formatCurrency(row.outstandingCents)}</p>{row.overdueCents > 0 ? <p className="text-xs font-medium text-destructive">{formatCurrency(row.overdueCents)} échu · {row.maxOverdueDays} j</p> : <p className="text-xs text-muted-foreground">À jour</p>}</div>
          {canCollect && <Button size="sm" variant="outline" disabled={!row.outstandingCents} onClick={() => setCollecting({ id: row.id, name: row.name })}>Encaisser</Button>}
        </div>;
      })}</div> : <p className="py-8 text-center text-sm text-muted-foreground">{data?.customers.length ? "Aucun client ne correspond." : "Aucune créance : toutes les ventes sont réglées."}</p>}
    </CardContent></Card>
    {collecting && <CollectPaymentDialog customerId={collecting.id} customerName={collecting.name} open onOpenChange={open => { if (!open) setCollecting(null); }} />}
  </div>;
}
