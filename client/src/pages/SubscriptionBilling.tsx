import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { trpc } from "@/lib/trpc";
import { CheckCircle2, CircleAlert, CreditCard, Download, ExternalLink, Loader2, ReceiptText, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CurrentPlan, PlanPicker } from "@/components/PlanPicker";

function formatXof(amountCents: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "XOF", maximumFractionDigits: 0 }).format(amountCents);
}

export default function SubscriptionBilling() {
  const billing = trpc.subscriptionBilling.current.useQuery();
  const status = trpc.subscriptionBilling.status.useQuery();
  const [requestKey, setRequestKey] = useState<string | null>(null);
  const checkout = trpc.subscriptionBilling.createCheckout.useMutation({
    onSuccess: payment => {
      setRequestKey(null);
      if (!payment.checkoutUrl) {
        toast.message("La demande est déjà en cours de préparation. Actualisez l’état avant de recommencer.");
        return;
      }
      window.location.assign(payment.checkoutUrl);
    },
    onError: error => {
      setRequestKey(null);
      toast.error(error.message);
    },
  });
  const exportTenant = trpc.subscriptionBilling.exportTenantData.useMutation({
    onSuccess: payload => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `stockpilot-export-${payload.companyId}-${payload.exportedAt.slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      toast.success("Export JSON prêt. Les identifiants et secrets ont été exclus.");
    },
    onError: error => toast.error(error.message),
  });
  const [deletionPreview, setDeletionPreview] = useState<{ totalRecords: number; counts: Record<string, number>; deletionEnabled: false; blockers: string[] } | null>(null);
  const previewDeletion = trpc.subscriptionBilling.previewTenantDeletion.useMutation({
    onSuccess: preview => {
      setDeletionPreview(preview);
      toast.message("Simulation terminée : aucune donnée n’a été supprimée.");
    },
    onError: error => toast.error(error.message),
  });

  const startCheckout = (planId: number, interval: "monthly" | "annual") => {
    const key = window.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setRequestKey(key);
    checkout.mutate({ planId, requestKey: key, interval });
  };

  if (billing.isLoading) {
    return <div className="mx-auto max-w-5xl space-y-5"><div className="h-9 w-64 animate-pulse rounded-lg bg-muted" /><div className="h-60 animate-pulse rounded-xl bg-muted" /></div>;
  }

  if (billing.error) {
    return <Alert className="mx-auto max-w-2xl border-destructive/30 bg-destructive/10 text-foreground"><CircleAlert className="h-4 w-4 text-destructive" /><AlertTitle>Abonnement indisponible</AlertTitle><AlertDescription>Cette section est réservée au propriétaire de l’entreprise. Si vous êtes le propriétaire, reconnectez-vous puis réessayez.</AlertDescription></Alert>;
  }

  const activeIntent = billing.data?.intents.find(intent => intent.status === "pending");
  const checkoutEnabled = billing.data?.checkoutEnabled === true;
  return <div className="mx-auto max-w-5xl space-y-6">
    <section><h1 className="text-[22px] font-bold tracking-tight text-foreground">Abonnement</h1><p className="mt-1 text-sm text-muted-foreground">Votre offre, son utilisation, et le passage à l’offre supérieure quand votre activité grandit.</p></section>
    <CurrentPlan status={status.data ?? null} />
    {activeIntent && <Alert className="border-warning/25 bg-warning-soft text-foreground"><ReceiptText className="h-4 w-4 text-warning" /><AlertTitle>Paiement en attente</AlertTitle><AlertDescription>Un paiement de {formatXof(activeIntent.amountCents)} est en cours. Terminez-le chez YengaPay ; l’offre s’active dès la confirmation.</AlertDescription></Alert>}
    <PlanPicker plans={billing.data?.plans ?? []} status={status.data ?? null} founder={billing.data?.founder} checkoutEnabled={checkoutEnabled} blocked={Boolean(activeIntent)} pendingPlanId={checkout.isPending ? (checkout.variables?.planId ?? null) : null} onChoose={startCheckout} />
    <section className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground"><div className="flex gap-3"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /><p>L’offre n’est activée qu’après la confirmation signée du paiement par YengaPay, jamais sur la seule redirection de retour.</p></div></section>

    <section className="grid gap-5 md:grid-cols-2" aria-label="Données de l’entreprise">
      <Card className="border-border bg-card text-card-foreground">
        <CardHeader><CardTitle className="text-base">Exporter mes données</CardTitle><CardDescription>Prépare un export JSON limité à votre entreprise. Les empreintes, identifiants de connexion et jetons sont retirés.</CardDescription></CardHeader>
        <CardContent><Button className="min-h-11 w-full" variant="outline" disabled={exportTenant.isPending} onClick={() => exportTenant.mutate()}>{exportTenant.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}Télécharger l’export JSON</Button></CardContent>
      </Card>
      <Card className="border-warning/25 bg-card text-card-foreground">
        <CardHeader><CardTitle className="text-base">Simulation de suppression</CardTitle><CardDescription>L’effacement réel reste désactivé tant que la conservation légale et la possibilité de restauration ne sont pas confirmées.</CardDescription></CardHeader>
        <CardContent className="space-y-3"><Button className="min-h-11 w-full border-warning text-warning hover:bg-warning-soft " variant="outline" disabled={previewDeletion.isPending} onClick={() => previewDeletion.mutate()}>{previewDeletion.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}Prévisualiser — sans suppression</Button>{deletionPreview && <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm" role="status"><p className="font-medium text-foreground">Simulation uniquement · {deletionPreview.totalRecords} enregistrements comptabilisés</p><p className="mt-1 text-muted-foreground">La suppression réelle n’est pas disponible. À vérifier :</p><ul className="mt-1 list-inside list-disc text-muted-foreground">{deletionPreview.blockers.map(item => <li key={item}>{item}</li>)}</ul></div>}</CardContent>
      </Card>
    </section>
  </div>;
}
