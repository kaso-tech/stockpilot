import { BalanceText, ContainerOperationDialog, type ContainerOperation } from "@/components/ContainerOperationDialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/_core/hooks/useAuth";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency, currencyLabel } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { CONTAINER_KIND_LABELS, CONTAINER_PAYMENT_LABELS, type ContainerMovementKind, type ContainerPaymentMethod } from "@shared/containers";
import { can } from "@shared/permissions";
import { ArrowLeftRight, Edit3, FileDown, Package, Plus, SlidersHorizontal, Trash2, Truck } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";

const pad = (value: number) => String(value).padStart(2, "0");
const localDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const dateTime = (value: Date | string) => new Date(value).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Emballages consignés : soldes des clients et fournisseurs, vides en stock, journal et types d'emballages. */
export default function Containers() {
  const { user } = useAuth();
  const canSell = can(user?.role, "sales.create", user?.permissions);
  const canBuy = can(user?.role, "purchasing.manage", user?.permissions);
  const canAdjust = can(user?.role, "stock.adjust", user?.permissions);
  const canCatalog = can(user?.role, "catalog.manage", user?.permissions);
  const { data: overview } = trpc.containers.overview.useQuery();
  const [dialog, setDialog] = useState<ContainerOperation | null>(null);
  const containers = overview?.containers ?? [];
  const nameOf = (id: number) => containers.find(row => row.id === id)?.name ?? "Emballage";
  const customers = (overview?.parties ?? []).filter(party => party.partyType !== "supplier");
  const suppliers = (overview?.parties ?? []).filter(party => party.partyType === "supplier");
  const toClaim = customers.reduce((sum, party) => sum + party.balances.reduce((total, row) => total + (row.balance > 0 ? row.uncoveredUnits : 0), 0), 0);
  const depositHeld = customers.reduce((sum, party) => sum + party.balances.reduce((total, row) => total + Math.max(0, row.depositHeldCents), 0), 0);
  const toReturn = suppliers.reduce((sum, party) => sum + party.balances.reduce((total, row) => total + (row.balance < 0 ? row.uncoveredUnits : 0), 0), 0);
  const empties = (overview?.empties ?? []).reduce((sum, row) => sum + row.quantity, 0);
  return <div className="mx-auto max-w-5xl space-y-6">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary"><Package className="h-5 w-5" /></span><div><h1 className="text-[22px] font-bold tracking-tight text-foreground">Consignes</h1><p className="text-sm text-muted-foreground">Casiers, bouteilles, bouteilles de gaz : emballages chez les clients, dus aux fournisseurs et vides en stock.</p></div></div>
      <div className="flex flex-wrap gap-2">
        {canSell && <Button size="sm" onClick={() => setDialog("customer")}><ArrowLeftRight className="mr-1.5 h-4 w-4" />Retour d’emballages</Button>}
        {canBuy && <Button size="sm" variant="outline" onClick={() => setDialog("supplier")}><Truck className="mr-1.5 h-4 w-4" />Fournisseur</Button>}
        {canAdjust && <Button size="sm" variant="outline" onClick={() => setDialog("adjustment")}><SlidersHorizontal className="mr-1.5 h-4 w-4" />Ajuster les vides</Button>}
      </div>
    </header>
    <div className="grid gap-3 sm:grid-cols-4">
      {[["À réclamer aux clients", toClaim.toLocaleString("fr-FR"), toClaim ? "text-warning" : "text-foreground"], ["Consigne détenue", formatCurrency(depositHeld), "text-foreground"], ["À rendre aux fournisseurs", toReturn.toLocaleString("fr-FR"), toReturn ? "text-warning" : "text-foreground"], ["Vides en stock", empties.toLocaleString("fr-FR"), "text-foreground"]].map(([label, value, tone]) => <Card key={label} className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="p-4"><p className="text-xs text-muted-foreground">{label}</p><p className={`mt-1 text-xl font-bold ${tone}`}>{value}</p></CardContent></Card>)}
    </div>
    <Tabs key={overview ? "ready" : "loading"} defaultValue={overview && !containers.length ? "types" : "balances"}>
      <TabsList className="flex w-full flex-wrap justify-start"><TabsTrigger value="balances">Soldes</TabsTrigger><TabsTrigger value="empties">Vides en stock</TabsTrigger><TabsTrigger value="journal">Journal</TabsTrigger><TabsTrigger value="types">Emballages</TabsTrigger></TabsList>
      <TabsContent value="balances" className="mt-4 space-y-4">
        <BalanceList title="Clients" parties={customers} nameOf={nameOf} supplier={false} />
        <BalanceList title="Fournisseurs" parties={suppliers} nameOf={nameOf} supplier />
      </TabsContent>
      <TabsContent value="empties" className="mt-4"><Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="p-5">
        {overview?.empties.length ? <div className="divide-y divide-border rounded-xl border border-border">{overview.empties.map(row => <div key={`${row.warehouseId}-${row.containerId}`} className="flex items-center justify-between px-4 py-3 text-sm"><div><p className="font-medium text-foreground">{nameOf(row.containerId)}</p><p className="text-xs text-muted-foreground">{row.warehouseName}</p></div><p className={`text-lg font-bold ${row.quantity < 0 ? "text-destructive" : "text-foreground"}`}>{row.quantity.toLocaleString("fr-FR")}</p></div>)}</div>
          : <p className="py-6 text-center text-sm text-muted-foreground">Aucun vide en stock. Les vides rendus par les clients s’ajoutent ici ; ceux remis aux fournisseurs en sont retirés.</p>}
      </CardContent></Card></TabsContent>
      <TabsContent value="journal" className="mt-4"><Journal containers={containers} /></TabsContent>
      <TabsContent value="types" className="mt-4"><TypesPanel canManage={canCatalog} /></TabsContent>
    </Tabs>
    <ContainerOperationDialog open={Boolean(dialog)} onOpenChange={open => { if (!open) setDialog(null); }} operation={dialog ?? "customer"} />
  </div>;
}

