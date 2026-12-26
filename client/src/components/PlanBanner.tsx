import { useAuth } from "@/_core/hooks/useAuth";
import { daysUntil, usePlan } from "@/hooks/usePlan";
import { Clock } from "lucide-react";
import { Link, useLocation } from "wouter";

/** Fin d'essai (7 derniers jours) et délai de renouvellement : visible de l'administrateur seulement. */
export function PlanBanner() {
  const { user } = useAuth();
  const [location] = useLocation();
  const admin = user?.role === "admin";
  const { plan } = usePlan(admin);
  if (!admin || !plan || location === "/abonnement") return null;
  const trialLeft = plan.state === "trial" ? daysUntil(plan.trialEndsAt) : null;
  const graceLeft = plan.state === "grace" ? daysUntil(plan.graceEndsAt) : null;
  let text: string | null = null;
  if (trialLeft !== null && trialLeft <= 7) text = trialLeft === 0 ? `Votre essai ${plan.name} se termine aujourd’hui.` : `Plus que ${trialLeft} jour${trialLeft > 1 ? "s" : ""} d’essai ${plan.name}.`;
  if (graceLeft !== null) text = `Votre abonnement ${plan.name} est échu : renouvelez sous ${graceLeft} jour${graceLeft > 1 ? "s" : ""} pour ne pas repasser en Gratuit.`;
  if (!text) return null;
  return <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-primary/25 bg-primary/5 px-4 py-2.5 text-sm text-foreground">
    <Clock className="h-4 w-4 shrink-0 text-primary" /><span className="flex-1">{text} {plan.state === "trial" ? "Ensuite, votre compte passe en Gratuit : vos données restent." : ""}</span>
    <Link href="/abonnement" className="font-semibold text-primary hover:underline">Voir les offres</Link>
  </div>;
}
