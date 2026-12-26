import { SearchableSelect } from "@/components/SearchableSelect";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { formatCurrency, currencyLabel } from "@/lib/format";
import { createOperationId } from "@/lib/operationId";
import { trpc } from "@/lib/trpc";
import { CONTAINER_PAYMENT_LABELS, CONTAINER_PAYMENT_METHODS, type ContainerPaymentMethod } from "@shared/containers";
import { Package } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

export type ContainerOperation = "customer" | "supplier" | "adjustment" | "opening";
export type ContainerParty = { partyType: "customer" | "counter" | "supplier" | "internal"; customerId?: number | null; supplierId?: number | null; name?: string };
type Line = { returned: string; lost: string; deposit: string; depositTouched: boolean; quantity: string };
type DepositMode = "in" | "out";

const toInt = (value: string) => { const parsed = Number(value.replace(/\s/g, "")); return Number.isFinite(parsed) ? Math.trunc(parsed) : 0; };
const toCents = (value: string) => Math.round(toInt(value) * 100);
const blankLine = (): Line => ({ returned: "", lost: "", deposit: "", depositTouched: false, quantity: "" });

const TITLES: Record<ContainerOperation, string> = { customer: "Emballages du client", supplier: "Emballages du fournisseur", adjustment: "Ajuster le stock de vides", opening: "Solde d’ouverture des emballages" };

/**
 * Opération sur les emballages consignés : vides rendus et consigne (client, comptoir), vides remis et consigne
 * (fournisseur), ajustement du stock de vides, solde d'ouverture. Avec `saleId`, ne propose que les emballages de la vente.
 */
