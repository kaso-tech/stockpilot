import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/_core/hooks/useAuth";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { PAYMENT_LABELS, dayLabel } from "@/components/CustomerAccount";
import { currencyLabel, formatCurrency } from "@/lib/format";
import { printInstallmentSchedule } from "@/lib/installmentPrint";
import { createOperationId } from "@/lib/operationId";
import { whatsappLink } from "@/lib/quoteShare";
import { trpc } from "@/lib/trpc";
import { buildSchedule, INSTALLMENT_FREQUENCIES, INSTALLMENT_FREQUENCY_LABELS, nthDueDate, scheduleError, type DueItem, type InstallmentFrequency } from "@shared/installments";
import { can } from "@shared/permissions";
import { internationalPhone } from "@shared/phone";
import { CalendarClock, HandCoins, MessageCircle, Printer, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

type Method = keyof typeof PAYMENT_LABELS;
const toCents = (value: string) => { const parsed = Number(value.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".")); return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) : 0; };
const fromCents = (cents: number) => String(Math.round(cents) / 100);
const todayIso = () => { const now = new Date(); return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString().slice(0, 10); };
const STATUS_LABEL: Record<string, { label: string; className: string }> = {
  paid: { label: "Réglée", className: "bg-success/15 text-success" },
  partial: { label: "Entamée", className: "bg-primary/10 text-primary" },
  late: { label: "En retard", className: "bg-destructive/15 text-destructive" },
  due: { label: "Aujourd’hui", className: "bg-warning/15 text-warning" },
  upcoming: { label: "À venir", className: "bg-muted text-muted-foreground" },
};

