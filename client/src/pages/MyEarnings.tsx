import { useState } from "react";
import { Banknote, ReceiptText } from "lucide-react";
import { HeroStats } from "@/components/HeroStats";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatDate } from "@/lib/format";
import { earningsStatusLabel, monthLabel, paymentKindLabels, remunerationText } from "@/lib/earnings";
import { trpc } from "@/lib/trpc";

const channelLabels: Record<string, string> = { pos: "Ticket", invoice: "Facture", quote: "Devis" };
const COMMISSIONS_SHOWN = 30;

/** « Mes gains » : ce que le membre connecté gagne et a reçu, avec les mêmes chiffres que « Paie du mois ». */
export default function MyEarnings() {
  const [periodLabel, setPeriodLabel] = useState<string | undefined>(undefined);
  const [showAllCommissions, setShowAllCommissions] = useState(false);
  const { data, isLoading, error } = trpc.myEarnings.get.useQuery(periodLabel ? { periodLabel } : undefined);
  if (isLoading) return <div className="py-20 text-center text-sm text-faint">Chargement de vos gains…</div>;
  if (error) return <section className="mx-auto max-w-xl rounded-xl border border-border bg-card p-6"><h1 className="text-lg font-semibold">Mes gains</h1><p className="mt-2 text-sm text-muted-foreground">{error.message}</p></section>;
  if (!data?.member) return <section className="mx-auto max-w-xl rounded-xl border border-border bg-card p-6"><h1 className="text-lg font-semibold">Mes gains</h1><p className="mt-2 text-sm text-muted-foreground">Votre compte n’est pas rattaché à une fiche de l’équipe : il n’y a pas de rémunération à afficher.</p></section>;
  const { month } = data;
  const status = earningsStatusLabel(month.status, month.netCents, month.remainingCents);
  const paidShare = month.netCents > 0 ? Math.min(100, Math.round((month.paidCents / month.netCents) * 100)) : 0;
  const rows: Array<[string, number, string?]> = [
    ["Salaire fixe", month.fixedCents],
    [`Commissions${month.commissionSales.length ? ` · ${month.commissionSales.length} vente${month.commissionSales.length > 1 ? "s" : ""}` : ""}`, month.commissionCents],
    ["Indemnités du mois", month.allowanceCents],
    ["Primes", month.bonusCents],
    ["Retenues", -month.deductionCents],
  ];
  const visibleRows = rows.filter(([, value]) => value !== 0);
  const maxNet = Math.max(1, ...data.history.map(item => item.netCents));
  // Évolution du total par rapport au mois précédent (historique trié du plus récent au plus ancien ou l'inverse).
  const sortedHistory = [...data.history].sort((a, b) => a.periodLabel.localeCompare(b.periodLabel));
  const previous = sortedHistory.filter(item => item.periodLabel < month.periodLabel).at(-1);
  const change = previous && previous.netCents > 0 ? Math.round(((month.netCents - previous.netCents) / previous.netCents) * 100) : null;
  const commissions = showAllCommissions ? month.commissionSales : month.commissionSales.slice(0, COMMISSIONS_SHOWN);

  return <div className="mx-auto max-w-4xl space-y-5">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0"><p className="text-xs font-medium text-primary">Ma rémunération</p><h1 className="text-[22px] font-bold tracking-tight text-foreground">Mes gains</h1><p className="mt-1 text-sm text-muted-foreground">{remunerationText(month.profile)}</p></div>
      <select aria-label="Mois" value={data.periodLabel} onChange={event => { setPeriodLabel(event.target.value); setShowAllCommissions(false); }} className="h-10 rounded-lg border border-input bg-card px-3 text-sm text-foreground">{data.months.map(item => <option key={item} value={item}>{monthLabel(item)}</option>)}</select>
    </header>

    <HeroStats ariaLabel="Mes gains du mois" eyebrow={`Reste à recevoir · ${monthLabel(month.periodLabel)}`} loading={false} amountCents={month.remainingCents}
      subline={`Déjà reçu ${formatCurrency(month.paidCents)} sur ${formatCurrency(month.netCents)}`}
      badge={{ label: status.label, tone: status.label === "Payée" ? "ok" : "neutral", icon: status.label === "Payée" ? "check" : month.status === "validated" ? "lock" : "calendar" }}
      stats={[
        { label: "Total du mois", value: formatCurrency(month.netCents), note: change === null ? (month.status === "estimate" ? "Estimation en cours" : "—") : `${change >= 0 ? "+" : "−"}${Math.abs(change)} % vs mois précédent` },
        { label: "Commissions", value: formatCurrency(month.commissionCents), note: `${month.commissionSales.length} vente${month.commissionSales.length > 1 ? "s" : ""}` },
        month.fixedCents > 0
          ? { label: "Salaire fixe", value: formatCurrency(month.fixedCents), note: month.allowanceCents || month.bonusCents ? `+ ${formatCurrency(month.allowanceCents + month.bonusCents)} primes et indemnités` : "Hors primes" }
          : { label: "Primes et indemnités", value: formatCurrency(month.allowanceCents + month.bonusCents), note: month.deductionCents ? `Retenues : ${formatCurrency(month.deductionCents)}` : "Sans retenue" },
        { label: "Déjà reçu", value: formatCurrency(month.paidCents), note: `${month.payments.length} paiement${month.payments.length > 1 ? "s" : ""}` },
      ]}>
      <div className="h-1.5 overflow-hidden rounded-full bg-(--hero-fg)/15 md:h-2" role="progressbar" aria-label="Part déjà reçue" aria-valuenow={paidShare} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-(--hero-up) transition-all" style={{ width: `${paidShare}%` }} /></div>
      {(month.status === "estimate" || month.status === "draft") && <p className="mt-2 hidden text-xs text-(--hero-fg)/60 md:block">{month.status === "estimate" ? "Montant estimé : il sera confirmé quand la paie du mois sera validée." : "La paie du mois est en préparation."}</p>}
    </HeroStats>

    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="border-b border-border px-5 py-4"><p className="font-semibold text-foreground">Détail du mois</p></div>
      <dl className="divide-y divide-border text-sm">
        {visibleRows.length ? visibleRows.map(([label, value]) => <div key={label} className="flex items-center justify-between gap-3 px-5 py-3"><dt className="text-muted-foreground">{label}</dt><dd className={`font-medium tabular-nums ${value < 0 ? "text-destructive" : "text-foreground"}`}>{value < 0 ? `− ${formatCurrency(-value)}` : formatCurrency(value)}</dd></div>) : <div className="px-5 py-4 text-muted-foreground">Rien à percevoir pour ce mois.</div>}
        <div className="flex items-center justify-between gap-3 bg-muted/40 px-5 py-3"><dt className="font-semibold text-foreground">Total du mois</dt><dd className="font-bold tabular-nums text-foreground">{formatCurrency(month.netCents)}</dd></div>
        <div className="flex items-center justify-between gap-3 px-5 py-3"><dt className="text-muted-foreground">Déjà reçu</dt><dd className="font-medium tabular-nums text-success">{formatCurrency(month.paidCents)}</dd></div>
        <div className="flex items-center justify-between gap-3 px-5 py-3"><dt className="font-semibold text-foreground">Reste à recevoir</dt><dd className="font-bold tabular-nums text-primary">{formatCurrency(month.remainingCents)}</dd></div>
      </dl>
      {month.note && <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">Note de la paie : {month.note}</p>}
      {month.dailyAllowancePaidCents > 0 && <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">En plus, {formatCurrency(month.dailyAllowancePaidCents)} d’indemnités vous ont été versées au jour le jour ce mois-ci.</p>}
    </section>

    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-5 py-4"><p className="font-semibold text-foreground">Paiements reçus</p><Badge className="border-0 bg-primary/10 text-primary">{month.payments.length}</Badge></div>
      {month.payments.length ? <div className="divide-y divide-border">{month.payments.map(payment => <div key={payment.id} className="flex items-center gap-3 px-5 py-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-success-soft text-success"><Banknote className="h-4 w-4" /></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-foreground">{paymentKindLabels[payment.paymentKind] ?? "Paiement"}</span><span className="block text-xs text-faint">{formatDate(payment.paidAt)}</span></span><span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{formatCurrency(payment.amountCents)}</span></div>)}</div> : <p className="px-5 py-6 text-center text-sm text-faint">Aucun paiement reçu pour ce mois.</p>}
    </section>

    {(month.commissionSales.length > 0 || month.commissionCents > 0) && <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-5 py-4"><p className="font-semibold text-foreground">Mes commissions vente par vente</p><Badge className="border-0 bg-primary/10 text-primary">{formatCurrency(month.commissionCents)}</Badge></div>
      <div className="divide-y divide-border">{commissions.map(sale => <div key={sale.saleId} className="flex items-center gap-3 px-5 py-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent text-primary"><ReceiptText className="h-4 w-4" /></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-foreground">{channelLabels[sale.channel] ?? "Vente"} {sale.invoiceNumber}{sale.status === "void" ? " · annulée" : ""}</span><span className="block text-xs text-faint">{formatDate(sale.saleDate)} · vente de {formatCurrency(sale.totalCents)}</span></span><span className={`shrink-0 text-sm font-semibold tabular-nums ${sale.commissionCents < 0 ? "text-destructive" : "text-primary"}`}>{sale.commissionCents < 0 ? `− ${formatCurrency(-sale.commissionCents)}` : `+ ${formatCurrency(sale.commissionCents)}`}</span></div>)}</div>
      {month.commissionSales.length > COMMISSIONS_SHOWN && !showAllCommissions && <div className="border-t border-border p-3 text-center"><Button variant="ghost" size="sm" onClick={() => setShowAllCommissions(true)} className="text-primary">Voir les {month.commissionSales.length} ventes</Button></div>}
    </section>}

    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="border-b border-border px-5 py-4"><p className="font-semibold text-foreground">Mes 12 derniers mois</p></div>
      <div className="divide-y divide-border">{data.history.map(item => { const itemStatus = earningsStatusLabel(item.status, item.netCents, item.remainingCents); return <button key={item.periodLabel} type="button" onClick={() => { setPeriodLabel(item.periodLabel); setShowAllCommissions(false); window.scrollTo({ top: 0, behavior: "smooth" }); }} className={`flex w-full items-center gap-3 px-5 py-3 text-left transition hover:bg-accent/50 ${item.periodLabel === data.periodLabel ? "bg-primary/[0.05]" : ""}`}><span className="w-32 shrink-0 text-sm text-foreground">{monthLabel(item.periodLabel)}</span><span className="hidden h-1.5 flex-1 overflow-hidden rounded-full bg-muted sm:block"><span className="block h-full rounded-full bg-primary/70" style={{ width: `${Math.round((item.netCents / maxNet) * 100)}%` }} /></span><span className="min-w-0 flex-1 text-right sm:flex-none sm:w-36"><span className="block text-sm font-semibold tabular-nums text-foreground">{formatCurrency(item.netCents)}</span><span className={`text-[11px] ${item.remainingCents > 0 && item.netCents > 0 ? "text-warning" : "text-faint"}`}>{item.netCents === 0 ? "—" : item.remainingCents > 0 ? `reste ${formatCurrency(item.remainingCents)}` : itemStatus.label}</span></span></button>; })}</div>
    </section>
  </div>;
}