export function ContainerOperationDialog({ open, onOpenChange, operation, party: initialParty, saleId, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; operation: ContainerOperation; party?: ContainerParty; saleId?: number; onDone?: () => void }) {
  const utils = trpc.useUtils();
  const { activeWarehouseId, warehouses } = useActiveWarehouse();
  const [party, setParty] = useState<ContainerParty>(initialParty ?? { partyType: operation === "supplier" ? "supplier" : operation === "adjustment" ? "internal" : "counter" });
  const [warehouseId, setWarehouseId] = useState<number | null>(activeWarehouseId);
  const [lines, setLines] = useState<Record<number, Line>>({});
  const [method, setMethod] = useState<ContainerPaymentMethod>("cash");
  const [note, setNote] = useState("");
  const operationId = useRef(createOperationId("cnt"));
  useEffect(() => { if (open) { setParty(initialParty ?? { partyType: operation === "supplier" ? "supplier" : operation === "adjustment" ? "internal" : "counter" }); setLines({}); setNote(""); setWarehouseId(activeWarehouseId); operationId.current = createOperationId("cnt"); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickParty = !initialParty && (operation === "customer" || operation === "supplier" || operation === "opening");
  const { data: containers = [] } = trpc.containers.list.useQuery(undefined, { enabled: open });
  const { data: customerList = [] } = trpc.commerce.customers.list.useQuery(undefined, { enabled: open && pickParty && operation !== "supplier" });
  const { data: supplierList = [] } = trpc.suppliers.list.useQuery(undefined, { enabled: open && pickParty && (operation === "supplier" || operation === "opening") });
  const partyReady = party.partyType === "counter" || party.partyType === "internal" || Boolean(party.customerId || party.supplierId);
  const partyQuery = party.partyType === "customer" ? { partyType: "customer" as const, customerId: party.customerId! } : party.partyType === "supplier" ? { partyType: "supplier" as const, supplierId: party.supplierId! } : { partyType: "counter" as const };
  const { data: partyData } = trpc.containers.party.useQuery(partyQuery, { enabled: open && partyReady && party.partyType !== "internal" });
  const { data: saleData } = trpc.containers.sale.useQuery({ saleId: saleId ?? 0 }, { enabled: open && Boolean(saleId) });
  const { data: overview } = trpc.containers.overview.useQuery(undefined, { enabled: open && (operation === "supplier" || operation === "adjustment"), retry: false });

  const balanceOf = (containerId: number) => partyData?.balances.find(row => row.containerId === containerId);
  const saleLine = (containerId: number) => saleData?.lines.find(row => row.containerId === containerId);
  const emptiesOf = (containerId: number) => overview?.empties.find(row => row.containerId === containerId && row.warehouseId === warehouseId)?.quantity ?? 0;
  const shown = useMemo(() => {
    if (saleId) return containers.filter(container => saleData?.lines.some(line => line.containerId === container.id));
    return containers.filter(container => container.active || balanceOf(container.id));
  }, [containers, saleData, partyData, saleId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Consigne proposée : vente → emballages non rendus ; retour → remboursement de la consigne détenue. */
  const suggestedDeposit = (containerId: number, line: Line): { mode: DepositMode; cents: number } => {
    const container = containers.find(row => row.id === containerId);
    const unit = container?.depositCents ?? 0;
    const returned = toInt(line.returned); const lost = toInt(line.lost);
    if (operation === "supplier") {
      const balance = balanceOf(containerId);
      return { mode: returned ? "in" : "out", cents: Math.min(returned, balance?.coveredUnits ?? 0) * unit };
    }
    const sale = saleLine(containerId);
    if (sale) return { mode: "in", cents: Math.max(0, sale.open - returned - lost) * unit };
    const balance = balanceOf(containerId);
    return { mode: returned ? "out" : "in", cents: Math.min(returned, balance?.coveredUnits ?? 0) * unit };
  };
  const lineOf = (id: number) => lines[id] ?? blankLine();
  const setLine = (id: number, patch: Partial<Line>) => setLines(current => ({ ...current, [id]: { ...lineOf(id), ...patch } }));
  // Montant signé envoyé au serveur : + reçu par l'entreprise, − versé ou remboursé.
  const depositState = (id: number) => {
    const line = lineOf(id);
    const suggestion = suggestedDeposit(id, line);
    const mode: DepositMode = suggestion.mode;
    const cents = line.depositTouched ? toCents(line.deposit.replace("-", "")) : suggestion.cents;
    return { mode, cents };
  };
  const [modes, setModes] = useState<Record<number, DepositMode>>({});
  const modeOf = (id: number) => modes[id] ?? depositState(id).mode;
  const signed = (id: number) => { const { cents } = depositState(id); return modeOf(id) === "in" ? cents : -cents; };

  const record = trpc.containers.record.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.containers.invalidate(), utils.accounting.invalidate()]);
      toast.success("Emballages enregistrés.");
      onOpenChange(false); onDone?.();
    },
    onError: error => toast.error(error.message),
  });
  const payload = shown.map(container => {
    const line = lineOf(container.id);
    if (operation === "adjustment" || operation === "opening") return { containerId: container.id, quantity: toInt(line.quantity), depositCents: operation === "opening" ? toCents(line.deposit) : 0, returned: 0, lost: 0 };
    return { containerId: container.id, returned: Math.max(0, toInt(line.returned)), lost: operation === "customer" ? Math.max(0, toInt(line.lost)) : 0, depositCents: signed(container.id), quantity: 0 };
  }).filter(line => line.returned || line.lost || line.depositCents || line.quantity);
  const hasMoney = payload.some(line => line.depositCents) && operation !== "opening";
  const submit = () => {
    if (!warehouseId) return toast.error("Choisissez l’entrepôt.");
    if (!partyReady) return toast.error(party.partyType === "supplier" ? "Choisissez le fournisseur." : "Choisissez le client.");
    if (!payload.length) return toast.error("Saisissez au moins une quantité ou un montant.");
    record.mutate({ operationId: operationId.current, operation, partyType: party.partyType, customerId: party.customerId ?? null, supplierId: party.supplierId ?? null, warehouseId, saleId: saleId ?? null, method: hasMoney ? method : null, note: note.trim() || null, lines: payload });
  };
  const counterOpen = party.partyType === "counter" && shown.some(container => { const sale = saleLine(container.id); return sale && sale.open - toInt(lineOf(container.id).returned) - toInt(lineOf(container.id).lost) > 0 && modeOf(container.id) === "in" && depositState(container.id).cents === 0; });

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Package className="h-5 w-5 text-primary" />{saleData ? `Emballages de ${saleData.sale.invoiceNumber}` : TITLES[operation]}</DialogTitle>
        <DialogDescription>{operation === "customer" ? "Vides rendus par le client et consigne encaissée ou remboursée. La consigne n’est pas un chiffre d’affaires : elle se rend au retour des emballages." : operation === "supplier" ? "Vides remis au fournisseur ou au livreur, et consigne versée ou remboursée." : operation === "adjustment" ? "Corrige le stock de vides : casse, achat d’emballages neufs, inventaire." : "Emballages et consigne en compte avant l’utilisation de l’application. Aucun mouvement de caisse."}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        {pickParty && <div className="grid gap-2">
          {operation === "opening" && <div role="radiogroup" aria-label="Tiers" className="flex gap-2">{(["customer", "supplier"] as const).map(type => <button key={type} type="button" role="radio" aria-checked={party.partyType === type} onClick={() => setParty({ partyType: type })} className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${party.partyType === type ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>{type === "customer" ? "Client" : "Fournisseur"}</button>)}</div>}
          {operation === "customer" && <div role="radiogroup" aria-label="Client" className="flex gap-2">{(["counter", "customer"] as const).map(type => <button key={type} type="button" role="radio" aria-checked={party.partyType === type} onClick={() => setParty({ partyType: type })} className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${party.partyType === type ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>{type === "counter" ? "Client au comptoir" : "Client enregistré"}</button>)}</div>}
          {party.partyType === "customer" && <SearchableSelect ariaLabel="Client" value={party.customerId ? String(party.customerId) : ""} onValueChange={value => setParty({ partyType: "customer", customerId: Number(value) })} placeholder="Choisir le client" searchPlaceholder="Nom ou téléphone" options={customerList.map(item => ({ value: String(item.id), label: item.name, hint: item.phone ?? null, keywords: [item.phone] }))} />}
          {party.partyType === "supplier" && <SearchableSelect ariaLabel="Fournisseur" value={party.supplierId ? String(party.supplierId) : ""} onValueChange={value => setParty({ partyType: "supplier", supplierId: Number(value) })} placeholder="Choisir le fournisseur" searchPlaceholder="Nom du fournisseur" options={supplierList.map(item => ({ value: String(item.id), label: item.name, hint: item.phone ?? null, keywords: [item.phone] }))} />}
        </div>}
        {!pickParty && party.name && <p className="text-sm font-semibold text-foreground">{party.name}</p>}
        {warehouses.length > 1 && operation !== "opening" && <div><Label htmlFor="container-warehouse" className="text-xs text-muted-foreground">Entrepôt</Label><select id="container-warehouse" value={warehouseId ?? ""} onChange={event => setWarehouseId(Number(event.target.value))} className="mt-1 h-9 w-full rounded-md border border-border bg-card px-3 text-sm">{warehouses.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>}
        {!shown.length ? <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">{containers.length ? "Aucun emballage à régler." : "Créez d’abord les emballages dans Consignes."}</p> : shown.map(container => {
          const line = lineOf(container.id);
          const balance = balanceOf(container.id);
          const sale = saleLine(container.id);
          const id = `container-${container.id}`;
          const deposit = depositState(container.id);
          return <fieldset key={container.id} className="grid gap-3 rounded-xl border border-border p-3">
            <legend className="px-1 text-sm font-semibold text-foreground">{container.name} <span className="font-normal text-muted-foreground">· consigne {formatCurrency(container.depositCents)}</span></legend>
            <p className="text-xs text-muted-foreground">
              {sale ? `Remis avec la vente : ${sale.given}${sale.returned ? ` · déjà rendus : ${sale.returned}` : ""}${sale.covered ? ` · couverts par la consigne : ${sale.covered}` : ""} · à régler : ${sale.open}`
                : operation === "supplier" ? `Dus à ce fournisseur : ${Math.max(0, -(balance?.balance ?? 0))}${balance?.depositHeldCents ? ` · consigne versée : ${formatCurrency(-balance.depositHeldCents)}` : ""} · vides en stock : ${emptiesOf(container.id)}`
                : operation === "adjustment" ? `Vides en stock : ${emptiesOf(container.id)}`
                : balance ? <BalanceText row={balance} supplier={false} /> : "Aucun emballage en compte."}
            </p>
            {operation === "adjustment" ? <div className="max-w-[220px]"><Label htmlFor={`${id}-qty`} className="text-xs text-muted-foreground">Écart (+ ajout, − retrait)</Label><Input id={`${id}-qty`} inputMode="numeric" value={line.quantity} onChange={event => setLine(container.id, { quantity: event.target.value.replace(/[^\d-]/g, "") })} placeholder="ex. -3" className="mt-1" /></div>
              : operation === "opening" ? <div className="grid gap-3 sm:grid-cols-2">
                <div><Label htmlFor={`${id}-qty`} className="text-xs text-muted-foreground">{party.partyType === "supplier" ? "Emballages dus au fournisseur" : "Emballages chez le client"}</Label><Input id={`${id}-qty`} inputMode="numeric" value={line.quantity} onChange={event => setLine(container.id, { quantity: event.target.value.replace(/\D/g, "") })} className="mt-1" /></div>
                <div><Label htmlFor={`${id}-deposit`} className="text-xs text-muted-foreground">{party.partyType === "supplier" ? `Consigne déjà versée (${currencyLabel()})` : `Consigne déjà payée par le client (${currencyLabel()})`}</Label><Input id={`${id}-deposit`} inputMode="numeric" value={line.deposit} onChange={event => setLine(container.id, { deposit: event.target.value.replace(/\D/g, ""), depositTouched: true })} className="mt-1" /></div>
              </div>
              : <div className="grid gap-3 sm:grid-cols-2">
                <div><Label htmlFor={`${id}-returned`} className="text-xs text-muted-foreground">{operation === "supplier" ? "Vides remis" : "Vides rendus"}</Label><Input id={`${id}-returned`} inputMode="numeric" value={line.returned} onChange={event => setLine(container.id, { returned: event.target.value.replace(/\D/g, "") })} placeholder="0" className="mt-1" /></div>
                {operation === "customer" && <div><Label htmlFor={`${id}-lost`} className="text-xs text-muted-foreground">Perdus ou cassés</Label><Input id={`${id}-lost`} inputMode="numeric" value={line.lost} onChange={event => setLine(container.id, { lost: event.target.value.replace(/\D/g, "") })} placeholder="0" className="mt-1" /></div>}
                <div className={operation === "customer" ? "sm:col-span-2" : ""}>
                  <Label htmlFor={`${id}-deposit`} className="text-xs text-muted-foreground">Consigne ({currencyLabel()})</Label>
                  <div className="mt-1 flex gap-1">
                    <select aria-label={`Sens de la consigne ${container.name}`} value={modeOf(container.id)} onChange={event => setModes(current => ({ ...current, [container.id]: event.target.value as DepositMode }))} className="h-9 w-[130px] shrink-0 rounded-md border border-border bg-card px-2 text-sm">
                      {operation === "supplier" ? <><option value="out">Versée</option><option value="in">Remboursée</option></> : <><option value="in">Encaissée</option><option value="out">Remboursée</option></>}
                    </select>
                    <Input id={`${id}-deposit`} inputMode="numeric" value={line.depositTouched ? line.deposit : deposit.cents ? String(deposit.cents / 100) : ""} onChange={event => setLine(container.id, { deposit: event.target.value.replace(/\D/g, ""), depositTouched: true })} placeholder="0" />
                  </div>
                </div>
              </div>}
          </fieldset>;
        })}
        {counterOpen && <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning">Client au comptoir : récupérez les vides ou encaissez la consigne. Sinon les emballages restent « non réglés » au comptoir.</p>}
        {hasMoney && <div><Label htmlFor="container-method" className="text-xs text-muted-foreground">Moyen de paiement de la consigne</Label><select id="container-method" value={method} onChange={event => setMethod(event.target.value as ContainerPaymentMethod)} className="mt-1 h-9 w-full rounded-md border border-border bg-card px-3 text-sm">{CONTAINER_PAYMENT_METHODS.map(item => <option key={item} value={item}>{CONTAINER_PAYMENT_LABELS[item]}</option>)}</select></div>}
        <div><Label htmlFor="container-note" className="text-xs text-muted-foreground">{operation === "adjustment" ? "Motif *" : "Note"}</Label><Input id="container-note" maxLength={300} value={note} onChange={event => setNote(event.target.value)} placeholder={operation === "adjustment" ? "Casse, achat de casiers neufs, inventaire…" : ""} className="mt-1" /></div>
      </div>
      <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>{saleId ? "Plus tard" : "Annuler"}</Button><Button disabled={record.isPending || !shown.length} onClick={submit}>Enregistrer</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

/** Soldes d'emballages d'un client ou d'un fournisseur (fiche), avec les actions courantes. */
export function ContainerBalanceCard({ party }: { party: ContainerParty & { partyType: "customer" | "supplier" } }) {
  const { data: settings } = trpc.containers.settings.useQuery();
  const { data: containers = [] } = trpc.containers.list.useQuery(undefined, { enabled: Boolean(settings?.enabled) });
  const query = party.partyType === "customer" ? { partyType: "customer" as const, customerId: party.customerId! } : { partyType: "supplier" as const, supplierId: party.supplierId! };
  const { data } = trpc.containers.party.useQuery(query, { enabled: Boolean(settings?.enabled) });
  const [dialog, setDialog] = useState<ContainerOperation | null>(null);
  if (!settings?.enabled || !containers.length) return null;
  const nameOf = (id: number) => containers.find(row => row.id === id)?.name ?? "Emballage";
  const supplier = party.partyType === "supplier";
  return <div className="rounded-xl border border-border bg-card p-5">
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
      <div><h2 className="flex items-center gap-2 text-base font-semibold text-foreground"><Package className="h-4 w-4 text-primary" />Emballages consignés</h2><p className="text-sm text-muted-foreground">{supplier ? "Emballages reçus de ce fournisseur et consigne versée." : "Emballages chez ce client et consigne qu’il a payée."}</p></div>
      <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => setDialog(supplier ? "supplier" : "customer")}>{supplier ? "Rendre des vides" : "Retour d’emballages"}</Button><Button size="sm" variant="outline" onClick={() => setDialog("opening")}>Solde d’ouverture</Button></div>
    </div>
    {data?.balances.length ? <ul className="mt-3 divide-y divide-border rounded-lg border border-border">{data.balances.map(row => <li key={row.containerId} className="flex flex-col gap-0.5 px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between">
      <span className="font-medium text-foreground">{nameOf(row.containerId)}</span>
      <span className="text-muted-foreground"><BalanceText row={row} supplier={supplier} /></span>
    </li>)}</ul> : <p className="mt-3 text-sm text-faint">Aucun emballage en compte.</p>}
    <ContainerOperationDialog open={Boolean(dialog)} onOpenChange={open => { if (!open) setDialog(null); }} operation={dialog ?? "customer"} party={party} />
  </div>;
}

/** Emballages d'une vente (fiche facture ou ticket) : remis, rendus, consigne, reste à régler. */
export function SaleContainersCard({ saleId, customerId, customerName }: { saleId: number; customerId: number | null; customerName?: string | null }) {
  const { data: settings } = trpc.containers.settings.useQuery();
  const { data } = trpc.containers.sale.useQuery({ saleId }, { enabled: Boolean(settings?.enabled) });
  const [open, setOpen] = useState(false);
  if (!settings?.enabled || !data?.lines.length) return null;
  const pending = data.lines.some(line => line.open > 0);
  return <div className="rounded-xl border border-border bg-card p-5">
    <div className="flex items-start justify-between gap-3">
      <div><h2 className="flex items-center gap-2 text-base font-semibold text-foreground"><Package className="h-4 w-4 text-primary" />Emballages consignés</h2><p className="text-sm text-muted-foreground">{pending ? "Des emballages restent à rendre ou à couvrir par une consigne." : "Emballages réglés."}</p></div>
      <Button size="sm" variant={pending ? "default" : "outline"} onClick={() => setOpen(true)}>Régler les emballages</Button>
    </div>
    <ul className="mt-3 divide-y divide-border rounded-lg border border-border">{data.lines.map(line => <li key={line.containerId} className="flex flex-col gap-0.5 px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between">
      <span className="font-medium text-foreground">{line.name}</span>
      <span className="text-muted-foreground">{line.given} remis · {line.returned} rendu(s){line.lost ? ` · ${line.lost} perdu(s)` : ""}{line.depositHeldCents ? ` · consigne ${formatCurrency(line.depositHeldCents)}` : ""}{line.open ? <span className="ml-1 font-semibold text-warning">· {line.open} à régler</span> : null}</span>
    </li>)}</ul>
    <ContainerOperationDialog open={open} onOpenChange={setOpen} operation="customer" saleId={saleId} party={customerId ? { partyType: "customer", customerId, name: customerName ?? undefined } : { partyType: "counter", name: "Client au comptoir" }} />
  </div>;
}

/**
 * Après un encaissement : si la vente a remis des emballages consignés, ouvre aussitôt leur règlement
 * (vides rendus, consigne). Sans emballage, ne fait rien.
 */
export function SaleContainersPrompt({ saleId, onClose }: { saleId: number | null; onClose: () => void }) {
  const { data: settings } = trpc.containers.settings.useQuery();
  const { data } = trpc.containers.sale.useQuery({ saleId: saleId ?? 0 }, { enabled: Boolean(settings?.enabled && saleId) });
  const loaded = Boolean(saleId && data?.sale.id === saleId);
  const pending = loaded && Boolean(data?.lines.some(line => line.open > 0));
  useEffect(() => { if (saleId && (settings && !settings.enabled || (loaded && !pending))) onClose(); }, [saleId, settings, loaded, pending]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!saleId || !pending || !data) return null;
  return <ContainerOperationDialog open onOpenChange={open => { if (!open) onClose(); }} operation="customer" saleId={saleId} party={data.sale.customerId ? { partyType: "customer", customerId: data.sale.customerId } : { partyType: "counter", name: "Client au comptoir" }} />;
}

/** « 4 en compte · consigne 6 000 F · 2 à réclamer », ou l'inverse quand l'entreprise doit des emballages. */
export function BalanceText({ row, supplier }: { row: { balance: number; depositHeldCents: number; uncoveredUnits: number }; supplier: boolean }) {
  // Client à solde négatif : il a rapporté plus d'emballages qu'il n'en avait (marchandise retournée) ; l'entreprise lui en doit.
  const owedByCompany = supplier ? row.balance < 0 : row.balance < 0;
  const count = Math.abs(row.balance);
  const main = supplier ? (row.balance < 0 ? `${count} dû(s) au fournisseur` : `${count} d’avance chez le fournisseur`) : row.balance < 0 ? `${count} dû(s) au client` : `${count} en compte`;
  return <>{main}{row.depositHeldCents ? ` · consigne ${formatCurrency(Math.abs(row.depositHeldCents))}` : ""}{row.uncoveredUnits && (supplier ? owedByCompany : !owedByCompany) ? <span className="ml-1 font-semibold text-warning">· {row.uncoveredUnits} {supplier ? "à rendre" : "à réclamer"}</span> : null}</>;
}