type Party = { partyType: string; customerId: number | null; supplierId: number | null; name: string; phone: string | null; balances: Array<{ containerId: number; balance: number; depositHeldCents: number; coveredUnits: number; uncoveredUnits: number }> };
function BalanceList({ title, parties, nameOf, supplier }: { title: string; parties: Party[]; nameOf: (id: number) => string; supplier: boolean }) {
  const [filter, setFilter] = useState("");
  const shown = parties.filter(party => !filter.trim() || `${party.name} ${party.phone ?? ""}`.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((left, right) => right.balances.reduce((sum, row) => sum + row.uncoveredUnits, 0) - left.balances.reduce((sum, row) => sum + row.uncoveredUnits, 0));
  return <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-3 p-5">
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><h2 className="text-base font-semibold text-foreground">{title}</h2>{parties.length > 6 && <Input aria-label={`Rechercher ${title.toLowerCase()}`} value={filter} onChange={event => setFilter(event.target.value)} placeholder="Rechercher…" className="sm:w-64" />}</div>
    {shown.length ? <div className="divide-y divide-border rounded-xl border border-border">{shown.map(party => {
      const href = party.customerId ? `/clients/${party.customerId}` : party.supplierId ? `/fournisseurs/${party.supplierId}` : null;
      return <div key={`${party.partyType}-${party.customerId ?? party.supplierId ?? 0}`} className="grid gap-1 px-4 py-3 text-sm sm:grid-cols-[minmax(0,220px)_minmax(0,1fr)]">
        <div className="min-w-0">{href ? <Link href={href} className="font-medium text-primary hover:underline">{party.name}</Link> : <p className="font-medium text-foreground">{party.name}</p>}{party.phone && <p className="text-xs text-muted-foreground">{party.phone}</p>}</div>
        <ul className="space-y-0.5">{party.balances.map(row => <li key={row.containerId} className="text-muted-foreground"><span className="text-foreground">{nameOf(row.containerId)}</span> : <BalanceText row={row} supplier={supplier} /></li>)}</ul>
      </div>;
    })}</div> : <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{supplier ? "Aucun emballage dû à un fournisseur." : "Aucun emballage chez les clients."}</p>}
  </CardContent></Card>;
}

function Journal({ containers }: { containers: Array<{ id: number; name: string }> }) {
  const today = new Date();
  const [from, setFrom] = useState(localDay(new Date(today.getFullYear(), today.getMonth(), 1)));
  const [to, setTo] = useState(localDay(today));
  const [containerId, setContainerId] = useState("all");
  const valid = from <= to;
  const { data: rows = [], isLoading } = trpc.containers.movements.useQuery({ from, to, ...(containerId !== "all" ? { containerId: Number(containerId) } : {}) }, { enabled: valid });
  const party = (row: (typeof rows)[number]) => row.partyType === "customer" ? row.customerName ?? "Client" : row.partyType === "supplier" ? row.supplierName ?? "Fournisseur" : row.partyType === "counter" ? "Comptoir" : "Stock de vides";
  const lines = useMemo(() => rows.map(row => ({ ...row, label: CONTAINER_KIND_LABELS[row.kind as ContainerMovementKind], who: party(row), money: row.depositCents ? `${row.depositCents > 0 ? "+" : "−"}${formatCurrency(Math.abs(row.depositCents))}${row.method ? ` (${CONTAINER_PAYMENT_LABELS[row.method as ContainerPaymentMethod]})` : ""}` : row.retainedCents ? `${formatCurrency(row.retainedCents)} conservée` : "" })), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const exportCsv = () => downloadCsv(`consignes-${from}-${to}.csv`, ["Date", "Opération", "Emballage", "Tiers", "Quantité (solde du tiers)", "Vides en stock", "Consigne", "Référence", "Entrepôt", "Opérateur", "Note"], lines.map(line => [dateTime(line.createdAt), line.label, line.containerName, line.who, line.balanceDelta || "", line.emptyStockDelta || "", line.money, line.invoiceNumber ?? "", line.warehouseName ?? "", line.userName ?? "", line.note ?? ""]));
  return <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-4 p-5">
    <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
      <div className="grid gap-3 sm:grid-cols-3">
        <div><Label htmlFor="containers-from" className="text-xs text-muted-foreground">Du</Label><Input id="containers-from" type="date" value={from} onChange={event => setFrom(event.target.value)} className="mt-1" /></div>
        <div><Label htmlFor="containers-to" className="text-xs text-muted-foreground">Au</Label><Input id="containers-to" type="date" value={to} onChange={event => setTo(event.target.value)} className="mt-1" /></div>
        <div><Label htmlFor="containers-type" className="text-xs text-muted-foreground">Emballage</Label><select id="containers-type" value={containerId} onChange={event => setContainerId(event.target.value)} className="mt-1 h-9 w-full rounded-md border border-border bg-card px-3 text-sm"><option value="all">Tous</option>{containers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
      </div>
      <Button variant="outline" size="sm" disabled={!lines.length} onClick={exportCsv}><FileDown className="mr-1.5 h-4 w-4" />Excel (CSV)</Button>
    </div>
    {!valid ? <p className="text-sm text-destructive">La date de début doit précéder la date de fin.</p> : isLoading ? <p className="py-8 text-center text-sm text-faint">Chargement…</p> : lines.length ? <div className="divide-y divide-border rounded-xl border border-border">
      {lines.map(line => <div key={line.id} className="grid gap-1 px-4 py-3 text-sm sm:grid-cols-[150px_minmax(0,1fr)_minmax(0,1fr)]">
        <div><p className="text-xs font-semibold text-foreground">{line.label}</p><p className="text-xs text-muted-foreground">{dateTime(line.createdAt)}</p>{line.saleId && line.invoiceNumber ? <Link href={`/factures/${line.saleId}`} className="text-xs font-medium text-primary hover:underline">{line.invoiceNumber}</Link> : null}</div>
        <div className="min-w-0"><p className="font-medium text-foreground">{line.containerName}</p><p className="text-xs text-muted-foreground">{line.who}{line.warehouseName ? ` · ${line.warehouseName}` : ""}{line.userName ? ` · ${line.userName}` : ""}</p></div>
        <div className="min-w-0 text-muted-foreground">{line.balanceDelta ? <p>{line.partyType === "supplier" ? (line.balanceDelta < 0 ? `${-line.balanceDelta} reçu(s)` : `${line.balanceDelta} rendu(s)`) : line.balanceDelta > 0 ? `${line.balanceDelta} remis` : `${-line.balanceDelta} revenu(s)`}</p> : null}{line.emptyStockDelta ? <p className="text-xs">Vides : {line.emptyStockDelta > 0 ? "+" : ""}{line.emptyStockDelta}</p> : null}{line.money && <p className="text-xs">Consigne {line.money}</p>}{line.note && <p className="text-xs text-faint">{line.note}</p>}</div>
      </div>)}
    </div> : <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">Aucun mouvement d’emballage sur cette période.</p>}
  </CardContent></Card>;
}

const SUGGESTIONS = ["Casier bière (24 bouteilles)", "Casier sucrerie (24 bouteilles)", "Bouteille de gaz 6 kg", "Bouteille de gaz 12,5 kg", "Bonbonne d’eau 19 L", "Fût de bière 30 L"];
function TypesPanel({ canManage }: { canManage: boolean }) {
  const utils = trpc.useUtils();
  const { data: rows = [] } = trpc.containers.list.useQuery();
  const [form, setForm] = useState<{ id?: number; name: string; deposit: string; active: boolean } | null>(null);
  const refresh = () => Promise.all([utils.containers.invalidate(), utils.products.list.invalidate()]);
  const save = trpc.containers.saveType.useMutation({ onSuccess: async () => { await refresh(); setForm(null); toast.success("Emballage enregistré."); }, onError: error => toast.error(error.message) });
  const remove = trpc.containers.removeType.useMutation({ onSuccess: async result => { await refresh(); toast.success(result.archived ? "Emballage désactivé : son historique est conservé." : "Emballage supprimé."); }, onError: error => toast.error(error.message) });
  return <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-3 p-5">
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"><div><h2 className="text-base font-semibold text-foreground">Emballages consignés</h2><p className="text-sm text-muted-foreground">Rattachez-les ensuite aux produits (fiche produit › Emballage consigné).</p></div>{canManage && <Button size="sm" onClick={() => setForm({ name: "", deposit: "", active: true })}><Plus className="mr-1.5 h-4 w-4" />Ajouter un emballage</Button>}</div>
    {rows.length ? <div className="divide-y divide-border rounded-xl border border-border">{rows.map(row => <div key={row.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
      <div className="min-w-0"><p className="font-medium text-foreground">{row.name}{!row.active && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">Désactivé</span>}</p><p className="text-xs text-muted-foreground">Consigne {formatCurrency(row.depositCents)} · {row.productCount} produit(s)</p></div>
      {canManage && <div className="flex gap-1"><Button variant="ghost" size="sm" aria-label={`Modifier ${row.name}`} onClick={() => setForm({ id: row.id, name: row.name, deposit: String(row.depositCents / 100), active: row.active })}><Edit3 className="h-4 w-4" /></Button><Button variant="ghost" size="sm" aria-label={`Supprimer ${row.name}`} onClick={() => { if (window.confirm(`Supprimer « ${row.name} » ? S’il a déjà servi, il sera seulement désactivé.`)) remove.mutate({ id: row.id }); }}><Trash2 className="h-4 w-4 text-destructive" /></Button></div>}
    </div>)}</div> : <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Aucun emballage : ajoutez par exemple « Casier bière (24 bouteilles) » ou « Bouteille de gaz 12,5 kg ».</p>}
    <Dialog open={Boolean(form)} onOpenChange={open => { if (!open) setForm(null); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{form?.id ? "Modifier l’emballage" : "Nouvel emballage consigné"}</DialogTitle><DialogDescription>La consigne est le montant payé par le client s’il ne rend pas l’emballage ; elle lui est remboursée au retour.</DialogDescription></DialogHeader>
        {form && <div className="grid gap-3">
          <div><Label htmlFor="container-name" className="text-xs text-muted-foreground">Nom *</Label><Input id="container-name" list="container-suggestions" maxLength={120} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} className="mt-1" /><datalist id="container-suggestions">{SUGGESTIONS.map(item => <option key={item} value={item} />)}</datalist></div>
          <div><Label htmlFor="container-deposit" className="text-xs text-muted-foreground">Consigne par emballage ({currencyLabel()})</Label><Input id="container-deposit" inputMode="numeric" value={form.deposit} onChange={event => setForm({ ...form, deposit: event.target.value.replace(/\D/g, "") })} className="mt-1" placeholder="ex. 3000" /></div>
          {form.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={form.active} onChange={event => setForm({ ...form, active: event.target.checked })} />Actif</label>}
        </div>}
        <DialogFooter><Button variant="outline" onClick={() => setForm(null)}>Annuler</Button><Button disabled={save.isPending} onClick={() => { if (!form || form.name.trim().length < 2) return toast.error("Indiquez le nom de l’emballage."); save.mutate({ ...(form.id ? { id: form.id } : {}), name: form.name.trim(), depositCents: Math.round(Number(form.deposit || 0) * 100), active: form.active }); }}>Enregistrer</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </CardContent></Card>;
}
