import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatCurrency, formatDate } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";

/** Règle d’approbation côté écran (le serveur l’applique de toute façon). */
export function useApprovalRule() {
  const { user } = useAuth();
  const { data } = trpc.finance.settings.useQuery(undefined, { enabled: Boolean(user) && user?.role !== "admin", staleTime: 60_000, retry: false });
  const active = Boolean(data?.advancedMode && data?.approvalEnabled && user?.role !== "admin");
  const thresholdCents = data?.approvalThresholdCents ?? 0;
  return { active, thresholdCents, needs: (amountCents: number) => active && amountCents >= Math.max(1, thresholdCents) };
}

/** Demande d’approbation : utilisée par les écrans de paiement quand le montant dépasse le seuil. */
export function useRequestApproval(onDone?: () => void) {
  const utils = trpc.useUtils();
  return trpc.finance.approvals.request.useMutation({ onSuccess: () => { void utils.finance.approvals.list.invalidate(); toast.success("Demande d’approbation envoyée à l’administrateur."); onDone?.(); }, onError: error => toast.error(error.message) });
}

const kindLabels: Record<string, string> = { due: "Charge", bill: "Fournisseur", payroll: "Paie" };
const methodLabels: Record<string, string> = { cash: "Espèces", mobile_money: "Mobile money", bank_transfer: "Virement", card: "Carte" };

/** Paiements à approuver : l’administrateur approuve (le paiement est enregistré) ou refuse ; le demandeur peut retirer sa demande. */
export function PaymentApprovalsCard() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const { data: rows = [] } = trpc.finance.approvals.list.useQuery(undefined, { refetchInterval: 60_000, retry: false });
  const refresh = () => { void utils.finance.approvals.list.invalidate(); void utils.paymentDues.invalidate(); void utils.supplierBills.invalidate(); void utils.payroll.invalidate(); };
  const approve = trpc.finance.approvals.approve.useMutation({ onSuccess: () => { refresh(); toast.success("Paiement approuvé et enregistré."); }, onError: error => toast.error(error.message) });
  const reject = trpc.finance.approvals.reject.useMutation({ onSuccess: refresh, onError: error => toast.error(error.message) });
  const isAdmin = user?.role === "admin";
  const pending = rows.filter(row => row.status === "pending");
  const recent = rows.filter(row => row.status !== "pending").slice(0, 5);
  if (!pending.length && !recent.length) return null;
  const askReason = (id: number, verb: string) => { const reason = window.prompt(`${verb} : indiquez le motif`, ""); if (reason === null) return; if (reason.trim().length < 2) return toast.error("Indiquez le motif."); reject.mutate({ id, reason: reason.trim() }); };
  return <Card className="border-primary/30 gap-0 py-0"><CardContent className="p-0">
    <div className="flex items-center justify-between border-b border-border px-5 py-3"><p className="flex items-center gap-2 text-sm font-semibold text-foreground"><ShieldCheck className="h-4 w-4 text-primary" />Paiements à approuver</p><Badge className={`border-0 ${pending.length ? "bg-warning-soft text-warning" : "bg-muted text-muted-foreground"}`}>{pending.length}</Badge></div>
    {pending.length > 0 ? <div className="divide-y divide-border">{pending.map(row => <div key={row.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="truncate text-sm font-medium text-foreground">{row.label}</p><p className="text-xs text-faint">{kindLabels[row.kind]} · demandé par {row.requestedBy} le {formatDate(row.createdAt)}{row.method ? ` · ${methodLabels[row.method] ?? row.method}` : ""}{row.note ? ` · ${row.note}` : ""}</p></div><div className="flex items-center gap-2"><span className="text-sm font-bold">{formatCurrency(row.amountCents)}</span>{isAdmin ? <><Button size="sm" disabled={approve.isPending} onClick={() => { if (window.confirm(`Approuver et payer ${formatCurrency(row.amountCents)} — ${row.label} ?`)) approve.mutate({ id: row.id }); }} className="bg-primary text-primary-foreground hover:bg-primary/90">Approuver</Button><Button size="sm" variant="ghost" disabled={reject.isPending} onClick={() => askReason(row.id, "Refuser")} className="text-destructive">Refuser</Button></> : row.requestedByUserId === user?.id ? <Button size="sm" variant="ghost" onClick={() => askReason(row.id, "Retirer la demande")}>Retirer</Button> : <span className="text-xs text-faint">En attente</span>}</div></div>)}</div> : <p className="px-5 py-3 text-sm text-faint">Aucune demande en attente.</p>}
    {recent.length > 0 && <div className="border-t border-border bg-muted/20 px-5 py-2 text-xs text-muted-foreground">{recent.map(row => <p key={row.id} className="truncate py-0.5">{row.status === "approved" ? "✓ Approuvé" : row.status === "rejected" ? "✕ Refusé" : "Retiré"} · {row.label} · {formatCurrency(row.amountCents)}{row.decidedBy ? ` · ${row.decidedBy}` : ""}{row.decisionNote ? ` — ${row.decisionNote}` : ""}</p>)}</div>}
  </CardContent></Card>;
}
