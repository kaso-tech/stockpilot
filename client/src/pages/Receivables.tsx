import { CollectPaymentDialog, dayLabel } from "@/components/CustomerAccount";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/_core/hooks/useAuth";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { can } from "@shared/permissions";
import { CalendarClock, FileDown, HandCoins, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";

/** Créances clients : encours, retards, ancienneté et règlements. */
export default function Receivables() {
  const { user } = useAuth();
  const canCollect = can(user?.role, "sales.create", user?.permissions);
  const { data, isLoading } = trpc.customerCredit.overview.useQuery();
  const search_ = useSearch(); const [, setLocation] = useLocation();
  const { data: installmentSettings } = trpc.installments.settings.useQuery();
  const { data: plans = [] } = trpc.installments.list.useQuery(undefined, { enabled: Boolean(installmentSettings?.enabled || installmentSettings?.layaway.enabled) });
  const showPlans = Boolean(installmentSettings?.enabled || installmentSettings?.layaway.enabled) || plans.length > 0;
  const plansLabel = installmentSettings?.layaway.enabled && !installmentSettings.enabled ? "Mises de côté" : installmentSettings?.layaway.enabled ? "Plusieurs fois et mises de côté" : "Paiements en plusieurs fois";
  const tab = showPlans && new URLSearchParams(search_).get("onglet") === "echeanciers" ? "plans" : "customers";
  const setTab = (next: "plans" | "customers") => setLocation(next === "plans" ? "/creances?onglet=echeanciers" : "/creances", { replace: true });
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
    {showPlans && <div className="flex gap-1 rounded-xl border border-border bg-card p-1" role="tablist">{([["customers", "Par client"], ["plans", `${plansLabel}${plans.length ? ` (${plans.length})` : ""}`]] as const).map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)} className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium transition ${tab === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"}`}>{label}</button>)}</div>}
    {tab === "plans" ? <InstallmentList plans={plans} /> : <>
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
    </>}
    {collecting && <CollectPaymentDialog customerId={collecting.id} customerName={collecting.name} open onOpenChange={open => { if (!open) setCollecting(null); }} />}
  </div>;
}

type PlanRow = { saleId: number; invoiceNumber: string; customerId: number; customerName: string; owedCents: number; financedCents: number; paidCents: number; mode: string; count: number; paidCount: number; lateCents: number; next: { dueDate: string; amountCents: number } | null; finalDueDate: string | null; hold: boolean; ready: boolean; daysWithoutPayment: number };

/** Ventes à tempérament en cours : retards d'abord, puis prochaine échéance. */
function InstallmentList({ plans }: { plans: PlanRow[] }) {
  const late = plans.filter(plan => plan.lateCents > 0);
  const today = new Date().toISOString().slice(0, 10);
  const dueToday = plans.filter(plan => !plan.lateCents && plan.next?.dueDate === today);
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-3">
      {([["Reste à encaisser", formatCurrency(plans.reduce((sum, plan) => sum + plan.owedCents, 0)), "text-foreground"], ["En retard", `${formatCurrency(late.reduce((sum, plan) => sum + plan.lateCents, 0))}`, late.length ? "text-destructive" : "text-foreground"], ["À encaisser aujourd’hui", formatCurrency(dueToday.reduce((sum, plan) => sum + (plan.next?.amountCents ?? 0), 0)), dueToday.length ? "text-warning" : "text-foreground"]] as const).map(([label, value, tone]) => <Card key={label} className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="p-4"><p className="text-xs text-muted-foreground">{label}</p><p className={`mt-1 text-xl font-bold ${tone}`}>{value}</p></CardContent></Card>)}
    </div>
    <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="p-0">
      {plans.length ? <div className="divide-y divide-border">{plans.map(plan => {
        const share = plan.financedCents ? Math.round((plan.paidCents / plan.financedCents) * 100) : 0;
        return <Link key={plan.saleId} href={`/factures/${plan.saleId}`} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm hover:bg-accent/40">
          <div className="min-w-[180px] flex-1"><p className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">{plan.customerName}{plan.hold && <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${plan.ready ? "bg-violet-500/15 text-violet-700 dark:text-violet-300" : "bg-muted text-muted-foreground"}`}>{plan.ready ? "Prêt à remettre" : "Mis de côté"}</span>}</p><p className="text-xs text-muted-foreground">{plan.invoiceNumber} · {plan.ready ? "tout est payé" : plan.mode === "free" ? `paiement libre${plan.finalDueDate ? ` jusqu’au ${dayLabel(plan.finalDueDate)}` : ""}` : `${plan.paidCount}/${plan.count} échéances réglées`}</p></div>
          <div className="w-36"><div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{ width: `${share}%` }} /></div><p className="mt-1 text-xs text-muted-foreground">{formatCurrency(plan.paidCents)} versés</p></div>
          <div className="w-44 text-right">{plan.ready ? <p className="font-semibold text-violet-700 dark:text-violet-300">Produit à remettre</p> : plan.lateCents > 0 ? <p className="font-semibold text-destructive">{formatCurrency(plan.lateCents)} en retard</p> : plan.next ? <p className="font-semibold text-foreground">{formatCurrency(plan.next.amountCents)}</p> : <p className="font-semibold text-foreground">{formatCurrency(plan.owedCents)}</p>}{!plan.ready && <p className="text-xs text-muted-foreground">{plan.next ? `${plan.next.dueDate === today ? "Aujourd’hui" : dayLabel(plan.next.dueDate)}` : plan.hold ? `Dernier versement il y a ${plan.daysWithoutPayment} j` : "Sans date limite"} · reste {formatCurrency(plan.owedCents)}</p>}</div>
        </Link>;
      })}</div> : <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground"><CalendarClock className="h-6 w-6 text-primary" /><p>Aucun paiement en plusieurs fois ni mise de côté en cours.</p><p className="text-xs">Ouvrez une facture non soldée et choisissez « Échelonner le paiement » ou « Mettre de côté ».</p></div>}
    </CardContent></Card>
  </div>;
}
