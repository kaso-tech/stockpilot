import { DraftNumberInput } from "@/components/DraftNumberInput";
import { formatQuantity, roundQty } from "@shared/quantity";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatCurrency } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { useOffline } from "@/contexts/OfflineContext";
import { useEffect, useMemo, useState } from "react";
import { parseSerialsJson } from "@shared/serials";
import { toast } from "sonner";
import { printVoucher } from "@/lib/voucherPrint";

type Item = { id: number; productName: string; quantity: number; returnedQuantity?: number; lineTotalCents: number; serialsJson?: string | null; packagingName?: string | null; unitsPerPackage?: number | null };
type Method = "cash" | "card" | "mobile_money" | "bank_transfer" | "credit" | "voucher";
const methods: Array<{ value: Method; label: string }> = [
  { value: "cash", label: "Espèces" }, { value: "card", label: "Carte" },
  { value: "mobile_money", label: "Mobile money" }, { value: "bank_transfer", label: "Virement" },
  { value: "credit", label: "Avoir client" },
  { value: "voucher", label: "Bon d’avoir (code à présenter)" },
];
export function ReturnItemsDialog({ open, onOpenChange, saleId, items, defaultMethod, onDone }: {
  open: boolean; onOpenChange: (open: boolean) => void; saleId: number; items: Item[]; defaultMethod: Method; onDone: () => void;
}) {
  const { isOnline } = useOffline();
  // Bon d'avoir : seulement si le module est activé et autorisé pour les retours.
  const { data: checkoutSettings } = trpc.commerce.settings.checkout.useQuery(undefined, { enabled: open, staleTime: 60_000 });
  const voucherReturns = Boolean(checkoutSettings?.changeVouchersEnabled && checkoutSettings?.changeVoucherOnReturns);
  const shownMethods = methods.filter(option => option.value !== "voucher" || voucherReturns);
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  const [restock, setRestock] = useState<Record<number, boolean>>({});
  // Unités numérotées : le client rapporte un appareil précis (son IMEI).
  const [serials, setSerials] = useState<Record<number, string[]>>({});
  const [method, setMethod] = useState<Method>(defaultMethod);
  const [reason, setReason] = useState("");
  const [requestKey, setRequestKey] = useState("");
  useEffect(() => {
    if (!open) return;
    setQuantities({}); setRestock({}); setSerials({}); setMethod(defaultMethod); setReason("");
    setRequestKey(globalThis.crypto?.randomUUID?.() ?? `return-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`);
  }, [open, defaultMethod]);
  const mutation = trpc.transactions.returnItems.useMutation({
    onSuccess: result => {
      toast.success(`Retour enregistré : avoir ${result.creditNoteNumber}, ${formatCurrency(result.refundCents)} remboursés${result.replayed ? " (requête déjà traitée)" : ""}.`);
      if (result.voucher) { const voucher = result.voucher; toast.info(`Bon d’avoir ${voucher.code} de ${formatCurrency(voucher.amountCents)} à remettre au client.`, { duration: 20000, action: { label: "Imprimer", onClick: () => printVoucher({ ...voucher, source: "return" }, checkoutSettings ?? undefined, null) } }); }
      onOpenChange(false); onDone();
    }, onError: error => toast.error(error.message),
  });
  const lines = useMemo(() => items.map(item => ({ item, quantity: quantities[item.id] ?? 0, restock: restock[item.id] ?? true })).filter(line => line.quantity > 0), [items, quantities, restock]);
  const estimate = lines.reduce((sum, line) => sum + Math.round(line.item.lineTotalCents * line.quantity / line.item.quantity), 0);
  const submit = () => {
    if (!isOnline) { toast.error("Le retour et l’avoir exigent une connexion : aucun retour n’a été mis en file hors ligne."); return; }
    mutation.mutate({ saleId, requestKey, method, reason: reason.trim() || null, lines: lines.map(line => ({ saleItemId: line.item.id, quantity: line.quantity, restock: line.restock, ...(serials[line.item.id]?.length ? { serialNumbers: serials[line.item.id] } : {}) })) });
  };
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[92dvh] max-w-2xl overflow-y-auto">
      <DialogHeader><DialogTitle>Retourner des articles</DialogTitle><DialogDescription>Choisissez les quantités, le remboursement et la réintégration de stock. Cette opération requiert une connexion.</DialogDescription></DialogHeader>
      <div className="space-y-3">
        {items.map(item => {
          const available = Math.max(0, roundQty(item.quantity - (item.returnedQuantity ?? 0)));
          return <div key={item.id} className="grid gap-3 rounded-xl border border-border p-3 text-sm sm:grid-cols-[1fr_auto]">
            <div className="min-w-0"><p className="font-medium text-foreground">{item.productName}</p><p className="mt-1 text-xs text-muted-foreground">Vendu : {formatQuantity(item.quantity)} · déjà retourné : {formatQuantity(item.returnedQuantity ?? 0)} · restant : {formatQuantity(available)}</p>{item.unitsPerPackage && item.unitsPerPackage > 1 ? <p className="mt-0.5 text-xs text-primary">Vendu en {item.packagingName?.toLowerCase()} de {item.unitsPerPackage} : quantités en unités ({item.unitsPerPackage} = 1 {item.packagingName?.toLowerCase()})</p> : null}
              {parseSerialsJson(item.serialsJson).length > 0 && available > 0 && <div className="mt-2 flex flex-wrap gap-1.5" aria-label={`Numéros de série rapportés pour ${item.productName}`}>{parseSerialsJson(item.serialsJson).map(serial => { const on = serials[item.id]?.includes(serial) ?? false; return <button key={serial} type="button" aria-pressed={on} onClick={() => { const next = on ? (serials[item.id] ?? []).filter(value => value !== serial) : [...(serials[item.id] ?? []), serial].slice(0, available); setSerials(current => ({ ...current, [item.id]: next })); setQuantities(current => ({ ...current, [item.id]: Math.max(next.length, on ? next.length : current[item.id] ?? 0) })); }} className={`rounded-md border px-2 py-1 font-mono text-xs ${on ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:border-primary/50"}`}>{serial}</button>; })}<span className="w-full text-[11px] text-muted-foreground">Touchez le numéro de l’appareil rapporté.</span></div>}
            </div>
            <div className="flex flex-wrap items-center gap-3 sm:justify-end">
              <DraftNumberInput label={`Quantité rendue pour ${item.productName}`} min={0} max={available} integer={Boolean(item.serialsJson)} disabled={available === 0} value={quantities[item.id] ?? 0} onCommit={next => setQuantities(current => ({ ...current, [item.id]: next }))} className="w-24" />
              <label className="flex min-h-11 items-center gap-2 text-xs text-foreground"><Checkbox checked={restock[item.id] ?? true} onCheckedChange={value => setRestock(current => ({ ...current, [item.id]: value === true }))} aria-label={`Remettre ${item.productName} en stock`} />Remettre en stock</label>
            </div>
          </div>;
        })}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm"><span className="mb-1 block text-xs text-muted-foreground">Remboursement par</span><select aria-label="Moyen de remboursement" value={method} onChange={event => setMethod(event.target.value as Method)} className="h-11 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{shownMethods.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          <label className="text-sm"><span className="mb-1 block text-xs text-muted-foreground">Motif (facultatif)</span><Input value={reason} maxLength={500} onChange={event => setReason(event.target.value)} placeholder="Article défectueux, erreur de commande…" /></label>
        </div>
        <p aria-live="polite" className="text-sm text-foreground">Estimation hors frais de livraison : <strong>{formatCurrency(estimate)}</strong>. La TVA/remise est répartie au prorata côté serveur.</p>
        {!isOnline && <p role="alert" className="rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm text-warning">Mode hors connexion : les retours critiques ne sont pas disponibles.</p>}
      </div>
      <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Annuler</Button><Button disabled={!isOnline || !lines.length || mutation.isPending} onClick={submit}>{mutation.isPending ? "Enregistrement…" : "Valider le retour"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
