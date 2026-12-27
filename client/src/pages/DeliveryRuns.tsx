import { CheckoutSheet } from "@/components/CheckoutSheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { printRunSheet } from "@/lib/customerOrderPrint";
import { formatCurrency, currencyLabel } from "@/lib/format";
import { createOperationId } from "@/lib/operationId";
import { trpc } from "@/lib/trpc";
import { formatQuantity } from "@shared/quantity";
import type { inferRouterOutputs } from "@trpc/server";
import { ArrowDown, ArrowLeft, ArrowUp, CheckCircle2, MapPin, Phone, Plus, Printer, RotateCcw, Trash2, Truck, Undo2, Wallet, XCircle } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Link, useLocation, useRoute } from "wouter";
import type { AppRouter } from "../../../server/routers";

type RunData = inferRouterOutputs<AppRouter>["deliveryRuns"]["get"];
type Stop = RunData["stops"][number];
const RUN_STATUS: Record<string, { label: string; tone: string }> = {
  planned: { label: "En préparation", tone: "bg-primary/10 text-primary" },
  in_progress: { label: "En tournée", tone: "bg-warning-soft text-warning" },
  returned: { label: "Rentrée", tone: "bg-success-soft text-success" },
  cancelled: { label: "Annulée", tone: "bg-destructive/10 text-destructive" },
};
const STOP_STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: "À livrer", tone: "bg-muted text-muted-foreground" },
  delivered: { label: "Livré", tone: "bg-success-soft text-success" },
  failed: { label: "Non livré", tone: "bg-destructive/10 text-destructive" },
};
const METHOD_LABELS: Record<string, string> = { cash: "Espèces", mobile_money: "Mobile money", card: "Carte", bank_transfer: "Virement", credit: "Crédit", voucher: "Avoir" };
const today = () => new Date().toISOString().slice(0, 10);
const dayLabel = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit" });
const toCents = (value: string) => { const parsed = Number(value.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".")); return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : NaN; };
const mapsLink = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

/* ───────────────────────── Liste ───────────────────────── */

export default function DeliveryRuns() {
  const [, setLocation] = useLocation();
  const { data, isLoading } = trpc.deliveryRuns.list.useQuery();
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState<"active" | "done">("active");
  const runs = (data?.runs ?? []).filter(run => filter === "active" ? run.status === "planned" || run.status === "in_progress" : run.status === "returned" || run.status === "cancelled");
  const active = (data?.runs ?? []).filter(run => run.status === "in_progress");
  return <div className="mx-auto max-w-5xl space-y-6">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary"><Truck className="h-5 w-5" /></span><div><h1 className="text-[22px] font-bold tracking-tight text-foreground">Tournées de livraison</h1><p className="text-sm text-muted-foreground">{data?.canPlan ? "Préparez les livraisons du jour, suivez le livreur et rapprochez l’argent au retour." : "Vos tournées : livrez, encaissez et notez chaque arrêt."}</p></div></div>
      {data?.canPlan && <Button onClick={() => setCreating(true)}><Plus className="mr-1.5 h-4 w-4" />Nouvelle tournée</Button>}
    </header>
    {active.length > 0 && <div className="grid gap-3 sm:grid-cols-3">{active.slice(0, 3).map(run => <Link key={run.id} href={`/tournees/${run.id}`}><Card className="gap-0 border-warning/40 bg-card py-0 shadow-none hover:bg-accent/40"><CardContent className="p-4"><p className="text-xs text-muted-foreground">En tournée · {run.driverName}</p><p className="mt-1 text-lg font-bold text-foreground">{run.delivered + run.failed}/{run.stopCount} arrêts</p><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{ width: `${run.stopCount ? ((run.delivered + run.failed) / run.stopCount) * 100 : 0}%` }} /></div></CardContent></Card></Link>)}</div>}
    <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-4 p-5">
      <div className="flex gap-2">{([["active", "En cours"], ["done", "Terminées"]] as const).map(([value, label]) => <Button key={value} size="sm" variant={filter === value ? "default" : "outline"} onClick={() => setFilter(value)}>{label}</Button>)}</div>
      {isLoading ? <p className="text-sm text-muted-foreground">Chargement…</p> : runs.length ? <div className="divide-y divide-border rounded-xl border border-border">{runs.map(run => <Link key={run.id} href={`/tournees/${run.id}`} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm hover:bg-accent/40">
        <div className="min-w-[200px] flex-1"><p className="font-medium text-foreground">{run.runNumber} · {run.driverName}</p><p className="text-xs text-muted-foreground">{dayLabel(run.runDate)} · {run.warehouseName}{run.vehicle ? ` · ${run.vehicle}` : ""} · {run.stopCount} arrêt(s){run.failed ? ` · ${run.failed} non livré(s)` : ""}</p></div>
        <div className="text-right"><p className="font-semibold text-foreground">{formatCurrency(run.totalCents)}</p>{run.status === "returned" && run.cashDifferenceCents ? <p className="text-xs font-medium text-destructive">Écart {formatCurrency(run.cashDifferenceCents)}</p> : null}</div>
        <Badge className={`border-0 ${RUN_STATUS[run.status]!.tone}`}>{RUN_STATUS[run.status]!.label}</Badge>
      </Link>)}</div> : <p className="py-8 text-center text-sm text-muted-foreground">{filter === "active" ? "Aucune tournée en cours." : "Aucune tournée terminée."}</p>}
    </CardContent></Card>
    {creating && <RunDialog onClose={() => setCreating(false)} onSaved={id => setLocation(`/tournees/${id}`)} />}
  </div>;
}