/** Paiement en plusieurs fois d'une facture : création de l'échéancier, puis suivi. Rien n'est affiché si l'option est éteinte. */
export function InstallmentPlanCard({ saleId, invoiceNumber }: { saleId: number; invoiceNumber: string }) {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const { data } = trpc.installments.forSale.useQuery({ saleId });
  const { data: identity } = trpc.commerce.settings.get.useQuery();
  const [creating, setCreating] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const cancel = trpc.installments.cancel.useMutation({ onSuccess: async () => { await Promise.all([utils.installments.invalidate(), utils.commerce.invalidate(), utils.customerCredit.invalidate()]); toast.success("Échéancier annulé : la facture redevient un crédit ordinaire."); setCancelling(false); }, onError: error => toast.error(error.message) });
  if (!data || (!data.schedule && !data.eligible)) return null;
  const canCollect = can(user?.role, "sales.create", user?.permissions);
  const schedule = data.schedule;
  if (!schedule) return <Card className="border-border bg-card gap-0 py-0"><CardContent className="flex flex-wrap items-center justify-between gap-3 p-5">
    <div className="min-w-0"><h2 className="flex items-center gap-2 font-semibold text-foreground"><CalendarClock className="h-4 w-4 text-primary" />Paiement en plusieurs fois</h2><p className="mt-1 text-sm text-muted-foreground">Reste à payer : <span className="font-medium text-foreground">{formatCurrency(data.owedCents)}</span>. Le client garde le produit et règle à son rythme ou selon des échéances datées.</p></div>
    {data.canManage && <Button onClick={() => setCreating(true)}><CalendarClock className="h-4 w-4" />Échelonner le paiement</Button>}
    {creating && <CreatePlanDialog saleId={saleId} owedCents={data.owedCents} feeCents={data.feePreviewCents} feeMode={data.settings.feeMode} feeValue={data.settings.feeValue} customerName={data.customer?.name ?? ""} onClose={() => setCreating(false)} />}
  </CardContent></Card>;

  const remaining = Math.max(0, schedule.financedCents - schedule.paidCents);
  const share = schedule.financedCents ? Math.round((schedule.paidCents / schedule.financedCents) * 100) : 0;
  const done = schedule.status === "completed" || remaining === 0;
  const late = schedule.lateCents > 0;
  const phone = internationalPhone(data.customer?.phone ?? "", (identity as { companyCountry?: string } | undefined)?.companyCountry);
  const reminder = () => {
    const name = data.customer?.name ?? "";
    const company = (identity as { companyName?: string } | undefined)?.companyName ?? "";
    const next = schedule.next;
    const text = late
      ? `Bonjour ${name},\nVotre paiement en plusieurs fois (facture ${invoiceNumber}) a ${formatCurrency(schedule.lateCents)} d’échéances en retard.\nDéjà versé : ${formatCurrency(schedule.paidCents)} · reste : ${formatCurrency(remaining)}.\nMerci de régulariser dès que possible.\n${company}`
      : `Bonjour ${name},\nRappel : ${next ? `prochaine échéance le ${dayLabel(next.dueDate)} : ${formatCurrency(next.amountCents)}` : "paiement en plusieurs fois en cours"} (facture ${invoiceNumber}).\nDéjà versé : ${formatCurrency(schedule.paidCents)} · reste : ${formatCurrency(remaining)}.\nMerci !\n${company}`;
    window.open(whatsappLink(phone, text), "_blank", "noopener");
  };
  return <Card className="border-border bg-card gap-0 py-0"><CardContent className="space-y-4 p-5">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 className="flex items-center gap-2 font-semibold text-foreground"><CalendarClock className="h-4 w-4 text-primary" />Paiement en plusieurs fois</h2>
        <p className="mt-1 text-xs text-muted-foreground">{schedule.mode === "free" ? `Paiement libre${schedule.finalDueDate ? `, à solder avant le ${dayLabel(schedule.finalDueDate)}` : ""}` : `${schedule.rows.length} échéance${schedule.rows.length > 1 ? "s" : ""}${schedule.frequency ? ` · ${INSTALLMENT_FREQUENCY_LABELS[schedule.frequency as InstallmentFrequency]?.toLowerCase()}` : ""}`}{schedule.feeCents ? ` · dont ${formatCurrency(schedule.feeCents)} de frais` : ""}</p></div>
      <Badge className={done ? "bg-success/15 text-success" : late ? "bg-destructive/15 text-destructive" : "bg-primary/10 text-primary"}>{done ? "Soldé" : late ? `${formatCurrency(schedule.lateCents)} en retard` : "En cours"}</Badge>
    </div>
    <div>
      <div className="flex justify-between text-sm"><span className="text-muted-foreground">Versé <span className="font-semibold text-foreground">{formatCurrency(schedule.paidCents)}</span> sur {formatCurrency(schedule.financedCents)}</span><span className="font-semibold text-foreground">Reste {formatCurrency(remaining)}</span></div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Part versée" aria-valuenow={share} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${share}%` }} /></div>
      {!done && schedule.next && <p className="mt-2 text-sm text-muted-foreground">{schedule.mode === "free" ? "Date limite" : "Prochaine échéance"} : <span className="font-medium text-foreground">{dayLabel(schedule.next.dueDate)} · {formatCurrency(schedule.next.amountCents)}</span></p>}
    </div>
    {schedule.mode === "scheduled" && <div className="overflow-hidden rounded-xl border border-border"><table className="w-full text-sm"><thead className="bg-muted/50 text-xs text-muted-foreground"><tr><th className="px-3 py-2 text-left font-medium">N°</th><th className="px-3 py-2 text-left font-medium">Date</th><th className="px-3 py-2 text-right font-medium">Montant</th><th className="px-3 py-2 text-right font-medium">État</th></tr></thead>
      <tbody className="divide-y divide-border">{schedule.rows.map(row => <tr key={row.seq}><td className="px-3 py-2 text-muted-foreground">{row.seq}</td><td className="px-3 py-2">{dayLabel(row.dueDate)}</td><td className="px-3 py-2 text-right font-medium">{formatCurrency(row.amountCents)}{row.status === "partial" || (row.paidCents > 0 && row.paidCents < row.amountCents) ? <span className="block text-xs font-normal text-muted-foreground">versé {formatCurrency(row.paidCents)}</span> : null}</td><td className="px-3 py-2 text-right"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_LABEL[row.status]?.className}`}>{STATUS_LABEL[row.status]?.label}</span></td></tr>)}</tbody></table></div>}
    {schedule.note && <p className="rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{schedule.note}</p>}
    <div className="flex flex-wrap gap-2">
      {!done && canCollect && <Button onClick={() => setCollecting(true)}><HandCoins className="h-4 w-4" />Encaisser un versement</Button>}
      {!done && <Button variant="outline" onClick={reminder}><MessageCircle className="h-4 w-4" />Rappel WhatsApp</Button>}
      <Button variant="outline" onClick={() => { if (!printInstallmentSchedule({ identity: identity as never, invoiceNumber, customer: data.customer, financedCents: schedule.financedCents, feeCents: schedule.feeCents, paidCents: schedule.paidCents, mode: schedule.mode, finalDueDate: schedule.finalDueDate, rows: schedule.rows, note: schedule.note })) toast.error("Autorisez les fenêtres pour imprimer l’échéancier."); }}><Printer className="h-4 w-4" />Imprimer l’échéancier</Button>
      {!done && data.canManage && <Button variant="ghost" className="text-muted-foreground" onClick={() => setCancelling(true)}><X className="h-4 w-4" />Annuler l’échéancier</Button>}
    </div>
    {collecting && data.customer && <CollectInstallmentDialog saleId={saleId} customerId={data.customer.id} customerName={data.customer.name} suggestedCents={Math.min(remaining, late ? schedule.lateCents : schedule.next?.amountCents ?? remaining)} remainingCents={remaining} onClose={() => setCollecting(false)} />}
    <AlertDialog open={cancelling} onOpenChange={setCancelling}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Annuler l’échéancier ?</AlertDialogTitle><AlertDialogDescription>La facture reste due et redevient un crédit ordinaire. Les versements déjà reçus sont conservés{schedule.feeCents ? `, et les frais de ${formatCurrency(schedule.feeCents)} sont retirés de la facture` : ""}.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Garder</AlertDialogCancel><AlertDialogAction disabled={cancel.isPending} onClick={event => { event.preventDefault(); cancel.mutate({ saleId }); }}>Annuler l’échéancier</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </CardContent></Card>;
}

function CreatePlanDialog({ saleId, owedCents, feeCents, feeMode, feeValue, customerName, onClose }: { saleId: number; owedCents: number; feeCents: number; feeMode: string; feeValue: number; customerName: string; onClose: () => void }) {
  const utils = trpc.useUtils();
  const today = todayIso();
  const [mode, setMode] = useState<"scheduled" | "free">("scheduled");
  const [applyFee, setApplyFee] = useState(feeCents > 0);
  const [count, setCount] = useState("3");
  const [frequency, setFrequency] = useState<InstallmentFrequency>("monthly");
  const [firstDue, setFirstDue] = useState(nthDueDate(today, "monthly", 1));
  const [items, setItems] = useState<Array<{ dueDate: string; amount: string }>>([]);
  const [finalDue, setFinalDue] = useState("");
  const [note, setNote] = useState("");
  const financed = owedCents + (applyFee ? feeCents : 0);
  // Échéances proposées : régénérées quand le nombre, le rythme, la 1re date ou le montant changent ; ensuite modifiables une à une.
  useEffect(() => {
    const n = Math.max(1, Math.min(36, Number(count) || 1));
    setItems(buildSchedule({ amountCents: financed, count: n, frequency, firstDueDate: firstDue || today }).map(item => ({ dueDate: item.dueDate, amount: fromCents(item.amountCents) })));
  }, [count, frequency, firstDue, financed, today]);
  const parsed: DueItem[] = useMemo(() => items.map(item => ({ dueDate: item.dueDate, amountCents: toCents(item.amount) })), [items]);
  const total = parsed.reduce((sum, item) => sum + item.amountCents, 0);
  const error = mode === "scheduled" ? scheduleError(parsed, financed, today) : finalDue && finalDue < today ? "La date limite ne peut pas être dans le passé." : null;
  const create = trpc.installments.create.useMutation({ onSuccess: async () => { await Promise.all([utils.installments.invalidate(), utils.commerce.invalidate(), utils.customerCredit.invalidate()]); toast.success("Échéancier enregistré."); onClose(); }, onError: e => toast.error(e.message) });
  const feeText = feeMode === "percent" ? `${feeValue / 100} %` : formatCurrency(feeValue);
  return <Dialog open onOpenChange={open => !open && onClose()}>
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
      <DialogHeader><DialogTitle>Paiement en plusieurs fois</DialogTitle><DialogDescription>{customerName} garde le produit et règle {formatCurrency(owedCents)} en plusieurs versements.</DialogDescription></DialogHeader>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Type d’échéancier">
          {([["scheduled", "Échéances datées", "Montants et dates fixés à l’avance"], ["free", "Paiement libre", "Le client paie à son rythme"]] as const).map(([value, label, detail]) => <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => setMode(value)} className={`rounded-xl border-2 p-3 text-left transition ${mode === value ? "border-primary bg-primary/5" : "border-border hover:border-primary/40"}`}><span className="block text-sm font-medium text-foreground">{label}</span><span className="block text-xs text-muted-foreground">{detail}</span></button>)}
        </div>
        {feeCents > 0 && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={applyFee} onChange={event => setApplyFee(event.target.checked)} /><span>Ajouter les frais de paiement échelonné ({feeText}) : <span className="font-medium">{formatCurrency(feeCents)}</span><span className="block text-xs text-muted-foreground">Ajoutés à la facture. Total à échelonner : {formatCurrency(owedCents + feeCents)}.</span></span></label>}
        {mode === "scheduled" ? <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><Label htmlFor="inst-count" className="text-xs text-muted-foreground">Nombre d’échéances</Label><Input id="inst-count" inputMode="numeric" value={count} onChange={event => setCount(event.target.value.replace(/\D/g, "").slice(0, 2))} /></div>
            <div><Label htmlFor="inst-frequency" className="text-xs text-muted-foreground">Rythme</Label><select id="inst-frequency" value={frequency} onChange={event => { const next = event.target.value as InstallmentFrequency; setFrequency(next); setFirstDue(nthDueDate(today, next, 1)); }} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm">{INSTALLMENT_FREQUENCIES.map(value => <option key={value} value={value}>{INSTALLMENT_FREQUENCY_LABELS[value]}</option>)}</select></div>
            <div><Label htmlFor="inst-first" className="text-xs text-muted-foreground">1re échéance</Label><Input id="inst-first" type="date" min={today} value={firstDue} onChange={event => setFirstDue(event.target.value)} /></div>
          </div>
          <div className="max-h-64 divide-y divide-border overflow-y-auto rounded-xl border border-border">{items.map((item, index) => <div key={index} className="flex items-center gap-2 px-3 py-2"><span className="w-6 text-xs text-muted-foreground">{index + 1}</span><Input aria-label={`Date de l’échéance ${index + 1}`} type="date" min={today} value={item.dueDate} onChange={event => setItems(items.map((row, i) => i === index ? { ...row, dueDate: event.target.value } : row))} className="h-8 flex-1" /><Input aria-label={`Montant de l’échéance ${index + 1}`} inputMode="decimal" value={item.amount} onChange={event => setItems(items.map((row, i) => i === index ? { ...row, amount: event.target.value } : row))} className="h-8 w-32 text-right" /></div>)}</div>
          <p className={`text-xs ${total === financed ? "text-muted-foreground" : "font-medium text-destructive"}`}>Total des échéances : {formatCurrency(total)} sur {formatCurrency(financed)} ({currencyLabel()})</p>
        </> : <div><Label htmlFor="inst-final" className="text-xs text-muted-foreground">Date limite (facultative)</Label><Input id="inst-final" type="date" min={today} value={finalDue} onChange={event => setFinalDue(event.target.value)} className="w-48" /><p className="mt-1 text-xs text-muted-foreground">Sans date limite, la facture reste due sans être en retard.</p></div>}
        <div><Label htmlFor="inst-note" className="text-xs text-muted-foreground">Note (imprimée sur l’échéancier)</Label><Input id="inst-note" value={note} maxLength={300} onChange={event => setNote(event.target.value)} placeholder="Garant, conditions particulières…" /></div>
        {error && mode === "scheduled" && total === financed && <p className="text-xs font-medium text-destructive">{error}</p>}
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button disabled={Boolean(error) || create.isPending} onClick={() => create.mutate({ saleId, mode, frequency: mode === "scheduled" ? frequency : null, items: mode === "scheduled" ? parsed : undefined, finalDueDate: mode === "free" ? finalDue || null : null, applyFee: applyFee && feeCents > 0, note: note || null })}>Enregistrer l’échéancier</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function CollectInstallmentDialog({ saleId, customerId, customerName, suggestedCents, remainingCents, onClose }: { saleId: number; customerId: number; customerName: string; suggestedCents: number; remainingCents: number; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { activeWarehouseId } = useActiveWarehouse();
  const [amount, setAmount] = useState(fromCents(suggestedCents));
  const [method, setMethod] = useState<Method>("cash");
  const operationId = useRef(createOperationId("inst"));
  const cents = toCents(amount);
  const collect = trpc.customerCredit.collect.useMutation({ onSuccess: async () => { await Promise.all([utils.installments.invalidate(), utils.customerCredit.invalidate(), utils.commerce.invalidate(), utils.accounting.invalidate()]); toast.success(`Versement de ${formatCurrency(cents)} enregistré.`); onClose(); }, onError: e => toast.error(e.message) });
  return <Dialog open onOpenChange={open => !open && onClose()}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle><HandCoins className="mr-2 inline h-5 w-5 text-primary" />Versement de {customerName}</DialogTitle><DialogDescription>Reste à payer : {formatCurrency(remainingCents)}. Le versement remplit les échéances dans l’ordre.</DialogDescription></DialogHeader>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="inst-amount" className="text-xs text-muted-foreground">Montant reçu ({currencyLabel()})</Label><Input id="inst-amount" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></div>
        <div><Label htmlFor="inst-method" className="text-xs text-muted-foreground">Moyen de paiement</Label><select id="inst-method" value={method} onChange={event => setMethod(event.target.value as Method)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm">{(Object.keys(PAYMENT_LABELS) as Method[]).map(value => <option key={value} value={value}>{PAYMENT_LABELS[value]}</option>)}</select></div>
      </div>
      {cents > remainingCents && <p className="text-xs font-medium text-destructive">Le versement dépasse le reste à payer.</p>}
      <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button disabled={!cents || cents > remainingCents || collect.isPending} onClick={() => collect.mutate({ operationId: operationId.current, customerId, amountCents: cents, method, saleIds: [saleId], warehouseId: activeWarehouseId ?? undefined, note: "Paiement en plusieurs fois" })}>Enregistrer le versement</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
