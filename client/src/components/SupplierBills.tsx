import { useApprovalRule, useRequestApproval } from "@/components/PaymentApprovals";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatCurrency, formatDate, currencyLabel } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { FileText, Pencil, Plus, Receipt, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

export type BillMethod = "cash" | "mobile_money" | "bank_transfer" | "card";
export const billMethodLabels: Record<BillMethod, string> = { cash: "Espèces", mobile_money: "Mobile money", bank_transfer: "Virement", card: "Carte" };
export type BillRow = { id: number; label: string; supplierName?: string | null; reference: string | null; amountCents: number; paidCents: number; remainingCents?: number; dueAt: Date | string; issuedAt?: Date | string; status: "open" | "paid" | "cancelled"; purchaseOrderId: number | null; note?: string | null; overdue?: boolean };
const todayInput = () => new Date().toISOString().slice(0, 10);
const dateInput = (value: Date | string) => new Date(value).toISOString().slice(0, 10);
const toCents = (value: string) => Math.round(Number(value.replace(/\s/g, "").replace(",", ".")) * 100);
export const newOperationId = (prefix: string) => `${prefix}-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`}`.slice(0, 60);

export function billStatusBadge(bill: Pick<BillRow, "status" | "paidCents" | "dueAt" | "overdue">) {
  if (bill.status === "cancelled") return <Badge className="border-0 bg-muted text-muted-foreground">Annulée</Badge>;
  if (bill.status === "paid") return <Badge className="border-0 bg-success-soft text-success">Payée</Badge>;
  const overdue = bill.overdue ?? new Date(bill.dueAt).getTime() < new Date(todayInput()).getTime();
  if (overdue) return <Badge className="border-0 bg-destructive-soft text-destructive">En retard</Badge>;
  return <Badge className="border-0 bg-warning-soft text-warning">{bill.paidCents > 0 ? "Partiellement payée" : "À payer"}</Badge>;
}

function useInvalidateBills() {
  const utils = trpc.useUtils();
  return () => { void utils.supplierBills.invalidate(); void utils.purchaseOrders.invalidate(); };
}

/** Règlement d’une facture fournisseur : montant (reste par défaut), moyen, date, note. */
export function BillPayDialog({ bill, onClose }: { bill: BillRow | null; onClose: () => void }) {
  const invalidate = useInvalidateBills();
  const [amount, setAmount] = useState(""); const [method, setMethod] = useState<BillMethod>("cash"); const [date, setDate] = useState(todayInput()); const [note, setNote] = useState(""); const [operationId, setOperationId] = useState("");
  const remaining = bill ? bill.amountCents - bill.paidCents : 0;
  useEffect(() => { if (bill) { setAmount(String(remaining / 100)); setMethod("cash"); setDate(todayInput()); setNote(""); setOperationId(newOperationId("bill")); } }, [bill?.id]);
  const pay = trpc.supplierBills.pay.useMutation({ onSuccess: () => { invalidate(); toast.success("Règlement fournisseur enregistré."); onClose(); }, onError: error => toast.error(error.message) });
  const approval = useApprovalRule(); const requestApproval = useRequestApproval(onClose);
  const submit = () => { const cents = toCents(amount); if (!bill || !Number.isFinite(cents) || cents <= 0) return toast.error("Saisissez un montant valide."); if (cents > remaining) return toast.error(`Le reste à payer est de ${formatCurrency(remaining)}.`); if (approval.needs(cents)) return requestApproval.mutate({ kind: "bill", targetId: bill.id, amountCents: cents, method, paidAt: new Date(`${date}T12:00:00Z`), note: note.trim() || null }); pay.mutate({ billId: bill.id, amountCents: cents, method, paidAt: new Date(`${date}T12:00:00Z`), operationId, note: note.trim() || null }); };
  return <Dialog open={Boolean(bill)} onOpenChange={value => !value && onClose()}><DialogContent className="border-border bg-popover text-foreground"><DialogHeader><DialogTitle>Payer le fournisseur</DialogTitle></DialogHeader>
    <p className="text-sm text-muted-foreground">{bill?.supplierName ? `${bill.supplierName} · ` : ""}{bill?.label}{bill?.reference ? ` · facture ${bill.reference}` : ""} — reste {formatCurrency(remaining)}</p>
    <div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1.5 text-sm"><span className="font-medium">Montant ({currencyLabel()})</span><Input inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></label><label className="grid gap-1.5 text-sm"><span className="font-medium">Date</span><Input type="date" value={date} onChange={event => setDate(event.target.value)} /></label></div>
    <div className="grid gap-1.5 text-sm"><span className="font-medium">Moyen de paiement</span><div className="flex flex-wrap gap-1.5">{(Object.keys(billMethodLabels) as BillMethod[]).map(value => <button key={value} type="button" aria-pressed={method === value} onClick={() => setMethod(value)} className={`h-9 rounded-lg border px-3 text-sm ${method === value ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-accent"}`}>{billMethodLabels[value]}</button>)}</div></div>
    <label className="grid gap-1.5 text-sm"><span className="font-medium">Note</span><Input value={note} onChange={event => setNote(event.target.value)} placeholder="Ex. reçu n° 245" /></label>
    {approval.needs(toCents(amount)) && <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">À partir de {formatCurrency(approval.thresholdCents)}, un administrateur doit approuver ce paiement : il sera enregistré dès son accord.</p>}
    <DialogFooter><Button variant="ghost" onClick={onClose}>Annuler</Button><Button disabled={pay.isPending || requestApproval.isPending} onClick={submit} className="bg-primary text-primary-foreground hover:bg-primary/90">{approval.needs(toCents(amount)) ? "Demander l’approbation" : "Enregistrer le paiement"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

/** Modifier le n° de facture, l’échéance, la note (et le montant d’une facture saisie à la main). */
export function BillEditDialog({ bill, onClose }: { bill: BillRow | null; onClose: () => void }) {
  const invalidate = useInvalidateBills();
  const [reference, setReference] = useState(""); const [dueAt, setDueAt] = useState(""); const [note, setNote] = useState(""); const [amount, setAmount] = useState("");
  useEffect(() => { if (bill) { setReference(bill.reference ?? ""); setDueAt(dateInput(bill.dueAt)); setNote(bill.note ?? ""); setAmount(String(bill.amountCents / 100)); } }, [bill?.id]);
  const update = trpc.supplierBills.update.useMutation({ onSuccess: () => { invalidate(); toast.success("Facture modifiée."); onClose(); }, onError: error => toast.error(error.message) });
  return <Dialog open={Boolean(bill)} onOpenChange={value => !value && onClose()}><DialogContent className="border-border bg-popover text-foreground"><DialogHeader><DialogTitle>Modifier la facture fournisseur</DialogTitle></DialogHeader>
    <div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1.5 text-sm"><span className="font-medium">N° de facture du fournisseur</span><Input value={reference} onChange={event => setReference(event.target.value)} placeholder="Facultatif" /></label><label className="grid gap-1.5 text-sm"><span className="font-medium">À payer avant le</span><Input type="date" value={dueAt} onChange={event => setDueAt(event.target.value)} /></label></div>
    {bill && !bill.purchaseOrderId && <label className="grid gap-1.5 text-sm"><span className="font-medium">Montant ({currencyLabel()})</span><Input inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></label>}
    {bill?.purchaseOrderId && <p className="text-xs text-muted-foreground">Le montant suit les quantités réceptionnées du bon de commande.</p>}
    <label className="grid gap-1.5 text-sm"><span className="font-medium">Note</span><Textarea value={note} onChange={event => setNote(event.target.value)} className="min-h-16" /></label>
    <DialogFooter><Button variant="ghost" onClick={onClose}>Annuler</Button><Button disabled={update.isPending || !dueAt} onClick={() => bill && update.mutate({ id: bill.id, reference: reference.trim() || null, dueAt: new Date(`${dueAt}T12:00:00Z`), note: note.trim() || null, ...(bill.purchaseOrderId ? {} : { amountCents: toCents(amount) }) })} className="bg-primary text-primary-foreground hover:bg-primary/90">Enregistrer</Button></DialogFooter>
  </DialogContent></Dialog>;
}

export function confirmCancelBill(bill: BillRow, mutate: (input: { id: number; reason: string }) => void) {
  const reason = window.prompt(`Annuler la facture « ${bill.label} » (${formatCurrency(bill.amountCents)}) ? Indiquez le motif :`, "");
  if (reason === null) return;
  if (reason.trim().length < 2) return toast.error("Indiquez le motif de l’annulation.");
  mutate({ id: bill.id, reason: reason.trim() });
}

/** Carte « Facture fournisseur » d’un bon de commande : dette, règlements, actions. */
export function PurchaseOrderBillCard({ orderId, hasReceived, canPay, canManage }: { orderId: number; hasReceived: boolean; canPay: boolean; canManage: boolean }) {
  const invalidate = useInvalidateBills();
  const { data: bill, isLoading } = trpc.supplierBills.forOrder.useQuery({ orderId }, { enabled: hasReceived });
  const create = trpc.supplierBills.createForOrder.useMutation({ onSuccess: () => { invalidate(); toast.success("Facture fournisseur créée."); }, onError: error => toast.error(error.message) });
  const cancel = trpc.supplierBills.cancel.useMutation({ onSuccess: () => { invalidate(); toast.success("Facture annulée."); }, onError: error => toast.error(error.message) });
  const [paying, setPaying] = useState<BillRow | null>(null); const [editing, setEditing] = useState<BillRow | null>(null);
  if (!hasReceived || isLoading) return null;
  return <Card className="border-border bg-card shadow-none gap-0 py-0"><CardContent className="space-y-3 p-5">
    <div className="flex items-center justify-between gap-2"><p className="flex items-center gap-2 text-sm font-semibold text-foreground"><Receipt className="h-4 w-4 text-primary" />Facture fournisseur</p>{bill && billStatusBadge(bill)}</div>
    {!bill ? <><p className="text-sm text-muted-foreground">Aucune dette enregistrée pour ce bon (réception antérieure à cette fonction).</p>{canManage && <Button variant="outline" size="sm" disabled={create.isPending} onClick={() => create.mutate({ orderId })}><Plus className="h-4 w-4" />Créer la facture fournisseur</Button>}</> : <>
      <div className="space-y-1 text-sm"><div className="flex justify-between"><span className="text-muted-foreground">Montant dû</span><span className="font-medium">{formatCurrency(bill.amountCents)}</span></div><div className="flex justify-between"><span className="text-muted-foreground">Déjà payé</span><span>{formatCurrency(bill.paidCents)}</span></div><div className="flex justify-between border-t border-border pt-1"><span className="font-medium">Reste à payer</span><span className="font-bold">{formatCurrency(bill.remainingCents)}</span></div><div className="flex justify-between"><span className="text-muted-foreground">À payer avant le</span><span>{formatDate(bill.dueAt)}</span></div>{bill.reference && <div className="flex justify-between"><span className="text-muted-foreground">Facture n°</span><span>{bill.reference}</span></div>}</div>
      {bill.payments.length > 0 && <div className="space-y-1 border-t border-border pt-2 text-xs text-muted-foreground">{bill.payments.map(payment => <div key={payment.id} className="flex justify-between"><span>{formatDate(payment.paidAt)} · {billMethodLabels[payment.method as BillMethod]}</span><span className="font-medium text-foreground">{formatCurrency(payment.amountCents)}</span></div>)}</div>}
      {bill.status !== "cancelled" && <div className="flex flex-wrap gap-2">{canPay && bill.remainingCents > 0 && <Button size="sm" onClick={() => setPaying(bill)} className="bg-primary text-primary-foreground hover:bg-primary/90">Payer</Button>}{canManage && <Button size="sm" variant="outline" onClick={() => setEditing(bill)}><Pencil className="h-3.5 w-3.5" />Modifier</Button>}{canManage && bill.paidCents === 0 && <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => confirmCancelBill(bill, input => cancel.mutate(input))} className="text-destructive hover:bg-destructive-soft hover:text-destructive"><XCircle className="h-3.5 w-3.5" />Annuler</Button>}</div>}
    </>}
    <BillPayDialog bill={paying} onClose={() => setPaying(null)} /><BillEditDialog bill={editing} onClose={() => setEditing(null)} />
  </CardContent></Card>;
}

/** Factures d’un fournisseur : dette totale, liste, nouvelle facture saisie à la main. */
export function SupplierBillsSection({ supplierId, supplierName, canPay, canManage }: { supplierId: number; supplierName: string; canPay: boolean; canManage: boolean }) {
  const invalidate = useInvalidateBills();
  const { data: bills = [] } = trpc.supplierBills.list.useQuery({ status: "all", supplierId });
  const cancel = trpc.supplierBills.cancel.useMutation({ onSuccess: () => { invalidate(); toast.success("Facture annulée."); }, onError: error => toast.error(error.message) });
  const create = trpc.supplierBills.create.useMutation({ onSuccess: () => { invalidate(); setCreating(false); toast.success("Facture fournisseur enregistrée."); }, onError: error => toast.error(error.message) });
  const [paying, setPaying] = useState<BillRow | null>(null); const [editing, setEditing] = useState<BillRow | null>(null); const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ label: "", reference: "", amount: "", issuedAt: todayInput(), dueAt: todayInput() });
  const open = bills.filter(bill => bill.status === "open");
  const debt = open.reduce((sum, bill) => sum + bill.remainingCents, 0);
  return <Card className="border-border bg-card shadow-none gap-0 py-0"><CardContent className="p-0">
    <div className="flex flex-col gap-2 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="flex items-center gap-2 font-semibold text-foreground"><FileText className="h-4 w-4 text-primary" />Factures fournisseur</p><p className="mt-0.5 text-sm text-muted-foreground">Dette actuelle : <span className={`font-bold ${debt ? "text-warning" : "text-success"}`}>{formatCurrency(debt)}</span>{open.length ? ` · ${open.length} facture(s) ouverte(s)` : ""}</p></div>{canManage && <Button size="sm" variant="outline" onClick={() => { setForm({ label: "", reference: "", amount: "", issuedAt: todayInput(), dueAt: todayInput() }); setCreating(true); }}><Plus className="h-4 w-4" />Nouvelle facture</Button>}</div>
    {bills.length ? <div className="divide-y divide-border">{bills.map(bill => <div key={bill.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">{bill.label}{billStatusBadge(bill)}</p><p className="text-xs text-faint">{bill.reference ? `Facture ${bill.reference} · ` : ""}à payer avant le {formatDate(bill.dueAt)}{bill.paidCents > 0 && bill.status !== "paid" ? ` · déjà payé ${formatCurrency(bill.paidCents)}` : ""}</p></div><div className="flex items-center gap-2"><p className="text-sm font-semibold">{formatCurrency(bill.status === "open" ? bill.remainingCents : bill.amountCents)}</p>{bill.status === "open" && canPay && <Button size="sm" onClick={() => setPaying(bill)}>Payer</Button>}{bill.status === "open" && canManage && <Button size="icon" variant="ghost" aria-label={`Modifier ${bill.label}`} onClick={() => setEditing(bill)}><Pencil className="h-4 w-4" /></Button>}{bill.status === "open" && canManage && bill.paidCents === 0 && <Button size="icon" variant="ghost" aria-label={`Annuler ${bill.label}`} onClick={() => confirmCancelBill(bill, input => cancel.mutate(input))} className="text-destructive"><XCircle className="h-4 w-4" /></Button>}</div></div>)}</div> : <p className="px-5 py-8 text-center text-sm text-faint">Aucune facture pour ce fournisseur. Elles sont créées automatiquement à la réception des bons de commande.</p>}
    <BillPayDialog bill={paying ? { ...paying, supplierName } : null} onClose={() => setPaying(null)} /><BillEditDialog bill={editing} onClose={() => setEditing(null)} />
    <Dialog open={creating} onOpenChange={setCreating}><DialogContent className="border-border bg-popover text-foreground"><DialogHeader><DialogTitle>Nouvelle facture · {supplierName}</DialogTitle></DialogHeader>
      <p className="text-xs text-muted-foreground">Pour une facture sans bon de commande (prestation, achat à crédit…). Les réceptions de bons de commande créent leur facture automatiquement.</p>
      <label className="grid gap-1.5 text-sm"><span className="font-medium">Objet *</span><Input value={form.label} onChange={event => setForm({ ...form, label: event.target.value })} placeholder="Ex. Réparation du groupe électrogène" /></label>
      <div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1.5 text-sm"><span className="font-medium">Montant ({currencyLabel()}) *</span><Input inputMode="decimal" value={form.amount} onChange={event => setForm({ ...form, amount: event.target.value })} /></label><label className="grid gap-1.5 text-sm"><span className="font-medium">N° de facture</span><Input value={form.reference} onChange={event => setForm({ ...form, reference: event.target.value })} placeholder="Facultatif" /></label><label className="grid gap-1.5 text-sm"><span className="font-medium">Date de la facture</span><Input type="date" value={form.issuedAt} onChange={event => setForm({ ...form, issuedAt: event.target.value })} /></label><label className="grid gap-1.5 text-sm"><span className="font-medium">À payer avant le</span><Input type="date" value={form.dueAt} onChange={event => setForm({ ...form, dueAt: event.target.value })} /></label></div>
      <DialogFooter><Button variant="ghost" onClick={() => setCreating(false)}>Annuler</Button><Button disabled={create.isPending} onClick={() => { const cents = toCents(form.amount); if (form.label.trim().length < 2 || !Number.isFinite(cents) || cents <= 0) return toast.error("Renseignez l’objet et un montant valide."); create.mutate({ supplierId, label: form.label.trim(), reference: form.reference.trim() || null, amountCents: cents, issuedAt: new Date(`${form.issuedAt}T12:00:00Z`), dueAt: new Date(`${form.dueAt}T12:00:00Z`) }); }} className="bg-primary text-primary-foreground hover:bg-primary/90">Enregistrer</Button></DialogFooter>
    </DialogContent></Dialog>
  </CardContent></Card>;
}