/** Création ou modification : date, livreur, véhicule (et, à la création, l'entrepôt de départ). */
function RunDialog({ run, onClose, onSaved }: { run?: RunData["run"]; onClose: () => void; onSaved: (id: number) => void }) {
  const utils = trpc.useUtils();
  const { activeWarehouseId } = useActiveWarehouse();
  const { data: warehouses = [] } = trpc.warehouses.list.useQuery(undefined, { enabled: !run });
  const { data: drivers = [] } = trpc.deliveryRuns.drivers.useQuery();
  const [runDate, setRunDate] = useState(run?.runDate ?? today());
  const [warehouseId, setWarehouseId] = useState<number | null>(run?.warehouseId ?? activeWarehouseId ?? null);
  const [driver, setDriver] = useState(run ? (run.driverAgentId ? String(run.driverAgentId) : "other") : "");
  const [driverName, setDriverName] = useState(run && !run.driverAgentId ? run.driverName : "");
  const [vehicle, setVehicle] = useState(run?.vehicle ?? "");
  const operationId = useRef(createOperationId("trn"));
  const done = async (id: number) => { await utils.deliveryRuns.invalidate(); onSaved(id); onClose(); };
  const create = trpc.deliveryRuns.create.useMutation({ onSuccess: result => { toast.success(`Tournée ${result.runNumber} créée : ajoutez les factures à livrer.`); void done(result.id); }, onError: error => toast.error(error.message) });
  const update = trpc.deliveryRuns.update.useMutation({ onSuccess: () => { toast.success("Tournée modifiée."); void done(run!.id); }, onError: error => toast.error(error.message) });
  const fields = { runDate, driverAgentId: driver && driver !== "other" ? Number(driver) : null, driverName: driver === "other" ? driverName.trim() : null, vehicle: vehicle.trim() || null, note: run?.note ?? null };
  const submit = () => {
    if (!driver || (driver === "other" && !driverName.trim())) return toast.error("Choisissez le livreur.");
    if (run) update.mutate({ ...fields, id: run.id });
    else if (!warehouseId) toast.error("Choisissez l’entrepôt de départ.");
    else create.mutate({ ...fields, operationId: operationId.current, warehouseId, saleIds: [] });
  };
  return <Dialog open onOpenChange={value => { if (!value) onClose(); }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>{run ? "Modifier la tournée" : "Nouvelle tournée"}</DialogTitle><DialogDescription>Le livreur choisi parmi l’équipe voit la tournée dans son espace s’il a un compte de connexion.</DialogDescription></DialogHeader>
      <div className="space-y-3">
        <div><Label htmlFor="run-date" className="text-xs text-muted-foreground">Date</Label><Input id="run-date" type="date" value={runDate} onChange={event => setRunDate(event.target.value)} /></div>
        {!run && <div><Label htmlFor="run-warehouse" className="text-xs text-muted-foreground">Départ de</Label><select id="run-warehouse" value={warehouseId ?? ""} onChange={event => setWarehouseId(Number(event.target.value) || null)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm">{warehouses.filter(item => item.active).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>}
        <div><Label htmlFor="run-driver" className="text-xs text-muted-foreground">Livreur</Label><select id="run-driver" value={driver} onChange={event => setDriver(event.target.value)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm"><option value="">Choisir…</option>{drivers.map(item => <option key={item.id} value={item.id}>{item.name}{item.jobTitle ? ` · ${item.jobTitle}` : ""}{item.hasLogin ? "" : " (sans compte)"}</option>)}<option value="other">Autre (nom libre)</option></select></div>
        {driver === "other" && <div><Label htmlFor="run-driver-name" className="text-xs text-muted-foreground">Nom du livreur</Label><Input id="run-driver-name" value={driverName} maxLength={160} onChange={event => setDriverName(event.target.value)} /></div>}
        <div><Label htmlFor="run-vehicle" className="text-xs text-muted-foreground">Véhicule</Label><Input id="run-vehicle" value={vehicle} maxLength={80} onChange={event => setVehicle(event.target.value)} placeholder="Tricycle, camionnette, immatriculation…" /></div>
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button disabled={create.isPending || update.isPending} onClick={submit}>{run ? "Enregistrer" : "Créer la tournée"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

/* ───────────────────────── Détail ───────────────────────── */

export function DeliveryRunDetail() {
  const [, params] = useRoute("/tournees/:id");
  const id = Number(params?.id);
  const [, setLocation] = useLocation();
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.deliveryRuns.get.useQuery({ id }, { enabled: Number.isInteger(id) && id > 0, refetchInterval: 60_000 });
  const { data: identity } = trpc.commerce.settings.get.useQuery();
  const { data: agentList } = trpc.commerce.agents.list.useQuery(undefined, { retry: false });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [outcome, setOutcome] = useState<{ stop: Stop; kind: "delivered" | "failed" } | null>(null);
  const [checkout, setCheckout] = useState<{ stop: Stop; sale: any } | null>(null);
  const refresh = () => Promise.all([utils.deliveryRuns.invalidate(), utils.transactions.list.invalidate(), utils.products.invalidate(), utils.customerOrders.invalidate()]);
  const onError = (error: { message: string }) => toast.error(error.message);
  const start = trpc.deliveryRuns.start.useMutation({ onSuccess: async () => { await refresh(); toast.success("Départ enregistré : bonne tournée !"); }, onError });
  const cancel = trpc.deliveryRuns.cancel.useMutation({ onSuccess: async () => { await refresh(); toast.success("Tournée annulée."); }, onError });
  const remove = trpc.deliveryRuns.removeStop.useMutation({ onSuccess: refresh, onError });
  const move = trpc.deliveryRuns.moveStop.useMutation({ onSuccess: refresh, onError });
  const mark = trpc.deliveryRuns.markStop.useMutation({ onSuccess: refresh, onError });
  if (isLoading || !data) return <div className="py-16 text-center text-sm text-muted-foreground">Chargement de la tournée…</div>;
  const { run, stops } = data;
  const live = run.status === "in_progress";
  const planned = run.status === "planned";
  const done = stops.filter(stop => stop.status !== "pending").length;
  const toCollect = stops.filter(stop => stop.status !== "failed").reduce((sum, stop) => sum + stop.balanceCents, 0);
  const printSheet = () => { if (!printRunSheet({ identity: identity as never, number: run.runNumber, date: run.runDate, driverName: run.driverName, vehicle: run.vehicle, warehouseName: data.warehouse?.name, stops: stops.filter(stop => stop.status !== "failed").map(stop => ({ invoiceNumber: stop.invoiceNumber, deliveryNoteNumber: stop.deliveryNoteNumber, customerName: stop.customerName, customerPhone: stop.customerPhone, address: stop.deliveryAddress || stop.customerAddress, balanceCents: stop.balanceCents })), loading: data.loading })) toast.error("Autorisez les fenêtres pour imprimer."); };
  const openCheckout = (stop: Stop) => setCheckout({ stop, sale: { id: stop.saleId, totalCents: stop.totalCents - (stop.returnedCents ?? 0), amountPaidCents: stop.amountPaidCents, invoiceNumber: stop.invoiceNumber, channel: "invoice", salesAgentId: stop.salesAgentId, cashierId: stop.cashierId } });
  return <div className="mx-auto max-w-5xl space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <Button variant="outline" onClick={() => setLocation("/tournees")}><ArrowLeft className="mr-1.5 h-4 w-4" />Tournées</Button>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={!stops.length} onClick={printSheet}><Printer className="mr-1.5 h-4 w-4" />Feuille de route</Button>
        {data.canPlan && (planned || live) && <Button variant="outline" onClick={() => setEditing(true)}>Modifier</Button>}
        {data.canPlan && (planned || live) && <Button variant="outline" onClick={() => setAdding(true)}><Plus className="mr-1.5 h-4 w-4" />Ajouter des factures</Button>}
        {data.canPlan && planned && <Button variant="outline" disabled={cancel.isPending} onClick={() => { if (window.confirm("Annuler cette tournée ? Les factures redeviennent disponibles.")) cancel.mutate({ id: run.id }); }}><XCircle className="mr-1.5 h-4 w-4" />Annuler</Button>}
        {planned && <Button disabled={!stops.length || start.isPending} onClick={() => start.mutate({ id: run.id })}><Truck className="mr-1.5 h-4 w-4" />Départ</Button>}
        {data.canPlan && live && <Button onClick={() => setFinishing(true)}><Wallet className="mr-1.5 h-4 w-4" />Retour et caisse</Button>}
      </div>
    </header>
    <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-4 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold text-primary">Tournée de livraison</p><h1 className="text-[22px] font-bold tracking-tight text-foreground">{run.runNumber}</h1><p className="text-sm text-muted-foreground">{dayLabel(run.runDate)} · départ {data.warehouse?.name}{run.departedAt ? ` à ${new Date(run.departedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}` : ""}</p></div><Badge className={`border-0 ${RUN_STATUS[run.status]!.tone}`}>{RUN_STATUS[run.status]!.label}</Badge></div>
      <div className="grid gap-3 text-sm sm:grid-cols-4">
        <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">Livreur</p><p className="font-medium text-foreground">{run.driverName}</p>{data.driverPhone && <a href={`tel:${data.driverPhone}`} className="text-xs text-primary">{data.driverPhone}</a>}{run.vehicle && <p className="text-xs text-muted-foreground">{run.vehicle}</p>}</div>
        <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">Arrêts</p><p className="font-medium text-foreground">{done}/{stops.length} traités</p><p className="text-xs text-muted-foreground">{stops.filter(stop => stop.status === "delivered").length} livré(s) · {stops.filter(stop => stop.status === "failed").length} non livré(s)</p></div>
        <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">Encaissé en tournée</p><p className="font-medium text-foreground">{formatCurrency(Object.values(data.collected).reduce((sum, cents) => sum + cents, 0))}</p><p className="text-xs text-muted-foreground">dont espèces {formatCurrency(data.expectedCashCents)}</p></div>
        <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">Reste à encaisser</p><p className="font-medium text-foreground">{formatCurrency(toCollect)}</p></div>
      </div>
      {run.status === "returned" && <div className={`rounded-lg px-3 py-2 text-sm ${run.cashDifferenceCents ? "bg-destructive/10 text-destructive" : "bg-success-soft text-success"}`}>Retour : espèces attendues {formatCurrency(run.expectedCashCents ?? 0)}, remises {formatCurrency(run.handedCashCents ?? 0)}{run.cashDifferenceCents ? ` · écart ${formatCurrency(run.cashDifferenceCents)}` : " · aucun écart"}{run.returnNote ? ` — ${run.returnNote}` : ""}</div>}
    </CardContent></Card>
    <div className="space-y-3">
      {stops.length ? stops.map((stop, index) => {
        const address = stop.deliveryAddress || stop.customerAddress;
        const status = STOP_STATUS[stop.status]!;
        const needsCheckout = stop.saleStatus === "draft" || stop.balanceCents > 0;
        return <Card key={stop.id} className={`gap-0 border-border bg-card py-0 shadow-none ${stop.status === "failed" ? "opacity-70" : ""}`}><CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 gap-3"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-bold text-primary">{index + 1}</span><div className="min-w-0"><p className="font-semibold text-foreground">{stop.customerName}</p><p className="text-xs text-muted-foreground"><Link href={`/factures/${stop.saleId}`} className="text-primary hover:underline">{stop.invoiceNumber}</Link>{stop.deliveryNoteNumber ? ` · ${stop.deliveryNoteNumber}` : ""} · {formatCurrency(stop.totalCents - (stop.returnedCents ?? 0))}</p>{address && <p className="mt-0.5 text-sm text-foreground">{address}</p>}</div></div>
            <div className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 sm:block sm:w-auto sm:text-right"><Badge className={`border-0 ${status.tone}`}>{status.label}</Badge><p className={`text-sm sm:mt-1 font-semibold ${stop.balanceCents ? "text-foreground" : "text-success"}`}>{stop.saleStatus === "draft" ? `À encaisser ${formatCurrency(stop.balanceCents)}` : stop.balanceCents ? `Reste ${formatCurrency(stop.balanceCents)}` : stop.creditCents ? "Réglé à crédit" : "Payé"}</p>{stop.collectedCents > 0 && <p className="text-xs text-muted-foreground">encaissé en tournée {formatCurrency(stop.collectedCents)}</p>}</div>
          </div>
          {(stop.receiverName || stop.failureReason || stop.note) && <p className="text-xs text-muted-foreground">{stop.status === "delivered" && stop.receiverName ? `Reçu par ${stop.receiverName}` : ""}{stop.failureReason ? `Motif : ${stop.failureReason}` : ""}{stop.note ? ` · ${stop.note}` : ""}</p>}
          <div className="flex flex-wrap gap-2">
            {stop.customerPhone && <Button size="sm" variant="outline" asChild><a href={`tel:${stop.customerPhone}`}><Phone className="mr-1.5 h-4 w-4" />Appeler</a></Button>}
            {address && <Button size="sm" variant="outline" asChild><a href={mapsLink(address)} target="_blank" rel="noreferrer"><MapPin className="mr-1.5 h-4 w-4" />Itinéraire</a></Button>}
            {live && stop.status === "pending" && needsCheckout && <Button size="sm" onClick={() => openCheckout(stop)}><Wallet className="mr-1.5 h-4 w-4" />Encaisser</Button>}
            {live && stop.status === "pending" && stop.saleStatus !== "draft" && <Button size="sm" variant={needsCheckout ? "outline" : "default"} onClick={() => setOutcome({ stop, kind: "delivered" })}><CheckCircle2 className="mr-1.5 h-4 w-4" />Livré</Button>}
            {live && stop.status === "pending" && stop.collectedCents === 0 && <Button size="sm" variant="outline" onClick={() => setOutcome({ stop, kind: "failed" })}><XCircle className="mr-1.5 h-4 w-4" />Non livré</Button>}
            {live && stop.status !== "pending" && <Button size="sm" variant="ghost" disabled={mark.isPending} onClick={() => mark.mutate({ stopId: stop.id, outcome: "pending" })}><Undo2 className="mr-1.5 h-4 w-4" />Remettre à livrer</Button>}
            {(planned || live) && stop.status === "pending" && <><Button size="icon" variant="ghost" aria-label="Monter" disabled={index === 0 || move.isPending} onClick={() => move.mutate({ stopId: stop.id, direction: "up" })}><ArrowUp className="h-4 w-4" /></Button><Button size="icon" variant="ghost" aria-label="Descendre" disabled={index === stops.length - 1 || move.isPending} onClick={() => move.mutate({ stopId: stop.id, direction: "down" })}><ArrowDown className="h-4 w-4" /></Button></>}
            {data.canPlan && (planned || live) && stop.status === "pending" && stop.collectedCents === 0 && <Button size="icon" variant="ghost" aria-label={`Retirer ${stop.invoiceNumber}`} disabled={remove.isPending} onClick={() => remove.mutate({ stopId: stop.id })}><Trash2 className="h-4 w-4 text-destructive" /></Button>}
          </div>
        </CardContent></Card>;
      }) : <Card className="gap-0 border-dashed border-border bg-card py-0 shadow-none"><CardContent className="p-8 text-center text-sm text-muted-foreground">Aucune facture sur cette tournée.{data.canPlan ? " Cliquez sur « Ajouter des factures »." : ""}</CardContent></Card>}
    </div>
    {data.loading.length > 0 && <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-2 p-5"><h2 className="font-semibold text-foreground">Chargement du véhicule</h2><div className="divide-y divide-border rounded-xl border border-border">{data.loading.map(line => <div key={line.productId} className="flex justify-between gap-3 px-4 py-2 text-sm"><span>{line.name} <span className="text-xs text-muted-foreground">{line.reference}</span></span><span className="font-semibold">{formatQuantity(line.quantity)}</span></div>)}</div></CardContent></Card>}
    {adding && <AddStopsDialog run={run} existing={stops.map(stop => stop.saleId)} onClose={() => setAdding(false)} onDone={refresh} />}
    {editing && <RunDialog run={run} onClose={() => setEditing(false)} onSaved={() => void refresh()} />}
    {finishing && <FinishDialog data={data} onClose={() => setFinishing(false)} onDone={refresh} />}
    {outcome && <OutcomeDialog stop={outcome.stop} kind={outcome.kind} onClose={() => setOutcome(null)} onDone={refresh} />}
    <CheckoutSheet open={Boolean(checkout)} deliveryRunId={run.id} onOpenChange={open => { if (!open) { setCheckout(null); void refresh(); } }} sale={checkout?.sale ?? null} agents={(agentList ?? []) as never} settings={identity as never} onComplete={() => { const stop = checkout?.stop; setCheckout(null); void refresh().then(() => { if (stop) setOutcome({ stop: { ...stop, saleStatus: "paid" }, kind: "delivered" }); }); }} />
  </div>;
}

function OutcomeDialog({ stop, kind, onClose, onDone }: { stop: Stop; kind: "delivered" | "failed"; onClose: () => void; onDone: () => Promise<unknown> }) {
  const [receiverName, setReceiverName] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const mark = trpc.deliveryRuns.markStop.useMutation({ onSuccess: async () => { await onDone(); toast.success(kind === "delivered" ? "Livraison enregistrée." : "Arrêt marqué « non livré » : la marchandise revient au dépôt."); onClose(); }, onError: error => toast.error(error.message) });
  const reasons = ["Client absent", "Boutique fermée", "Client a refusé", "Pas d’argent", "Adresse introuvable", "Plus de temps"];
  return <Dialog open onOpenChange={value => { if (!value) onClose(); }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>{kind === "delivered" ? "Livraison effectuée" : "Livraison impossible"}</DialogTitle><DialogDescription>{stop.customerName} · {stop.invoiceNumber}</DialogDescription></DialogHeader>
      {kind === "delivered" ? <div><Label htmlFor="receiver" className="text-xs text-muted-foreground">Reçu par</Label><Input id="receiver" value={receiverName} maxLength={160} onChange={event => setReceiverName(event.target.value)} placeholder="Nom de la personne qui a réceptionné" /></div>
        : <div className="space-y-2"><Label className="text-xs text-muted-foreground">Motif</Label><div className="flex flex-wrap gap-2">{reasons.map(item => <Button key={item} type="button" size="sm" variant={reason === item ? "default" : "outline"} onClick={() => setReason(item)}>{item}</Button>)}</div><Input aria-label="Autre motif" value={reason} maxLength={300} onChange={event => setReason(event.target.value)} placeholder="Autre motif" /></div>}
      <div><Label htmlFor="stop-note" className="text-xs text-muted-foreground">Remarque</Label><Input id="stop-note" value={note} maxLength={300} onChange={event => setNote(event.target.value)} placeholder={kind === "delivered" ? "Ex. 1 sac abîmé, à reprendre" : "Ex. repasser demain matin"} /></div>
      <DialogFooter><Button variant="outline" onClick={onClose}>Retour</Button><Button variant={kind === "failed" ? "destructive" : "default"} disabled={mark.isPending || (kind === "failed" && !reason.trim())} onClick={() => mark.mutate({ stopId: stop.id, outcome: kind, receiverName: receiverName.trim() || null, failureReason: reason.trim() || null, note: note.trim() || null })}>{kind === "delivered" ? "Confirmer la livraison" : "Marquer non livré"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function AddStopsDialog({ run, existing, onClose, onDone }: { run: RunData["run"]; existing: number[]; onClose: () => void; onDone: () => Promise<unknown> }) {
  const { data: candidates = [], isLoading } = trpc.deliveryRuns.candidates.useQuery({ warehouseId: run.warehouseId });
  const [chosen, setChosen] = useState<number[]>([]);
  const [all, setAll] = useState(false);
  const [search, setSearch] = useState("");
  const add = trpc.deliveryRuns.addStops.useMutation({ onSuccess: async result => { await onDone(); toast.success(`${result.added} facture(s) ajoutée(s).`); onClose(); }, onError: error => toast.error(error.message) });
  const rows = useMemo(() => candidates.filter(row => !existing.includes(row.id) && (all || row.suggested || row.status === "draft") && (!search.trim() || `${row.invoiceNumber} ${row.customerName}`.toLowerCase().includes(search.trim().toLowerCase()))), [candidates, existing, all, search]);
  return <Dialog open onOpenChange={value => { if (!value) onClose(); }}>
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
      <DialogHeader><DialogTitle>Ajouter des factures à livrer</DialogTitle><DialogDescription>Factures de l’entrepôt de départ qui ne sont ni sur une autre tournée ni déjà livrées. Une facture non encaissée sera encaissée chez le client.</DialogDescription></DialogHeader>
      <Input aria-label="Rechercher une facture" value={search} onChange={event => setSearch(event.target.value)} placeholder="Numéro ou client" />
      <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" className="h-4 w-4 accent-primary" checked={all} onChange={event => setAll(event.target.checked)} />Afficher aussi les factures déjà payées sans adresse de livraison</label>
      {isLoading ? <p className="text-sm text-muted-foreground">Chargement…</p> : rows.length ? <div className="max-h-[50vh] divide-y divide-border overflow-y-auto rounded-xl border border-border">{rows.map(row => <label key={row.id} className="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm hover:bg-accent/40">
        <input type="checkbox" className="h-4 w-4 accent-primary" checked={chosen.includes(row.id)} onChange={event => setChosen(event.target.checked ? [...chosen, row.id] : chosen.filter(id => id !== row.id))} />
        <span className="min-w-0 flex-1"><span className="font-medium text-foreground">{row.customerName}</span><span className="block text-xs text-muted-foreground">{row.invoiceNumber}{row.deliveryNoteNumber ? ` · ${row.deliveryNoteNumber}` : ""} · {new Date(row.createdAt).toLocaleDateString("fr-FR")}{row.deliveryAddress || row.customerAddress ? ` · ${row.deliveryAddress || row.customerAddress}` : ""}</span></span>
        <span className="shrink-0 text-right"><span className="font-semibold">{formatCurrency(row.totalCents - (row.returnedCents ?? 0))}</span><span className="block text-xs text-muted-foreground">{row.status === "draft" ? "à encaisser" : row.balanceCents ? `reste ${formatCurrency(row.balanceCents)}` : "payée"}</span></span>
      </label>)}</div> : <p className="py-6 text-center text-sm text-muted-foreground">Aucune facture à livrer depuis cet entrepôt.</p>}
      <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button disabled={!chosen.length || add.isPending} onClick={() => add.mutate({ id: run.id, saleIds: chosen })}>Ajouter {chosen.length || ""}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function FinishDialog({ data, onClose, onDone }: { data: RunData; onClose: () => void; onDone: () => Promise<unknown> }) {
  const [handed, setHanded] = useState(String((data.expectedCashCents ?? 0) / 100));
  const [note, setNote] = useState("");
  const finish = trpc.deliveryRuns.finish.useMutation({ onSuccess: async result => { await onDone(); toast.success(result.cashDifferenceCents ? `Tournée clôturée avec un écart de ${formatCurrency(result.cashDifferenceCents)}.` : "Tournée clôturée : la caisse est juste."); onClose(); }, onError: error => toast.error(error.message) });
  const cents = toCents(handed);
  const difference = Number.isNaN(cents) ? 0 : cents - data.expectedCashCents;
  const pending = data.stops.filter(stop => stop.status === "pending").length;
  return <Dialog open onOpenChange={value => { if (!value) onClose(); }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle><RotateCcw className="mr-2 inline h-5 w-5 text-primary" />Retour de tournée</DialogTitle><DialogDescription>Comptez les espèces remises par le livreur. Les factures non livrées redeviennent disponibles pour une autre tournée ; leur stock n’est jamais sorti.</DialogDescription></DialogHeader>
      {pending > 0 && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{pending} arrêt(s) sans résultat : marquez-les « livré » ou « non livré » avant de clôturer.</p>}
      <div className="space-y-1 rounded-xl border border-border p-3 text-sm">{Object.entries(data.collected).length ? Object.entries(data.collected).map(([method, amount]) => <p key={method} className="flex justify-between"><span className="text-muted-foreground">{METHOD_LABELS[method] ?? method}</span><span className="font-medium">{formatCurrency(amount)}</span></p>) : <p className="text-muted-foreground">Aucun encaissement pendant la tournée.</p>}<p className="flex justify-between border-t border-border pt-1 font-semibold"><span>Espèces attendues</span><span>{formatCurrency(data.expectedCashCents)}</span></p></div>
      <div><Label htmlFor="handed" className="text-xs text-muted-foreground">Espèces remises ({currencyLabel()})</Label><Input id="handed" inputMode="decimal" value={handed} onChange={event => setHanded(event.target.value)} /></div>
      {difference !== 0 && <p className="text-sm font-medium text-destructive">Écart : {difference > 0 ? "+" : ""}{formatCurrency(difference)} ({difference < 0 ? "manquant" : "en trop"})</p>}
      <div><Label htmlFor="finish-note" className="text-xs text-muted-foreground">Remarque{difference !== 0 ? " (obligatoire en cas d’écart)" : ""}</Label><Input id="finish-note" value={note} maxLength={500} onChange={event => setNote(event.target.value)} /></div>
      <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button disabled={pending > 0 || Number.isNaN(cents) || (difference !== 0 && !note.trim()) || finish.isPending} onClick={() => finish.mutate({ id: data.run.id, handedCashCents: cents, note: note.trim() || null })}>Clôturer la tournée</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
