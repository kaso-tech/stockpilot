import { AuthorizationList } from "@/components/AuthorizationList";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { can } from "@shared/permissions";
import { AlertTriangle, ShieldCheck } from "lucide-react";

/** Produits réglementés : autorisations d'achat de l'entreprise et documents présentés par les clients. */
export default function Authorizations() {
  const { user } = useAuth();
  const { data: summary } = trpc.authorizations.summary.useQuery();
  const canBuy = can(user?.role, "purchasing.manage", user?.permissions);
  return <div className="mx-auto max-w-4xl space-y-6">
    <header className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary"><ShieldCheck className="h-5 w-5" /></span><div><h1 className="text-[22px] font-bold tracking-tight text-foreground">Autorisations</h1><p className="text-sm text-muted-foreground">Produits réglementés : achat avec l’autorisation de l’entreprise, vente sur présentation du document du client.</p></div></header>
    {summary && (summary.missingCompanyTypes.length > 0 || summary.expired.length > 0 || summary.expiringSoon.length > 0) && <div className="space-y-2">
      {summary.missingCompanyTypes.length > 0 && <p className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive-soft px-4 py-3 text-sm text-destructive"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Achat bloqué faute d’autorisation valide de l’entreprise : {summary.missingCompanyTypes.join(", ")}.</p>}
      {summary.expiringSoon.length > 0 && <p className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />À renouveler dans les {summary.alertDays} jours : {summary.expiringSoon.map(row => row.type).join(", ")}.</p>}
    </div>}
    <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-3 p-5">
      <div><h2 className="text-base font-semibold text-foreground">Autorisations de l’entreprise</h2><p className="text-sm text-muted-foreground">Nécessaires pour commander et réceptionner les produits réglementés.{summary?.requiredTypes.length ? ` Types exigés par votre catalogue : ${summary.requiredTypes.join(", ")}.` : ""}</p></div>
      <AuthorizationList holder="company" canManage={canBuy} emptyText="Aucune autorisation enregistrée pour l’entreprise." />
    </CardContent></Card>
    <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-3 p-5">
      <div><h2 className="text-base font-semibold text-foreground">Documents des clients</h2><p className="text-sm text-muted-foreground">Enregistrés à la vente ou depuis la fiche du client. Pour en ajouter ou en modifier un, ouvrez la fiche du client.</p></div>
      <AuthorizationList holder="customer" canManage={false} emptyText="Aucun document client enregistré." />
    </CardContent></Card>
  </div>;
}
