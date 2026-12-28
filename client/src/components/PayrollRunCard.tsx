import { useApprovalRule, useRequestApproval } from "@/components/PaymentApprovals";
import { DraftNumberInput } from "@/components/DraftNumberInput";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ofMonth } from "@/lib/earnings";
import { formatCurrency } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { CheckCircle2, Lock, RefreshCw, Unlock, Wallet } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

const monthLabel = (period: string) => new Date(`${period}-15T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
const operationId = () => `payroll-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`}`.slice(0, 60);

/** Paie du mois : préparée depuis les fiches, ajustée (prime, retenue), validée puis payée en une fois ou par personne. */
export function PayrollRunCard() {
  const utils = trpc.useUtils();
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const { data, isLoading } = trpc.payroll.runs.get.useQuery({ periodLabel: period });
  const refresh = () => { void utils.payroll.invalidate(); void utils.paymentDues.invalidate(); void utils.commerce.agents.detail.invalidate(); void utils.myEarnings.invalidate(); };
  const onError = (error: { message: string }) => toast.error(error.message);
  const prepare = trpc.payroll.runs.prepare.useMutation({ onSuccess: () => { refresh(); toast.success("Paie préparée depuis les fiches."); }, onError });
  const recalculate = trpc.payroll.runs.recalculate.useMutation({ onSuccess: () => { refresh(); toast.success("Paie recalculée (primes et retenues conservées)."); }, onError });
  const updateLine = trpc.payroll.runs.updateLine.useMutation({ onSuccess: refresh, onError });
  const setStatus = trpc.payroll.runs.setStatus.useMutation({ onSuccess: (_, variables) => { refresh(); toast.success(variables.status === "validated" ? "Paie validée : vous pouvez la payer." : "Paie rouverte."); }, onError });
  const pay = trpc.payroll.runs.pay.useMutation({ onSuccess: result => { refresh(); toast.success(result.count ? `${result.count} paiement(s) · ${formatCurrency(result.totalCents)}.` : "Rien à payer."); }, onError });
  const importSchedules = trpc.payroll.runs.importSchedules.useMutation({ onSuccess: result => { refresh(); toast.success(`${result.salaries} salaire(s) et ${result.allowances} indemnité(s) repris sur les fiches.`); }, onError });
  const run = data?.run ?? null; const lines = data?.lines ?? []; const draft = run?.status === "draft";
  const totals = lines.reduce((sum, line) => ({ net: sum.net + line.netCents, paid: sum.paid + Math.min(line.paidCents, line.netCents), remaining: sum.remaining + line.remainingCents }), { net: 0, paid: 0, remaining: 0 });
  const approval = useApprovalRule(); const requestApproval = useRequestApproval();
  // Lignes au-dessus du seuil d’approbation : demande envoyée à l’administrateur ; les autres sont payées tout de suite.
  const payLines = async (targets: typeof lines) => {
    const open = targets.filter(line => line.remainingCents > 0);
    const toApprove = open.filter(line => approval.needs(line.remainingCents));
    const direct = open.filter(line => !approval.needs(line.remainingCents));
    for (const line of toApprove) { try { await requestApproval.mutateAsync({ kind: "payroll", targetId: line.id, amountCents: line.remainingCents, paidAt: new Date(), note: null }); } catch { /* message affiché */ } }
    if (direct.length) pay.mutate({ runId: run!.id, lineIds: direct.map(line => line.id), operationId: operationId(), paidAt: new Date() });
  };
  const payAll = () => { if (window.confirm(`Payer le reste de la paie ${ofMonth(period)} : ${formatCurrency(totals.remaining)} ?${approval.active ? `\nLes salaires à partir de ${formatCurrency(approval.thresholdCents)} seront envoyés pour approbation.` : ""}`)) void payLines(lines); };
  return <Card className="border-border bg-card gap-0 py-0"><CardContent className="p-0">
    <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="flex items-center gap-2 font-semibold text-foreground"><Wallet className="h-4 w-4 text-primary" />Paie du mois</p><p className="mt-0.5 text-xs text-muted-foreground">Salaire fixe, commissions et indemnités depuis les fiches ; ajoutez une prime ou une retenue, validez puis payez.</p></div><div className="flex items-center gap-2">{run && <Badge className={`border-0 ${draft ? "bg-warning-soft text-warning" : totals.remaining ? "bg-primary/10 text-primary" : "bg-success-soft text-success"}`}>{draft ? "En préparation" : totals.remaining ? "Validée" : "Payée"}</Badge>}<Input type="month" aria-label="Mois de paie" value={period} onChange={event => event.target.value && setPeriod(event.target.value)} className="h-9 w-40" /></div></div>
    {(data?.legacyCount ?? 0) > 0 && <div className="flex flex-col gap-2 border-b border-warning/30 bg-warning-soft/50 px-5 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"><p className="text-foreground">{data!.legacyCount} salaire(s) ou indemnité(s) sont encore programmés dans « À payer ». Reprenez-les sur les fiches pour les gérer ici.</p><Button size="sm" variant="outline" disabled={importSchedules.isPending} onClick={() => { if (window.confirm("Reprendre les salaires et indemnités programmés ? Les salaires passent dans la paie du mois (échéanciers arrêtés) ; les indemnités passent sur les fiches et restent payables chaque jour.")) importSchedules.mutate(); }}>Reprendre dans la paie</Button></div>}
    {isLoading ? <p className="px-5 py-8 text-center text-sm text-faint">Chargement…</p> : !run ? <div className="flex flex-col items-center gap-2 px-5 py-8 text-center"><p className="text-sm text-muted-foreground">Paie de <span className="font-medium capitalize text-foreground">{monthLabel(period)}</span> non préparée{data?.preview?.count ? ` · ${data.preview.count} membre(s) · estimation ${formatCurrency(data.preview.totalCents)}` : ""}.</p><Button disabled={prepare.isPending} onClick={() => prepare.mutate({ periodLabel: period })} className="bg-primary text-primary-foreground hover:bg-primary/90">Préparer la paie {ofMonth(period)}</Button>{!data?.preview?.count && <p className="text-xs text-faint">Aucun salaire, commission ni indemnité mensuelle sur les fiches pour ce mois.</p>}</div> : <>
      <div className="divide-y divide-border">{lines.map(line => <div key={line.id} className="grid gap-2 px-5 py-3 text-sm lg:grid-cols-[1.3fr_repeat(5,minmax(0,0.8fr))_auto] lg:items-center">
        <div className="min-w-0"><p className="truncate font-medium text-foreground">{line.name}</p>{line.note && <p className="truncate text-xs text-faint">{line.note}</p>}{line.absenceDeductionCents > 0 && <p className="text-xs font-medium text-warning">Absences (pointage) : {line.absenceDays} j · −{formatCurrency(line.absenceDeductionCents)}</p>}</div>
        <Amount label="Fixe" cents={line.fixedCents} /><Amount label="Commissions" cents={line.commissionCents} /><Amount label="Indemnités" cents={line.allowanceCents} />
        {draft ? <><label className="grid gap-0.5"><span className="text-[11px] text-faint">Prime</span><DraftNumberInput label={`Prime de ${line.name}`} min={0} commitOnBlur value={line.bonusCents / 100} onCommit={next => updateLine.mutate({ lineId: line.id, bonusCents: Math.round(next * 100), deductionCents: line.deductionCents, note: line.note })} className="h-8 text-right" /></label><label className="grid gap-0.5"><span className="text-[11px] text-faint">Retenue</span><DraftNumberInput label={`Retenue de ${line.name}`} min={0} commitOnBlur value={line.deductionCents / 100} onCommit={next => updateLine.mutate({ lineId: line.id, bonusCents: line.bonusCents, deductionCents: Math.round(next * 100), note: line.note })} className="h-8 text-right" /></label></> : <><Amount label="Prime − retenue" cents={line.bonusCents - line.deductionCents} /><Amount label="Déjà payé" cents={line.paidCents} /></>}
        <div className="flex items-center justify-between gap-2 lg:justify-end"><div className="text-right"><p className="text-[11px] text-faint">{draft ? "Net" : "Reste"}</p><p className="font-bold text-foreground">{formatCurrency(draft ? line.netCents : line.remainingCents)}</p>{draft && line.paidCents > 0 && <p className="text-[11px] font-medium text-success">déjà payé {formatCurrency(Math.min(line.paidCents, line.netCents))}</p>}{line.paidCents > line.netCents && <p className="text-[11px] font-medium text-destructive">trop-perçu {formatCurrency(line.paidCents - line.netCents)}</p>}</div>{!draft && (line.remainingCents > 0 ? <Button size="sm" disabled={pay.isPending || requestApproval.isPending} onClick={() => void payLines([line])}>{approval.needs(line.remainingCents) ? "Demander l’approbation" : "Payer"}</Button> : <CheckCircle2 className="h-5 w-5 text-success" aria-label="Payé" />)}</div>
      </div>)}</div>
      <div className="flex flex-col gap-3 border-t border-border bg-muted/30 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"><p className="text-sm text-muted-foreground">Total net <span className="font-bold text-foreground">{formatCurrency(totals.net)}</span>{(!draft || totals.paid > 0) && <> · déjà payé {formatCurrency(totals.paid)} · <span className="font-semibold text-foreground">reste {formatCurrency(totals.remaining)}</span></>}</p>
        <div className="flex flex-wrap gap-2">{draft ? <><Button variant="outline" disabled={recalculate.isPending} onClick={() => recalculate.mutate({ runId: run.id })}><RefreshCw className="h-4 w-4" />Recalculer</Button><Button disabled={setStatus.isPending || !lines.length} onClick={() => { if (window.confirm(validationRecap(lines, ofMonth(period)))) setStatus.mutate({ runId: run.id, status: "validated" }); }} className="bg-primary text-primary-foreground hover:bg-primary/90"><Lock className="h-4 w-4" />Valider la paie</Button></> : <><Button variant="ghost" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ runId: run.id, status: "draft" })}><Unlock className="h-4 w-4" />Rouvrir</Button>{totals.remaining > 0 && <Button disabled={pay.isPending} onClick={payAll} className="bg-primary text-primary-foreground hover:bg-primary/90"><CheckCircle2 className="h-4 w-4" />Tout payer · {formatCurrency(totals.remaining)}</Button>}</>}</div></div>
    </>}
  </CardContent></Card>;
}

