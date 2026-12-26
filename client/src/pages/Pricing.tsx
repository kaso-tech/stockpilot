import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FOUNDER_SLOTS, PLAN_CATALOG, TRIAL_DAYS } from "@shared/plans";
import { Check, ChevronLeft, Crown, Sparkles } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";

const xof = (amount: number) => `${amount.toLocaleString("fr-FR").replace(/\u202f|\u00a0/g, " ")} F`;

/** Page publique des tarifs, construite à partir de la grille partagée (mêmes prix que l'abonnement dans l'application). */
export default function Pricing() {
  const [annual, setAnnual] = useState(false);
  return (
    <main className="min-h-screen bg-background px-5 py-8 text-foreground sm:px-8 lg:px-12">
      <div className="mx-auto max-w-7xl">
        <header className="flex items-center justify-between gap-4">
          <Link href="/" className="inline-flex items-center gap-2 text-sm font-medium text-primary transition hover:text-primary/80"><ChevronLeft className="h-4 w-4" />Retour</Link>
        </header>
        <section className="mx-auto max-w-3xl py-12 text-center sm:py-16">
          <h1 className="text-3xl font-bold tracking-tight text-foreground">Un prix qui grandit avec votre commerce</h1>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-7 text-muted-foreground">Commencez gratuitement. {TRIAL_DAYS} jours d’essai de l’offre Pro à l’inscription, puis l’offre Gratuit si vous ne choisissez rien : vos données restent toujours à vous.</p>
          <div className="mx-auto mt-6 grid w-fit grid-cols-2 gap-1 rounded-xl bg-muted p-1 text-sm">{([[false, "Mensuel"], [true, "Annuel · 2 mois offerts"]] as const).map(([value, label]) => <button key={label} type="button" onClick={() => setAnnual(value)} className={`rounded-lg px-4 py-2 ${annual === value ? "bg-card font-semibold text-foreground shadow-sm" : "text-muted-foreground"}`}>{label}</button>)}</div>
        </section>
        <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          {PLAN_CATALOG.map(plan => {
            const price = annual ? plan.annualXof : plan.monthlyXof;
            const founder = annual ? plan.founderAnnualXof : plan.founderMonthlyXof;
            const featured = plan.code === "pro";
            return <article key={plan.code} className={`relative flex flex-col rounded-xl border p-5 ${featured ? "border-primary/60 bg-primary/[0.06] shadow-lg" : "border-border bg-card"}`}>
              {featured && <Badge className="absolute -top-3 left-5 border-0 bg-primary text-primary-foreground"><Sparkles className="mr-1 h-3 w-3" />Le plus choisi</Badge>}
              <h2 className="text-lg font-semibold text-foreground">{plan.name}</h2>
              <p className="mt-1 min-h-10 text-sm text-muted-foreground">{plan.tagline}</p>
              <div className="mt-4 border-y border-border py-4">
                <p className="text-2xl font-bold text-foreground">{price ? xof(price) : "0 F"}<span className="text-sm font-normal text-muted-foreground">{price ? (annual ? " / an" : " / mois") : ""}</span></p>
                {founder > 0 && <p className="mt-1 flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300"><Crown className="h-3 w-3" />Fondateur : {xof(founder)}{annual ? " / an" : " / mois"}</p>}
                {!price && <p className="mt-1 text-xs text-muted-foreground">Sans limite de durée</p>}
              </div>
              <ul className="mt-4 flex-1 space-y-2">{[...plan.highlights, plan.support].map(feature => <li key={feature} className="flex gap-2 text-sm text-muted-foreground"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><span>{feature}</span></li>)}</ul>
              <Link href="/" className="mt-6 block"><Button className="w-full" variant={featured ? "default" : "outline"}>{price ? "Essayer gratuitement" : "Commencer gratuitement"}</Button></Link>
            </article>;
          })}
        </section>
        <div className="mx-auto mt-8 flex max-w-3xl items-start gap-3 rounded-xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"><Crown className="mt-0.5 h-4 w-4 shrink-0" /><p><strong>Offre Fondateur :</strong> les {FOUNDER_SLOTS} premiers clients payants gardent leur prix réduit à vie, tant que l’abonnement est renouvelé.</p></div>
        <p className="mx-auto mt-6 max-w-3xl text-center text-xs leading-5 text-muted-foreground">Prix en FCFA. Paiement par Mobile Money. Sur l’offre Gratuit, une mention discrète figure sur les tickets et factures. Mise en place, formation et matériel (imprimante, lecteur de codes-barres) sur demande : <Link href="/contactez-nous" className="text-primary hover:underline">contactez-nous</Link>.</p>
      </div>
    </main>
  );
}
