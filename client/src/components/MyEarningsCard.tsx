import { ChevronRight, Wallet } from "lucide-react";
import { useLocation } from "wouter";
import { formatCurrency } from "@/lib/format";
import { earningsStatusLabel, monthLabel } from "@/lib/earnings";
import { trpc } from "@/lib/trpc";

/** Carte « Mes gains du mois » des accueils (vendeur, caissier, gérant, agent) ; rien si le compte n’a pas de fiche. */
export function MyEarningsCard() {
  const [, setLocation] = useLocation();
  const { data } = trpc.myEarnings.summary.useQuery(undefined, { staleTime: 60_000 });
  if (!data) return null;
  const status = earningsStatusLabel(data.status, data.netCents, data.remainingCents);
  return <button type="button" onClick={() => setLocation("/mes-gains")} className="lift group flex w-full items-center gap-4 rounded-2xl border border-primary/25 bg-primary/[0.06] p-4 text-left transition hover:border-primary/40 sm:p-5">
    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground"><Wallet className="h-5 w-5" /></span>
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-center gap-2"><span className="text-sm font-medium text-muted-foreground">Mes gains · {monthLabel(data.periodLabel)}</span><span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${status.className}`}>{status.label}</span></span>
      {data.hasProfile ? <>
        <span className="mt-1 block text-[22px] font-bold leading-tight tracking-tight text-foreground">{formatCurrency(data.remainingCents)} <span className="text-sm font-medium text-muted-foreground">à recevoir</span></span>
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">{data.commissionSalesCount ? `${formatCurrency(data.commissionCents)} de commissions sur ${data.commissionSalesCount} vente${data.commissionSalesCount > 1 ? "s" : ""} · ` : ""}Déjà reçu : {formatCurrency(data.paidCents)}</span>
      </> : <span className="mt-1 block text-sm text-muted-foreground">Rémunération non renseignée sur votre fiche.</span>}
    </span>
    <ChevronRight className="h-5 w-5 shrink-0 text-faint transition group-hover:text-primary" />
  </button>;
}
