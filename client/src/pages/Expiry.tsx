import { EmptyState, PageHeader, Panel, StatCard, StatGrid } from "@/components/page";
import { formatQuantity } from "@shared/quantity";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/_core/hooks/useAuth";
import { can } from "@shared/permissions";
import { expiryLabel } from "@shared/expiry";
import { formatCurrency, formatDate, formatLotDate } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { CalendarClock, PackageX, Search, ShieldAlert, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";

const HORIZONS = [30, 60, 90] as const;
const REASONS = { expired: "Périmé", damaged: "Abîmé", other: "Autre motif" } as const;
type Reason = keyof typeof REASONS;
type LotRow = { id: number; lotNumber: string; expiryDate: string; quantity: number; unit: string; productId: number; productName: string; reference: string; warehouseName: string; valueCents: number; status: string; daysLeft: number };

export default function Expiry() {
  const { user } = useAuth();
  // Vendeur : seul le gérant de dépôt retire des lots (le serveur vérifie aussi l'entrepôt).
  const { data: managedDepots = [] } = trpc.depotSpace.managedWarehouses.useQuery(undefined, { enabled: user?.role === "seller" });
  const canWriteOff = can(user?.role, "stock.adjust", user?.permissions) && (user?.role !== "seller" || managedDepots.length > 0);
  const canRecall = can(user?.role, "customers.view", user?.permissions);
  const [horizon, setHorizon] = useState<number>(30);
  const [selection, setSelection] = useState<LotRow[] | null>(null);
  const { data, isLoading } = trpc.expiry.lots.useQuery({ horizonDays: horizon });
  const lots = (data?.lots ?? []) as LotRow[];
  const expired = lots.filter(lot => lot.status === "expired");
  const upcoming = lots.filter(lot => lot.status !== "expired");
  const sum = (rows: LotRow[]) => rows.reduce((total, row) => total + row.valueCents, 0);

  return <div className="flex flex-col gap-5">
    <PageHeader title="Péremptions" description={`Lots à écouler en priorité, lots périmés à retirer et rappel de lot. Alerte par défaut : ${data?.alertDays ?? 30} jours avant la date (réglable par catégorie).`} />
    <Tabs defaultValue="watch">
      <TabsList className="w-full justify-start overflow-x-auto sm:w-fit">
        <TabsTrigger value="watch">À surveiller</TabsTrigger>
        {canRecall && <TabsTrigger value="recall">Rappel de lot</TabsTrigger>}
        <TabsTrigger value="history">Retraits</TabsTrigger>
      </TabsList>

      <TabsContent value="watch" className="mt-4 flex flex-col gap-4">
        <StatGrid>
          <StatCard label="Lots périmés" value={String(expired.length)} note={expired.length ? `${formatCurrency(sum(expired))} bloqués` : "Aucun"} tone={expired.length ? "danger" : "default"} />
          <StatCard label={`À écouler (${horizon} j)`} value={String(upcoming.length)} note={formatCurrency(sum(upcoming))} tone={upcoming.length ? "warning" : "default"} />
          <StatCard label="Unités périmées" value={String(expired.reduce((total, lot) => total + lot.quantity, 0))} note="Non vendables" />
          <StatCard label="Pertes du mois" value={formatCurrency(data?.monthLossCents ?? 0)} note="Retraits enregistrés" />
        </StatGrid>

        <Panel>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div><h2 className="text-sm font-semibold">Lots périmés</h2><p className="text-xs text-muted-foreground">Bloqués à la vente. Retirez-les pour corriger le stock et enregistrer la perte.</p></div>
            {canWriteOff && expired.length > 0 && <Button size="sm" variant="destructive" onClick={() => setSelection(expired)}><Trash2 className="h-4 w-4" />Retirer tous les périmés</Button>}
          </div>
          {isLoading ? <p className="p-4 text-sm text-muted-foreground">Chargement…</p> : expired.length ? <LotList rows={expired} canWriteOff={canWriteOff} onWriteOff={row => setSelection([row])} /> : <EmptyState icon={PackageX} title="Aucun lot périmé en stock" />}
        </Panel>

        <Panel>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div><h2 className="text-sm font-semibold">À écouler en priorité</h2><p className="text-xs text-muted-foreground">Lots qui périment bientôt : mettez-les en avant, en promotion ou transférez-les.</p></div>
            <div className="flex gap-1 rounded-lg bg-muted p-1">{HORIZONS.map(days => <button key={days} type="button" onClick={() => setHorizon(days)} className={`rounded-md px-2.5 py-1 text-xs font-medium ${horizon === days ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>{days} j</button>)}</div>
          </div>
          {isLoading ? <p className="p-4 text-sm text-muted-foreground">Chargement…</p> : upcoming.length ? <LotList rows={upcoming} canWriteOff={canWriteOff} onWriteOff={row => setSelection([row])} /> : <EmptyState icon={CalendarClock} title={`Aucun lot ne périme dans les ${horizon} prochains jours`} />}
        </Panel>
      </TabsContent>

      {canRecall && <TabsContent value="recall" className="mt-4"><LotRecall /></TabsContent>}
      <TabsContent value="history" className="mt-4"><WriteOffHistory /></TabsContent>
    </Tabs>
    {selection && <WriteOffDialog rows={selection} onClose={() => setSelection(null)} />}
  </div>;
}

function LotList({ rows, canWriteOff, onWriteOff }: { rows: LotRow[]; canWriteOff: boolean; onWriteOff: (row: LotRow) => void }) {
  return <ul className="divide-y divide-border">
    {rows.map(row => <li key={row.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-3">
      <div className="min-w-0 sm:flex-1">
        <Link href={`/produits/${row.productId}`} className="text-sm font-medium hover:text-primary">{row.productName}</Link>
        <p className="text-xs text-muted-foreground">Lot <span className="font-medium text-foreground">{row.lotNumber}</span> · {row.warehouseName} · {row.reference}</p>
      </div>
      <div className="flex items-center gap-3">
        <div className="sm:text-right">
          <p className="text-sm font-semibold">{formatQuantity(row.quantity)} {row.unit}</p>
          <p className="text-xs text-muted-foreground">{formatCurrency(row.valueCents)}</p>
        </div>
        <div className="flex-1 text-right sm:w-36 sm:flex-none">
          <p className="text-sm">{formatLotDate(row.expiryDate)}</p>
          <Badge variant="outline" className={row.status === "expired" ? "border-destructive/30 text-destructive" : row.status === "soon" ? "border-warning/30 text-warning" : ""}>{expiryLabel(row.expiryDate)}</Badge>
        </div>
        {canWriteOff && <Button size="sm" variant="outline" onClick={() => onWriteOff(row)}>Retirer</Button>}
      </div>
    </li>)}
  </ul>;
}

function WriteOffDialog({ rows, onClose }: { rows: LotRow[]; onClose: () => void }) {
  const utils = trpc.useUtils();
  const single = rows.length === 1 ? rows[0] : null;
  const [quantity, setQuantity] = useState(String(single?.quantity ?? ""));
  const [reason, setReason] = useState<Reason>(rows.every(row => row.status === "expired") ? "expired" : "damaged");
  const [note, setNote] = useState("");
  const quantityValue = Number(quantity);
  const valueCents = single ? Math.round((single.valueCents / Math.max(1, single.quantity)) * (Number.isFinite(quantityValue) ? quantityValue : 0)) : rows.reduce((total, row) => total + row.valueCents, 0);
  const invalid = single ? !Number.isInteger(quantityValue) || quantityValue < 1 || quantityValue > single.quantity : false;
  const writeOff = trpc.expiry.writeOff.useMutation({
    onSuccess: result => {
      toast.success(`${formatQuantity(result.quantity)} unité(s) retirée(s) · perte ${formatCurrency(result.valueCents)}`);
      void utils.expiry.invalidate(); void utils.products.invalidate(); void utils.movements.list.invalidate(); void utils.warehouses.invalidate();
      onClose();
    },
    onError: error => toast.error(error.message),
  });
  return <Dialog open onOpenChange={open => !open && onClose()}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{single ? `Retirer le lot ${single.lotNumber}` : `Retirer ${rows.length} lots périmés`}</DialogTitle>
        <DialogDescription>{single ? `${single.productName} · ${single.warehouseName} · ${formatQuantity(single.quantity)} ${single.unit} en stock` : "Les unités sortent du stock et la perte est enregistrée avec sa valeur."}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-3">
        {single && <div className="flex flex-col gap-1.5"><Label htmlFor="writeoff-qty">Quantité à retirer</Label><Input id="writeoff-qty" type="number" inputMode="numeric" min={1} max={single.quantity} value={quantity} onChange={event => setQuantity(event.target.value)} /></div>}
        <div className="flex flex-col gap-1.5"><Label>Motif</Label><div className="flex flex-wrap gap-2">{(Object.keys(REASONS) as Reason[]).map(key => <button key={key} type="button" onClick={() => setReason(key)} className={`rounded-lg border px-3 py-1.5 text-sm ${reason === key ? "border-primary bg-primary-soft text-primary" : "border-border"}`}>{REASONS[key]}</button>)}</div></div>
        <div className="flex flex-col gap-1.5"><Label htmlFor="writeoff-note">Note {reason === "other" ? "*" : "(facultatif)"}</Label><Input id="writeoff-note" maxLength={255} value={note} onChange={event => setNote(event.target.value)} placeholder="Ex. détruit en présence du gérant" /></div>
        {!single && <ul className="max-h-40 overflow-y-auto rounded-lg border border-border text-xs">{rows.map(row => <li key={row.id} className="flex justify-between gap-2 border-b border-border px-3 py-1.5 last:border-0"><span>{row.productName} · lot {row.lotNumber}</span><span>{formatQuantity(row.quantity)} {row.unit}</span></li>)}</ul>}
        <p className="rounded-lg bg-destructive-soft px-3 py-2 text-sm text-destructive">Perte enregistrée : <strong>{formatCurrency(valueCents)}</strong></p>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Annuler</Button>
        <Button variant="destructive" disabled={invalid || writeOff.isPending || (reason === "other" && !note.trim())} onClick={() => writeOff.mutate({ lots: rows.map(row => ({ lotId: row.id, quantity: single ? quantityValue : undefined })), reason, note: note.trim() || null })}>{writeOff.isPending ? "Retrait…" : "Confirmer le retrait"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function LotRecall() {
  const [draft, setDraft] = useState("");
  const [lotNumber, setLotNumber] = useState("");
  const { data, isFetching } = trpc.expiry.recall.useQuery({ lotNumber }, { enabled: Boolean(lotNumber) });
  const printable = useMemo(() => data?.sales.filter(sale => sale.customerPhone).map(sale => `${sale.customerName} : ${sale.customerPhone}`).join("\n") ?? "", [data]);
  return <div className="flex flex-col gap-4">
    <Panel className="p-4">
      <form className="flex flex-col gap-2 sm:flex-row" onSubmit={event => { event.preventDefault(); setLotNumber(draft.trim()); }}>
        <Input value={draft} onChange={event => setDraft(event.target.value)} placeholder="Numéro de lot (ex. LP-2027-A)" maxLength={80} className="sm:max-w-xs" />
        <Button type="submit" disabled={!draft.trim()}><Search className="h-4 w-4" />Rechercher</Button>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">Retrouvez les clients qui ont acheté un lot (rappel fournisseur, défaut de fabrication), le stock restant et les transferts.</p>
    </Panel>
    {lotNumber && (isFetching && !data ? <p className="text-sm text-muted-foreground">Recherche…</p> : data && <>
      <StatGrid columns={3}>
        <StatCard label="Unités vendues" value={String(data.soldQuantity)} note={`${data.sales.length} vente(s)`} />
        <StatCard label="Clients concernés" value={String(data.customers)} />
        <StatCard label="Encore en stock" value={String(data.stock.reduce((total, row) => total + row.quantity, 0))} note={data.stock.length ? data.stock.map(row => row.warehouseName).join(", ") : "Aucun"} tone={data.stock.length ? "warning" : "default"} />
      </StatGrid>
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">Ventes du lot {data.lotNumber}</h2>
          {printable && <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(printable); toast.success("Téléphones copiés"); }}>Copier les téléphones</Button>}
        </div>
        {data.sales.length ? <ul className="divide-y divide-border">{data.sales.map(sale => <li key={sale.saleItemId} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{sale.customerName ?? "Client de passage"}{sale.customerPhone ? <span className="font-normal text-muted-foreground"> · {sale.customerPhone}</span> : null}</p>
            <p className="text-xs text-muted-foreground"><Link href={`/factures/${sale.saleId}`} className="hover:text-primary">{sale.invoiceNumber}</Link> · {formatDate(sale.createdAt, true)} · {sale.warehouseName ?? ""}</p>
          </div>
          <div className="text-right text-sm"><p className="font-semibold">{formatQuantity(sale.quantity)} × {sale.productName}</p>{sale.returnedQuantity ? <p className="text-xs text-muted-foreground">{formatQuantity(sale.returnedQuantity)} retourné(s)</p> : null}</div>
        </li>)}</ul> : <EmptyState icon={ShieldAlert} title="Aucune vente trouvée pour ce lot" detail="Seules les ventes enregistrées depuis le suivi des lots sont retrouvées." />}
      </Panel>
      {data.stock.length > 0 && <Panel><h2 className="border-b border-border px-4 py-3 text-sm font-semibold">Stock restant</h2><ul className="divide-y divide-border">{data.stock.map(row => <li key={row.id} className="flex justify-between gap-3 px-4 py-2.5 text-sm"><span>{row.productName} · {row.warehouseName}</span><span>{formatQuantity(row.quantity)} {row.unit}{row.expiryDate ? ` · exp. ${formatLotDate(row.expiryDate)}` : ""}</span></li>)}</ul></Panel>}
      {data.transfers.length > 0 && <Panel><h2 className="border-b border-border px-4 py-3 text-sm font-semibold">Transferts</h2><ul className="divide-y divide-border">{data.transfers.map(row => <li key={`${row.transferId}-${row.productName}`} className="flex justify-between gap-3 px-4 py-2.5 text-sm"><Link href="/transferts-stock" className="hover:text-primary">{row.transferNumber}</Link><span>{formatQuantity(row.quantity)} × {row.productName} · {formatDate(row.createdAt)}</span></li>)}</ul></Panel>}
    </>)}
  </div>;
}

function WriteOffHistory() {
  const { data: rows = [], isLoading } = trpc.expiry.writeOffs.useQuery();
  const total = rows.reduce((sum, row) => sum + row.valueCents, 0);
  return <Panel>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3"><h2 className="text-sm font-semibold">Retraits de stock</h2><span className="text-sm text-muted-foreground">Total : <strong className="text-destructive">{formatCurrency(total)}</strong></span></div>
    {isLoading ? <p className="p-4 text-sm text-muted-foreground">Chargement…</p> : rows.length ? <ul className="divide-y divide-border">{rows.map(row => <li key={row.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1"><p className="text-sm font-medium">{row.productName}</p><p className="text-xs text-muted-foreground">Lot {row.lotNumber}{row.expiryDate ? ` · exp. ${formatLotDate(row.expiryDate)}` : ""} · {row.warehouseName} · {formatDate(row.createdAt, true)}{row.note ? ` · ${row.note}` : ""}</p></div>
      <Badge variant="outline">{REASONS[row.reason as Reason]}</Badge>
      <div className="w-28 text-right"><p className="text-sm font-semibold">{formatQuantity(row.quantity)} {row.unit}</p><p className="text-xs text-destructive">{formatCurrency(row.valueCents)}</p></div>
    </li>)}</ul> : <EmptyState icon={Trash2} title="Aucun retrait enregistré" />}
  </Panel>;
}
