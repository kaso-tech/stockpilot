import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/SearchableSelect";
import { currencyLabel, formatCurrency, formatDate } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { printVoucher } from "@/lib/voucherPrint";
import { can } from "@shared/permissions";
import { VOUCHER_SOURCE_LABELS, type VoucherSource } from "@shared/changeVouchers";
import { Ban, Plus, Printer, Search, Settings2, Ticket } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Link } from "wouter";

const FILTERS = [
  { value: "active", label: "En cours" }, { value: "used", label: "Utilisés" }, { value: "expired", label: "Expirés" },
  { value: "cancelled", label: "Annulés" }, { value: "all", label: "Tous" },
] as const;
type Filter = (typeof FILTERS)[number]["value"];

/** Avoirs de monnaie : bons en circulation (ce que l'entreprise doit encore à ses clients), réimpression, annulation, geste commercial. */
export default function ChangeVouchers() {
  const { user } = useAuth();
  const canManage = can(user?.role, "sales.refund", user?.permissions);
  const utils = trpc.useUtils();
  const [filter, setFilter] = useState<Filter>("active");
  const [search, setSearch] = useState("");
  const { data: settings } = trpc.changeVouchers.settings.useQuery();
  const { data: identity } = trpc.commerce.settings.checkout.useQuery(undefined, { staleTime: 60_000 });
  const { data, isLoading } = trpc.changeVouchers.list.useQuery({ status: filter, search: search.trim() || undefined });
  const [cancelling, setCancelling] = useState<{ id: number; code: string; balanceCents: number } | null>(null);
  const [reason, setReason] = useState("");
  const [issuing, setIssuing] = useState(false);
  const [amount, setAmount] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [note, setNote] = useState("");
  const { data: customers = [] } = trpc.commerce.customers.list.useQuery(undefined, { enabled: issuing });
  const refresh = () => void utils.changeVouchers.invalidate();
  const cancel = trpc.changeVouchers.cancel.useMutation({ onSuccess: () => { refresh(); setCancelling(null); setReason(""); toast.success("Avoir annulé."); }, onError: error => toast.error(error.message) });
  const issue = trpc.changeVouchers.issue.useMutation({
    onSuccess: voucher => { refresh(); setIssuing(false); setAmount(""); setCustomerId(""); setNote(""); toast.success(`Avoir ${voucher.code} créé.`, { duration: 15000, action: { label: "Imprimer", onClick: () => printVoucher({ ...voucher, source: "manual" }, identity ?? undefined, null) } }); },
    onError: error => toast.error(error.message),
  });
  const submitIssue = () => {
    const cents = Math.round(Number(amount.replace(/\s/g, "").replace(",", ".")) * 100);
    if (!Number.isSafeInteger(cents) || cents <= 0) return toast.error("Montant invalide.");
    if (note.trim().length < 2) return toast.error("Indiquez le motif de l’avoir.");
    if (settings?.customerMode === "required" && !customerId) return toast.error("Choisissez le client : les avoirs sont nominatifs.");
    issue.mutate({ amountCents: cents, customerId: customerId ? Number(customerId) : null, note: note.trim() });
  };

  return <div className="mx-auto max-w-[1200px] space-y-5">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 max-w-2xl"><h1 className="text-[22px] font-bold tracking-tight">Avoirs</h1><p className="mt-1 text-sm text-muted-foreground">Monnaie non rendue, retours remboursés en avoir et gestes commerciaux. Le client présente le code (ou le QR code) à son prochain achat.</p></div>
      <div className="flex shrink-0 gap-2">{user?.role === "admin" && <Button variant="outline" asChild><Link href="/parametres/modules/avoirs"><Settings2 className="h-4 w-4" />Réglages</Link></Button>}{canManage && <Button onClick={() => setIssuing(true)} disabled={!settings?.enabled}><Plus className="h-4 w-4" />Nouvel avoir</Button>}</div>
    </header>
    {settings && !settings.enabled && <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning">Le module est désactivé : les avoirs existants restent consultables, mais aucun nouvel avoir ne peut être émis ni utilisé.</p>}
    <div className="grid gap-3 sm:grid-cols-3">
      <Card className="py-0"><CardContent className="p-4"><p className="text-xs text-muted-foreground">En circulation (dû aux clients)</p><p className="mt-1 text-2xl font-bold">{formatCurrency(data?.outstandingCents ?? 0)}</p><p className="text-xs text-muted-foreground">{data?.outstandingCount ?? 0} avoir(s) en cours</p></CardContent></Card>
      <Card className="py-0 sm:col-span-2"><CardContent className="p-4 text-sm text-muted-foreground"><p className="font-medium text-foreground">Règles en vigueur</p><p className="mt-1">{settings?.customerMode === "anonymous" ? "Au porteur : utilisable par quiconque présente le bon." : settings?.customerMode === "required" ? "Nominatifs : le client doit être choisi sur la vente." : "Au nom du client s’il est connu, sinon au porteur."} {settings?.expiryDays ? `Valables ${settings.expiryDays} jours.` : "Sans date limite."} {settings?.onReturns ? "Retours remboursables en avoir." : "Retours remboursés en argent uniquement."}</p></CardContent></Card>
    </div>
    <Card className="gap-0 py-0"><CardContent className="p-0">
      <div className="flex flex-col gap-2 border-b border-border p-3 sm:flex-row sm:items-center">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Filtre">{FILTERS.map(item => <button key={item.value} type="button" aria-pressed={filter === item.value} onClick={() => setFilter(item.value)} className={`rounded-full border px-3 py-1 text-xs ${filter === item.value ? "border-primary bg-primary text-primary-foreground" : "border-border hover:border-primary"}`}>{item.label}</button>)}</div>
        <div className="relative sm:ml-auto sm:w-64"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" /><Input value={search} onChange={event => setSearch(event.target.value)} placeholder="Code de l’avoir" aria-label="Rechercher un avoir" className="pl-9 uppercase" /></div>
      </div>
      {isLoading ? <p className="p-8 text-center text-sm text-muted-foreground">Chargement…</p> : !data?.vouchers.length ? <div className="p-10 text-center text-sm text-muted-foreground"><Ticket className="mx-auto mb-2 h-6 w-6" />Aucun avoir pour ce filtre.</div> :
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground"><tr><th className="px-4 py-2 text-left">Code</th><th className="px-3 py-2 text-left">Origine</th><th className="px-3 py-2 text-left">Client</th><th className="px-3 py-2 text-right">Montant</th><th className="px-3 py-2 text-right">Solde</th><th className="px-3 py-2 text-left">Validité</th><th className="px-3 py-2 text-left">État</th><th className="px-4 py-2" /></tr></thead>
          <tbody className="divide-y divide-border">{data.vouchers.map(voucher => {
            const state = voucher.status === "cancelled" ? { label: "Annulé", tone: "bg-muted text-muted-foreground" } : voucher.status === "used" ? { label: "Utilisé", tone: "bg-muted text-muted-foreground" } : voucher.expired ? { label: "Expiré", tone: "bg-warning-soft text-warning" } : { label: "En cours", tone: "bg-success-soft text-success" };
            return <tr key={voucher.id} className="align-top">
              <td className="px-4 py-2.5"><p className="font-mono font-semibold tracking-wider">{voucher.code}</p><p className="text-xs text-muted-foreground">{formatDate(voucher.createdAt)}{voucher.issuedBy ? ` · ${voucher.issuedBy}` : ""}</p></td>
              <td className="px-3 py-2.5"><p>{VOUCHER_SOURCE_LABELS[voucher.source as VoucherSource]}</p><p className="text-xs text-muted-foreground">{voucher.invoiceNumber ?? voucher.note ?? ""}</p></td>
              <td className="px-3 py-2.5">{voucher.customerName ?? <span className="text-muted-foreground">Au porteur</span>}</td>
              <td className="px-3 py-2.5 text-right">{formatCurrency(voucher.initialCents)}</td>
              <td className="px-3 py-2.5 text-right font-semibold">{formatCurrency(voucher.balanceCents)}{voucher.uses.length > 0 && <p className="text-[11px] font-normal text-muted-foreground">{voucher.uses.map(use => `${formatCurrency(use.amountCents)} ${use.invoiceNumber ?? ""}`).join(" · ")}</p>}</td>
              <td className="px-3 py-2.5 text-xs">{voucher.expiresAt ? `jusqu’au ${formatDate(voucher.expiresAt)}` : "Sans limite"}</td>
              <td className="px-3 py-2.5"><Badge variant="outline" className={`border-0 ${state.tone}`}>{state.label}</Badge>{voucher.cancelReason && <p className="mt-1 text-[11px] text-muted-foreground">{voucher.cancelReason}</p>}</td>
              <td className="whitespace-nowrap px-4 py-2.5 text-right">{voucher.status === "active" && <><Button size="sm" variant="ghost" aria-label={`Imprimer ${voucher.code}`} title="Réimprimer le bon" onClick={() => printVoucher({ ...voucher, amountCents: voucher.initialCents }, identity ?? undefined, null)}><Printer className="h-4 w-4" /></Button>{canManage && <Button size="sm" variant="ghost" className="text-destructive" aria-label={`Annuler ${voucher.code}`} title="Annuler l’avoir" onClick={() => setCancelling({ id: voucher.id, code: voucher.code, balanceCents: voucher.balanceCents })}><Ban className="h-4 w-4" /></Button>}</>}</td>
            </tr>;
          })}</tbody>
        </table></div>}
    </CardContent></Card>

    <Dialog open={Boolean(cancelling)} onOpenChange={open => !open && setCancelling(null)}><DialogContent>
      <DialogHeader><DialogTitle>Annuler l’avoir {cancelling?.code} ?</DialogTitle><DialogDescription>Le solde de {formatCurrency(cancelling?.balanceCents ?? 0)} ne pourra plus être utilisé. L’annulation est inscrite au journal.</DialogDescription></DialogHeader>
      <div className="space-y-1.5"><Label htmlFor="voucher-cancel-reason">Motif</Label><Input id="voucher-cancel-reason" value={reason} onChange={event => setReason(event.target.value)} placeholder="Ex. bon perdu remplacé, erreur de saisie" /></div>
      <DialogFooter><Button variant="ghost" onClick={() => setCancelling(null)}>Retour</Button><Button variant="destructive" disabled={reason.trim().length < 3 || cancel.isPending} onClick={() => cancelling && cancel.mutate({ id: cancelling.id, reason: reason.trim() })}>Annuler l’avoir</Button></DialogFooter>
    </DialogContent></Dialog>

    <Dialog open={issuing} onOpenChange={setIssuing}><DialogContent>
      <DialogHeader><DialogTitle>Nouvel avoir</DialogTitle><DialogDescription>Geste commercial ou remplacement d’un bon : le client reçoit un code à présenter à son prochain achat.</DialogDescription></DialogHeader>
      <div className="space-y-3">
        <div className="space-y-1.5"><Label htmlFor="voucher-amount">Montant ({currencyLabel()})</Label><Input id="voucher-amount" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></div>
        {settings?.customerMode !== "anonymous" && <div className="space-y-1.5"><Label>Client{settings?.customerMode === "required" ? "" : " (facultatif)"}</Label><SearchableSelect ariaLabel="Client" value={customerId} onValueChange={setCustomerId} placeholder="Au porteur" searchPlaceholder="Nom ou téléphone" options={customers.map((customer: { id: number; name: string; phone?: string | null }) => ({ value: String(customer.id), label: customer.name, hint: customer.phone ?? undefined }))} /></div>}
        <div className="space-y-1.5"><Label htmlFor="voucher-note">Motif</Label><Input id="voucher-note" value={note} onChange={event => setNote(event.target.value)} placeholder="Ex. dédommagement, bon perdu remplacé" /></div>
      </div>
      <DialogFooter><Button variant="ghost" onClick={() => setIssuing(false)}>Annuler</Button><Button onClick={submitIssue} disabled={issue.isPending}>Créer l’avoir</Button></DialogFooter>
    </DialogContent></Dialog>
  </div>;
}
