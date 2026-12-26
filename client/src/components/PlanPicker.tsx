import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { daysUntil } from "@/hooks/usePlan";
import { FOUNDER_SLOTS, planDefinition } from "@shared/plans";
import { Check, Crown, ExternalLink, Loader2, Sparkles } from "lucide-react";
import { useState } from "react";

const xof = (amount: number) => `${amount.toLocaleString("fr-FR").replace(/\u202f|\u00a0/g, " ")} FCFA`;
const day = (value: string | Date) => new Date(value).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
type DbPlan = { id: number; code: string; name: string; description: string | null; priceCents: number; annualPriceXof: number; founderPriceXof: number; founderAnnualPriceXof: number };
type Status = { state: string; code: string | null; name: string; limits: Record<string, number | undefined>; trialEndsAt: string | Date | null; periodEndsAt: string | Date | null; graceEndsAt: string | Date | null; founder: boolean; billingInterval: string; usage: Record<string, number> | null; recentDeactivation?: { detail: string | null; createdAt: string | Date } | null } | null;
type Interval = "monthly" | "annual";

const USAGE_LABELS: Array<[string, string]> = [["users", "Utilisateurs"], ["products", "Produits"], ["warehouses", "Boutiques et dépôts"], ["creditCustomers", "Clients à crédit"]];

