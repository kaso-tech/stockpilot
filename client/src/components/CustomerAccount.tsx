import { SearchableSelect } from "@/components/SearchableSelect";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/_core/hooks/useAuth";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { formatCurrency, currencyLabel } from "@/lib/format";
import { createOperationId } from "@/lib/operationId";
import { whatsappLink } from "@/lib/quoteShare";
import { trpc } from "@/lib/trpc";
import { can } from "@shared/permissions";
import { Gift, HandCoins, MessageCircle, Plus, Settings2, Tag, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";

export const PAYMENT_LABELS = { cash: "Espèces", mobile_money: "Mobile money", bank_transfer: "Virement", card: "Carte" } as const;
type Method = keyof typeof PAYMENT_LABELS;
const toCents = (value: string) => { const parsed = Number(value.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".")); return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) : 0; };
const fromCents = (cents: number | null | undefined) => (cents ? String(Math.round(cents) / 100) : "");
export const dayLabel = (day: string | null | undefined) => (day ? new Date(`${day}T00:00:00`).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—");

/** Message de relance WhatsApp : factures dues et total. */
export function reminderText(name: string, items: Array<{ invoiceNumber: string; owedCents: number; dueDate: string | null; overdueDays?: number }>) {
  const total = items.reduce((sum, item) => sum + item.owedCents, 0);
  const lines = items.slice(0, 12).map(item => `• ${item.invoiceNumber} : ${formatCurrency(item.owedCents)}${item.dueDate ? ` (échéance ${dayLabel(item.dueDate)}${item.overdueDays ? `, ${item.overdueDays} j de retard` : ""})` : ""}`);
  return `Bonjour ${name},\nVoici le point de votre compte :\n${lines.join("\n")}${items.length > 12 ? `\n… et ${items.length - 12} autre(s)` : ""}\nTotal dû : ${formatCurrency(total)}.\nMerci de nous indiquer la date de votre règlement.`;
}

export function CollectPaymentDialog({ customerId, customerName, open, onOpenChange }: { customerId: number; customerName: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const utils = trpc.useUtils();
  const { activeWarehouseId } = useActiveWarehouse();
  const { data } = trpc.customerCredit.account.useQuery({ customerId }, { enabled: open });
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<Method>("cash");
  const [chosen, setChosen] = useState<number[]>([]);
  const [note, setNote] = useState("");
  const operationId = useRef(createOperationId("cpay"));
  const items = data?.items ?? [];
  const chosenTotal = items.filter(item => chosen.includes(item.saleId)).reduce((sum, item) => sum + item.owedCents, 0);
  useEffect(() => { if (open) { setChosen([]); setNote(""); setMethod("cash"); operationId.current = createOperationId("cpay"); } }, [open]);
  useEffect(() => { if (open && data) setAmount(fromCents(chosen.length ? chosenTotal : data.outstandingCents)); }, [open, data, chosen.length, chosenTotal]);
  const collect = trpc.customerCredit.collect.useMutation({
    onSuccess: async result => { await Promise.all([utils.customerCredit.invalidate(), utils.accounting.invalidate(), utils.commerce.invalidate()]); toast.success(`Règlement enregistré sur ${result.allocations.map(item => item.invoiceNumber).join(", ")}.`); onOpenChange(false); },
    onError: error => toast.error(error.message),
  });
  const cents = toCents(amount);
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
      <DialogHeader><DialogTitle><HandCoins className="mr-2 inline h-5 w-5 text-primary" />Règlement de {customerName}</DialogTitle><DialogDescription>Le montant solde d’abord les factures les plus anciennes, ou celles que vous cochez.</DialogDescription></DialogHeader>
      {!data ? <p className="text-sm text-muted-foreground">Chargement…</p> : !items.length ? <p className="text-sm text-muted-foreground">Ce client n’a rien à régler.</p> : <div className="space-y-4">
        <div className="max-h-56 divide-y divide-border overflow-y-auto rounded-xl border border-border">{items.map(item => <label key={item.saleId} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-accent/40">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={chosen.includes(item.saleId)} onChange={event => setChosen(event.target.checked ? [...chosen, item.saleId] : chosen.filter(id => id !== item.saleId))} />
          <span className="min-w-0 flex-1"><span className="font-medium text-foreground">{item.invoiceNumber}</span><span className={`block text-xs ${item.overdueDays ? "font-medium text-destructive" : "text-muted-foreground"}`}>{item.dueDate ? `Échéance ${dayLabel(item.dueDate)}${item.overdueDays ? ` · ${item.overdueDays} j de retard` : ""}` : "Sans échéance"}</span></span>
          <span className="shrink-0 font-semibold">{formatCurrency(item.owedCents)}</span>
        </label>)}</div>
        <p className="text-xs text-muted-foreground">Total dû : <span className="font-semibold text-foreground">{formatCurrency(data.outstandingCents)}</span>{chosen.length ? ` · factures cochées : ${formatCurrency(chosenTotal)}` : ""}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label htmlFor="collect-amount" className="text-xs text-muted-foreground">Montant reçu ({currencyLabel()})</Label><Input id="collect-amount" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></div>
          <div><Label htmlFor="collect-method" className="text-xs text-muted-foreground">Moyen de paiement</Label><select id="collect-method" value={method} onChange={event => setMethod(event.target.value as Method)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm">{(Object.keys(PAYMENT_LABELS) as Method[]).map(key => <option key={key} value={key}>{PAYMENT_LABELS[key]}</option>)}</select></div>
        </div>
        <div><Label htmlFor="collect-note" className="text-xs text-muted-foreground">Note</Label><Input id="collect-note" value={note} maxLength={300} onChange={event => setNote(event.target.value)} placeholder="Référence du virement, reçu n°…" /></div>
      </div>}
      <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Annuler</Button><Button disabled={!items.length || !cents || collect.isPending} onClick={() => collect.mutate({ operationId: operationId.current, customerId, amountCents: cents, method, saleIds: chosen.length ? items.filter(item => chosen.includes(item.saleId)).map(item => item.saleId) : undefined, warehouseId: activeWarehouseId ?? undefined, note: note.trim() || null })}>{collect.isPending ? "Enregistrement…" : `Encaisser ${cents ? formatCurrency(cents) : ""}`}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function CreditTermsDialog({ customerId, open, onOpenChange, initial, defaultTerm }: { customerId: number; open: boolean; onOpenChange: (open: boolean) => void; initial: { creditLimitCents: number | null; paymentTermDays: number | null; creditBlocked: boolean }; defaultTerm: number }) {
  const utils = trpc.useUtils();
  const [limit, setLimit] = useState(fromCents(initial.creditLimitCents));
  const [term, setTerm] = useState(initial.paymentTermDays === null ? "" : String(initial.paymentTermDays));
  const [blocked, setBlocked] = useState(initial.creditBlocked);
  useEffect(() => { if (open) { setLimit(fromCents(initial.creditLimitCents)); setTerm(initial.paymentTermDays === null ? "" : String(initial.paymentTermDays)); setBlocked(initial.creditBlocked); } }, [open, initial.creditLimitCents, initial.paymentTermDays, initial.creditBlocked]);
  const save = trpc.customerCredit.saveTerms.useMutation({ onSuccess: async () => { await utils.customerCredit.invalidate(); toast.success("Conditions de crédit enregistrées."); onOpenChange(false); }, onError: error => toast.error(error.message) });
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>Conditions de crédit</DialogTitle><DialogDescription>Contrôlées à chaque vente laissée à crédit (solde non payé ou moyen « Crédit »).</DialogDescription></DialogHeader>
      <div className="space-y-3">
        <div><Label htmlFor="terms-limit" className="text-xs text-muted-foreground">Plafond de crédit ({currencyLabel()})</Label><Input id="terms-limit" inputMode="decimal" value={limit} onChange={event => setLimit(event.target.value)} placeholder="Vide = pas de plafond" /></div>
        <div><Label htmlFor="terms-days" className="text-xs text-muted-foreground">Délai de paiement (jours)</Label><Input id="terms-days" inputMode="numeric" value={term} onChange={event => setTerm(event.target.value.replace(/\D/g, ""))} placeholder={`Vide = délai par défaut (${defaultTerm} j)`} /></div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={blocked} onChange={event => setBlocked(event.target.checked)} /><span><span className="font-medium">Suspendre le crédit</span><span className="block text-xs text-muted-foreground">Le client ne pourra plus acheter qu’au comptant.</span></span></label>
      </div>
      <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Annuler</Button><Button disabled={save.isPending} onClick={() => save.mutate({ customerId, creditLimitCents: limit.trim() ? toCents(limit) : null, paymentTermDays: term.trim() ? Math.min(365, Number(term)) : null, creditBlocked: blocked })}>Enregistrer</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

/** Compte du client sur sa fiche : encours, plafond, échéances, règlement et relance. Masqué si les comptes clients sont désactivés. */
export function CustomerAccountCard({ customerId, customerName, phone }: { customerId: number; customerName: string; phone: string | null }) {
  const { user } = useAuth();
  const { data: settings } = trpc.customerCredit.settings.useQuery();
  const { data } = trpc.customerCredit.account.useQuery({ customerId }, { enabled: Boolean(settings?.enabled) });
  const [collecting, setCollecting] = useState(false);
  const [terms, setTerms] = useState(false);
  const { data: reminder } = trpc.customerReminders.customerStatus.useQuery({ customerId }, { enabled: Boolean(settings?.enabled), retry: false });
  const utils = trpc.useUtils();
  const recordReminder = trpc.customerReminders.record.useMutation({ onSuccess: () => utils.customerReminders.invalidate() });
  if (!settings?.enabled || !data) return null;
  const reminderMessage = reminder?.entry?.message ?? reminderText(customerName, data.items);
  const canCollect = can(user?.role, "sales.create", user?.permissions);
  const limit = data.customer.creditLimitCents;
  const usage = limit ? Math.min(100, Math.round((data.outstandingCents / limit) * 100)) : null;
  return <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-4 p-5 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="flex items-center gap-2 font-semibold text-foreground"><HandCoins className="h-4 w-4 text-primary" />Compte client{data.customer.creditBlocked && <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">Crédit suspendu</span>}</h2><p className="text-sm text-muted-foreground">Délai de paiement : {data.customer.paymentTermDays ?? data.settings.defaultPaymentTermDays} jours{data.customer.paymentTermDays === null ? " (par défaut)" : ""}</p></div>
      <div className="flex flex-wrap gap-2">
        {canCollect && data.outstandingCents > 0 && <Button size="sm" onClick={() => setCollecting(true)}><HandCoins className="mr-1.5 h-4 w-4" />Encaisser un règlement</Button>}
        {phone && data.items.length > 0 && <Button size="sm" variant="outline" asChild><a href={whatsappLink(phone, reminderMessage)} target="_blank" rel="noreferrer" onClick={() => { if (reminder) recordReminder.mutate({ customerId, channel: "whatsapp", message: reminderMessage }); }}><MessageCircle className="mr-1.5 h-4 w-4" />Relancer</a></Button>}
        {data.canSetTerms && <Button size="sm" variant="outline" onClick={() => setTerms(true)}><Settings2 className="mr-1.5 h-4 w-4" />Conditions</Button>}
      </div>
    </div>
    {reminder && <ReminderStatus status={reminder} />}
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">Encours</p><p className="mt-1 text-lg font-bold text-foreground">{formatCurrency(data.outstandingCents)}</p></div>
      <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">Échu impayé</p><p className={`mt-1 text-lg font-bold ${data.overdueCents ? "text-destructive" : "text-foreground"}`}>{formatCurrency(data.overdueCents)}</p>{data.maxOverdueDays > 0 && <p className="text-xs text-destructive">jusqu’à {data.maxOverdueDays} j de retard</p>}</div>
      <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">Plafond</p><p className="mt-1 text-lg font-bold text-foreground">{limit === null ? "Aucun" : formatCurrency(limit)}</p>{usage !== null && <><div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"><div className={`h-full ${usage >= 90 ? "bg-destructive" : usage >= 70 ? "bg-warning" : "bg-primary"}`} style={{ width: `${usage}%` }} /></div><p className="mt-1 text-xs text-muted-foreground">Disponible : {formatCurrency(data.availableCents ?? 0)}</p></>}</div>
    </div>
    {data.items.length ? <div className="divide-y divide-border rounded-xl border border-border">{data.items.map(item => <Link key={item.saleId} href={`/factures/${item.saleId}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm hover:bg-accent/40">
      <span className="min-w-0"><span className="font-medium text-foreground">{item.invoiceNumber}</span><span className="block text-xs text-muted-foreground">{new Date(item.createdAt).toLocaleDateString("fr-FR")} · {item.dueDate ? `échéance ${dayLabel(item.dueDate)}` : "sans échéance"}{item.creditPaidCents > 0 ? " · réglée « à crédit »" : ""}</span></span>
      <span className="shrink-0 text-right"><span className="font-semibold text-foreground">{formatCurrency(item.owedCents)}</span>{item.overdueDays > 0 && <span className="block text-xs font-medium text-destructive">{item.overdueDays} j de retard</span>}</span>
    </Link>)}</div> : <p className="text-sm text-muted-foreground">Aucune facture due.</p>}
    {data.payments.length > 0 && <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Derniers règlements ({data.payments.length})</summary><ul className="mt-2 space-y-1">{data.payments.map(payment => <li key={payment.id} className="flex justify-between gap-3 text-xs"><span>{new Date(payment.createdAt).toLocaleDateString("fr-FR")} · {PAYMENT_LABELS[payment.method as Method]} · {payment.allocations.map(item => item.invoiceNumber).join(", ")}{payment.userName ? ` · ${payment.userName}` : ""}</span><span className="font-semibold">{formatCurrency(payment.amountCents)}</span></li>)}</ul></details>}
    <CollectPaymentDialog customerId={customerId} customerName={customerName} open={collecting} onOpenChange={setCollecting} />
    {data.canSetTerms && <CreditTermsDialog customerId={customerId} open={terms} onOpenChange={setTerms} initial={data.customer} defaultTerm={data.settings.defaultPaymentTermDays} />}
  </CardContent></Card>;
}

/** Tarifs négociés du client : remplacent le prix détail ou gros (et ses paliers) sur ses factures. */
export function NegotiatedPricesCard({ customerId }: { customerId: number }) {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const { data: settings } = trpc.customerCredit.settings.useQuery();
  const { data: prices = [] } = trpc.customerCredit.prices.useQuery({ customerId }, { enabled: Boolean(settings?.enabled) });
  const canEdit = can(user?.role, "catalog.price", user?.permissions);
  const { data: productList = [] } = trpc.products.list.useQuery(undefined, { enabled: Boolean(settings?.enabled) && canEdit });
  const [productId, setProductId] = useState("");
  const [price, setPrice] = useState("");
  const save = trpc.customerCredit.savePrice.useMutation({ onSuccess: async () => { await utils.customerCredit.prices.invalidate(); setProductId(""); setPrice(""); toast.success("Tarif enregistré."); }, onError: error => toast.error(error.message) });
  const remove = trpc.customerCredit.removePrice.useMutation({ onSuccess: async () => { await utils.customerCredit.prices.invalidate(); toast.success("Tarif retiré : le prix normal s’applique."); }, onError: error => toast.error(error.message) });
  if (!settings?.enabled || (!prices.length && !canEdit)) return null;
  const selected = productList.find(product => String(product.id) === productId);
  return <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-4 p-5 sm:p-6">
    <div><h2 className="flex items-center gap-2 font-semibold text-foreground"><Tag className="h-4 w-4 text-primary" />Tarifs négociés</h2><p className="text-sm text-muted-foreground">Prix propres à ce client, appliqués automatiquement sur ses factures et devis (les paliers de quantité ne s’appliquent pas).</p></div>
    {prices.length > 0 && <div className="divide-y divide-border rounded-xl border border-border">{prices.map(row => <div key={row.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
      <span className="min-w-0"><span className="font-medium text-foreground">{row.name}</span><span className="block text-xs text-muted-foreground">{row.reference} · détail {formatCurrency(row.retailPriceCents)}{row.wholesalePriceCents ? ` · gros ${formatCurrency(row.wholesalePriceCents)}` : ""}</span></span>
      <span className="flex shrink-0 items-center gap-2"><span className="font-semibold text-primary">{formatCurrency(row.priceCents)} / {row.unit}</span>{canEdit && <Button size="icon" variant="ghost" aria-label={`Retirer le tarif de ${row.name}`} disabled={remove.isPending} onClick={() => remove.mutate({ id: row.id })}><Trash2 className="h-4 w-4 text-destructive" /></Button>}</span>
    </div>)}</div>}
    {canEdit && <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_150px_auto] sm:items-end">
      <div><Label className="text-xs text-muted-foreground">Produit</Label><SearchableSelect ariaLabel="Produit du tarif" value={productId} onValueChange={value => { setProductId(value); const product = productList.find(item => String(item.id) === value); const existing = prices.find(row => String(row.productId) === value); setPrice(fromCents(existing?.priceCents ?? product?.wholesalePriceCents ?? product?.retailPriceCents)); }} options={productList.map(product => ({ value: String(product.id), label: product.name, hint: `${product.reference} · détail ${formatCurrency(product.retailPriceCents)}`, keywords: [product.reference] }))} placeholder="Choisir un produit" /></div>
      <div><Label htmlFor="negotiated-price" className="text-xs text-muted-foreground">Prix négocié{selected ? ` / ${selected.unit}` : ""}</Label><Input id="negotiated-price" inputMode="decimal" value={price} onChange={event => setPrice(event.target.value)} /></div>
      <Button disabled={!productId || !toCents(price) || save.isPending} onClick={() => save.mutate({ customerId, productId: Number(productId), priceCents: toCents(price) })}><Plus className="mr-1.5 h-4 w-4" />Enregistrer</Button>
    </div>}
  </CardContent></Card>;
}

const REMINDER_CHANNELS: Record<string, string> = { whatsapp: "WhatsApp", sms: "SMS", email: "e-mail", call: "appel", visit: "visite" };
/** Ligne de suivi des relances sur le compte client. */
function ReminderStatus({ status }: { status: { entry: null | { due: boolean; reason: string | null; nextOn: string | null; stepLabel: string | null; promise: { promisedDate: string; amountCents: number } | null; lastReminder: { channel: string; createdAt: Date | string } | null }; pausedUntil: string | null; disabled: boolean } }) {
  const day = (value: string) => value.split("-").reverse().join("/");
  const entry = status.entry;
  const parts: string[] = [];
  if (status.disabled) parts.push("Ce client n’est jamais relancé");
  else if (entry?.due) parts.push(`À relancer aujourd’hui (${entry.stepLabel})`);
  else if (entry?.promise) parts.push(`Promesse : ${formatCurrency(entry.promise.amountCents)} pour le ${day(entry.promise.promisedDate)}`);
  else if (entry?.reason === "paused" && status.pausedUntil) parts.push(`Relances en pause jusqu’au ${day(status.pausedUntil)}`);
  else if (entry?.nextOn) parts.push(`Prochaine relance le ${day(entry.nextOn)}`);
  if (entry?.lastReminder) parts.push(`dernière relance le ${new Date(entry.lastReminder.createdAt).toLocaleDateString("fr-FR")} par ${REMINDER_CHANNELS[entry.lastReminder.channel] ?? entry.lastReminder.channel}`);
  if (!parts.length) return null;
  return <Link href="/relances" className={`block rounded-lg px-3 py-2 text-sm ${entry?.due ? "bg-warning-soft text-warning" : "bg-muted/60 text-muted-foreground"} hover:underline`}>{parts.join(" · ")}</Link>;
}

const LOYALTY_KINDS: Record<string, string> = { earn: "Gagnés", reverse_earn: "Repris", redeem: "Utilisés", refund_redeem: "Rendus", adjust: "Correction" };

/** Points de fidélité du client (affiché seulement si la fidélité est activée). */
export function LoyaltyCard({ customerId }: { customerId: number }) {
  const utils = trpc.useUtils();
  const { data } = trpc.promotions.customerPoints.useQuery({ customerId });
  const [adjusting, setAdjusting] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [points, setPoints] = useState("");
  const [note, setNote] = useState("");
  const adjust = trpc.promotions.adjustPoints.useMutation({ onSuccess: async () => { await Promise.all([utils.promotions.invalidate(), utils.commerce.customers.list.invalidate()]); toast.success("Points corrigés."); setAdjusting(false); setPoints(""); setNote(""); }, onError: error => toast.error(error.message) });
  if (!data || (!data.enabled && !data.points)) return null;
  const value = Number(points);
  return <Card><CardContent className="space-y-3 p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary"><Gift className="h-5 w-5" /></span><div><p className="text-sm text-muted-foreground">Points de fidélité</p><p className="text-xl font-semibold">{data.points.toLocaleString("fr-FR")} <span className="text-sm font-normal text-muted-foreground">soit {formatCurrency(data.valueCents)}</span></p></div></div>
      <div className="flex gap-2">{data.history.length > 0 && <Button variant="outline" size="sm" onClick={() => setShowHistory(value => !value)}>{showHistory ? "Masquer" : "Historique"}</Button>}{data.canAdjust && <Button variant="outline" size="sm" onClick={() => setAdjusting(true)}>Corriger</Button>}</div>
    </div>
    {data.enabled && <p className="text-xs text-muted-foreground">{data.points >= data.rules.minRedeemPoints ? "Utilisables sur sa prochaine facture." : `Utilisables à partir de ${data.rules.minRedeemPoints.toLocaleString("fr-FR")} points.`} 1 point pour {formatCurrency(data.rules.earnPerCents)} payés.</p>}
    {showHistory && <div className="divide-y divide-border rounded-lg border border-border text-sm">{data.history.map(row => <div key={row.id} className="flex items-center justify-between gap-3 px-3 py-2">
      <div className="min-w-0"><p className="truncate">{row.kind === "adjust" ? `Correction${row.note ? ` · ${row.note}` : ""}` : row.note ?? LOYALTY_KINDS[row.kind] ?? row.kind}</p><p className="text-xs text-muted-foreground">{new Date(row.createdAt).toLocaleDateString("fr-FR")}</p></div>
      <div className="shrink-0 text-right"><p className={`font-medium ${row.points > 0 ? "text-success" : "text-destructive"}`}>{row.points > 0 ? "+" : ""}{row.points.toLocaleString("fr-FR")}</p><p className="text-xs text-muted-foreground">solde {row.balanceAfter.toLocaleString("fr-FR")}</p></div>
    </div>)}</div>}
    <Dialog open={adjusting} onOpenChange={setAdjusting}><DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>Corriger les points</DialogTitle><DialogDescription>Un nombre négatif retire des points. La correction est gardée dans l’historique.</DialogDescription></DialogHeader>
      <div className="space-y-3">
        <div className="space-y-1.5"><Label htmlFor="loyalty-points">Points (+ ou −)</Label><Input id="loyalty-points" type="number" step={1} inputMode="numeric" value={points} onChange={event => setPoints(event.target.value)} placeholder="Ex. : 50 ou -20" /></div>
        <div className="space-y-1.5"><Label htmlFor="loyalty-note">Motif</Label><Input id="loyalty-note" value={note} onChange={event => setNote(event.target.value)} maxLength={300} placeholder="Ex. : geste commercial, erreur de saisie" /></div>
      </div>
      <DialogFooter><Button variant="outline" onClick={() => setAdjusting(false)}>Annuler</Button><Button disabled={!Number.isInteger(value) || value === 0 || note.trim().length < 3 || adjust.isPending} onClick={() => adjust.mutate({ customerId, points: value, note: note.trim() })}>{adjust.isPending ? "Enregistrement…" : "Enregistrer"}</Button></DialogFooter>
    </DialogContent></Dialog>
  </CardContent></Card>;
}