function Amount({ label, cents }: { label: string; cents: number }) { return <div className="flex items-center justify-between lg:block lg:text-right"><span className="text-[11px] text-faint">{label}</span><p className="text-sm text-foreground">{formatCurrency(cents)}</p></div>; }

/** Récapitulatif avant validation : ce qui est déjà versé ce mois est déduit, seul le reste sera payé. */
export function validationRecap(lines: Array<{ name: string; netCents: number; paidCents: number; remainingCents: number }>, month: string) {
  const alreadyPaid = lines.filter(line => line.paidCents > 0);
  const paidTotal = alreadyPaid.reduce((sum, line) => sum + Math.min(line.paidCents, line.netCents), 0);
  const remaining = lines.reduce((sum, line) => sum + line.remainingCents, 0);
  const over = lines.filter(line => line.paidCents > line.netCents);
  const parts = [`Valider la paie ${month} ?`];
  if (alreadyPaid.length) parts.push(`${alreadyPaid.length} membre(s) ont déjà reçu ${formatCurrency(paidTotal)} pour ce mois : ce montant est déduit.`);
  parts.push(`Il restera ${formatCurrency(remaining)} à payer.`);
  if (over.length) parts.push(`Attention : ${over.map(line => line.name).join(", ")} ont reçu plus que leur net (trop-perçu).`);
  return parts.join("\n");
}