/** Offre en cours, utilisation des limites et choix d'une offre (mensuel ou annuel, prix Fondateur). */
export function CurrentPlan({ status }: { status: Status }) {
  if (!status) return null;
  const trialDays = daysUntil(status.trialEndsAt);
  const line = status.state === "trial" ? `Essai gratuit de l’offre ${status.name} : ${trialDays} jour${trialDays === 1 ? "" : "s"} restant${trialDays === 1 ? "" : "s"} (jusqu’au ${day(status.trialEndsAt!)}). Ensuite, votre compte passe en Gratuit sans rien perdre, sauf si vous choisissez une offre.`
    : status.state === "active" ? `Abonnement ${status.billingInterval === "annual" ? "annuel" : "mensuel"} actif jusqu’au ${day(status.periodEndsAt!)}.`
    : status.state === "grace" ? `Votre abonnement est arrivé à échéance. Renouvelez avant le ${day(status.graceEndsAt!)} pour ne pas repasser en Gratuit.`
    : status.state === "free" ? "Vous utilisez l’offre Gratuit. Vos données sont conservées ; choisissez une offre quand votre activité en a besoin."
    : status.state === "manual" ? "Offre attribuée par l’équipe StockPilot." : "Votre entreprise dispose d’un accès complet.";
  const usage = status.usage;
  return <Card className={`gap-0 py-0 ${status.state === "grace" ? "border-warning/40" : "border-primary/25"}`}><CardContent className="space-y-4 p-6">
    <div className="flex flex-wrap items-center gap-2"><p className="text-lg font-semibold text-foreground">Offre actuelle : {status.name}</p>
      {status.state === "trial" && <Badge className="border-0 bg-primary/10 text-primary">Essai</Badge>}
      {status.state === "grace" && <Badge className="border-0 bg-warning-soft text-warning">À renouveler</Badge>}
      {status.founder && <Badge className="border-0 bg-amber-100 text-amber-800"><Crown className="mr-1 h-3 w-3" />Fondateur</Badge>}</div>
    <p className="text-sm text-muted-foreground">{line}</p>
    {status.recentDeactivation?.detail && <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-foreground">Le {day(status.recentDeactivation.createdAt)} : {status.recentDeactivation.detail}</p>}
    {usage && <div className="grid gap-3 sm:grid-cols-2">{USAGE_LABELS.map(([key, label]) => {
      const limit = status.limits[key]; const used = usage[key] ?? 0;
      const ratio = limit ? Math.min(1, used / limit) : 0;
      return <div key={key} className="rounded-lg bg-muted/50 px-3 py-2.5"><div className="flex justify-between text-sm"><span className="text-muted-foreground">{label}</span><span className={`font-medium ${limit !== undefined && used >= limit ? "text-destructive" : "text-foreground"}`}>{used}{limit !== undefined ? ` / ${limit}` : " · illimité"}</span></div>
        {limit !== undefined && <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-border"><div className={`h-full rounded-full ${ratio >= 1 ? "bg-destructive" : ratio >= 0.8 ? "bg-warning" : "bg-primary"}`} style={{ width: `${Math.max(4, ratio * 100)}%` }} /></div>}</div>;
    })}</div>}
  </CardContent></Card>;
}

export function PlanPicker({ plans, status, founder, checkoutEnabled, blocked, pendingPlanId, onChoose }: { plans: DbPlan[]; status: Status; founder: { isFounder: boolean; eligible: boolean } | undefined; checkoutEnabled: boolean; blocked: boolean; pendingPlanId: number | null; onChoose: (planId: number, interval: Interval) => void }) {
  const [interval, setInterval] = useState<Interval>("monthly");
  const founderOn = Boolean(founder?.eligible);
  const paid = plans.filter(plan => plan.priceCents > 0);
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold text-foreground">Choisir une offre</h2>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 text-sm">{([["monthly", "Mensuel"], ["annual", "Annuel · 2 mois offerts"]] as const).map(([value, label]) => <button key={value} type="button" onClick={() => setInterval(value)} className={`rounded-lg px-3 py-1.5 ${interval === value ? "bg-card font-semibold text-foreground shadow-sm" : "text-muted-foreground"}`}>{label}</button>)}</div>
    </div>
    {founderOn && <div className="flex items-start gap-3 rounded-xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"><Crown className="mt-0.5 h-4 w-4 shrink-0" /><p>{founder?.isFounder ? "Vous êtes client Fondateur : vos prix réduits restent acquis à chaque renouvellement." : `Offre Fondateur : les ${FOUNDER_SLOTS} premiers clients gardent ce prix réduit à vie, tant que l’abonnement est renouvelé. Places limitées.`}</p></div>}
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">{paid.map(plan => {
      const info = planDefinition(plan.code);
      const regular = interval === "annual" ? plan.annualPriceXof : plan.priceCents;
      const founderPrice = interval === "annual" ? plan.founderAnnualPriceXof : plan.founderPriceXof;
      const price = founderOn && founderPrice > 0 ? founderPrice : regular;
      const current = status?.code === plan.code && (status.state === "active" || status.state === "grace" || status.state === "manual");
      const unavailable = regular <= 0 && !(founderOn && founderPrice > 0);
      return <Card key={plan.id} className={`gap-0 py-0 ${plan.code === "pro" ? "border-primary/50 shadow-md" : ""}`}><CardContent className="flex h-full flex-col gap-4 p-5">
        <div><div className="flex items-center gap-2"><p className="font-semibold text-foreground">{plan.name}</p>{plan.code === "pro" && <Badge className="border-0 bg-primary text-primary-foreground"><Sparkles className="mr-1 h-3 w-3" />Conseillé</Badge>}</div><p className="mt-1 text-sm text-muted-foreground">{info?.tagline ?? plan.description}</p></div>
        <div>{price !== regular && regular > 0 && <p className="text-sm text-muted-foreground line-through">{xof(regular)}</p>}<p className="text-2xl font-bold text-foreground">{unavailable ? "—" : xof(price)}</p><p className="text-xs text-muted-foreground">{interval === "annual" ? "par an" : "par mois"}</p></div>
        {info && <ul className="flex-1 space-y-1.5 text-sm">{info.highlights.map(item => <li key={item} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><span>{item}</span></li>)}<li className="flex gap-2 text-muted-foreground"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><span>{info.support}</span></li></ul>}
        <Button className="w-full" variant={plan.code === "pro" ? "default" : "outline"} disabled={!checkoutEnabled || blocked || unavailable || pendingPlanId !== null} onClick={() => onChoose(plan.id, interval)}>
          {pendingPlanId === plan.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
          {!checkoutEnabled ? "Bientôt disponible" : blocked ? "Paiement en attente" : current ? "Renouveler" : "Choisir cette offre"}
        </Button>
      </CardContent></Card>;
    })}</div>
    <p className="text-xs text-muted-foreground">Paiement sécurisé par Mobile Money. Payer pendant l’essai ne fait perdre aucun jour : l’abonnement commence à la fin de l’essai. Après l’échéance, vous gardez 7 jours pour renouveler.</p>
  </section>;
}
