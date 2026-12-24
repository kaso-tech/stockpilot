import { useAuth } from "@/_core/hooks/useAuth";
import { EmptyState, PageHeader, Panel, StatCard, StatGrid } from "@/components/page";
import { SearchableSelect } from "@/components/SearchableSelect";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { downloadCsv } from "@/lib/csv";
import { trpc } from "@/lib/trpc";
import { can } from "@shared/permissions";
import { SERIAL_EVENT_LABELS, SERIAL_STATUS_LABELS, type SerialStatus } from "@shared/serials";
import { ArrowLeftRight, Download, Tags, PencilLine, ScanBarcode, Search, ShieldCheck, ShieldOff } from "lucide-react";
import { useEffect, useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { toast } from "sonner";
import { Link, useLocation, useSearch } from "wouter";
import { queueLabels } from "@/lib/labels";

const STATUS_TONES: Record<SerialStatus, string> = {
  in_stock: "bg-success-soft text-success",
  in_transit: "bg-primary/10 text-primary",
  sold: "bg-muted text-foreground",
  removed: "bg-destructive-soft text-destructive",
};
const date = (value: string | Date | null | undefined) => value ? new Date(value).toLocaleDateString("fr-FR") : "—";
const isoDate = (value: string | null | undefined) => value ? value.split("-").reverse().join("/") : "—";

function StatusBadge({ status }: { status: SerialStatus }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONES[status]}`}>{SERIAL_STATUS_LABELS[status]}</span>;
}

function WarrantyBadge({ warranty, endsAt }: { warranty: "none" | "active" | "expired"; endsAt: string | null }) {
  if (warranty === "none") return <span className="text-xs text-muted-foreground">Sans garantie</span>;
  return warranty === "active"
    ? <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success"><ShieldCheck className="h-3.5 w-3.5" />Garanti jusqu’au {isoDate(endsAt)}</span>
    : <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning"><ShieldOff className="h-3.5 w-3.5" />Garantie terminée le {isoDate(endsAt)}</span>;
}

/** Numéros de série : retrouver une unité (garantie, client, facture) et suivre les unités en stock. */
export default function Serials() {
  const { user } = useAuth();
  const { warehouses } = useActiveWarehouse();
  const params = new URLSearchParams(useSearch());
  const [, setLocation] = useLocation();
  const [code, setCode] = useState(params.get("numero") ?? "");
  const [lookupCode, setLookupCode] = useState(params.get("numero") ?? "");
  const [status, setStatus] = useState<SerialStatus | "all">("in_stock");
  const [productId, setProductId] = useState(params.get("produit") ?? "all");
  const [warehouseId, setWarehouseId] = useState("all");
  const [search, setSearch] = useState("");
  const canFix = can(user?.role, "stock.adjust", user?.permissions) && user?.role !== "seller";
  const { data: summary } = trpc.serials.summary.useQuery();
  const { data: catalog = [] } = trpc.products.list.useQuery({ includeUnlisted: true });
  const serialProducts = catalog.filter(product => product.productType === "serial");
  const { data: rows = [], isLoading } = trpc.serials.list.useQuery({ status: status === "all" ? undefined : status, productId: productId === "all" ? undefined : Number(productId), warehouseId: warehouseId === "all" ? undefined : Number(warehouseId), search: search.trim() || undefined });
  const { data: found, isFetching } = trpc.serials.lookup.useQuery({ serialNumber: lookupCode }, { enabled: Boolean(lookupCode) });
  useEffect(() => { if (params.get("produit")) setStatus("all"); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const exportRows = () => downloadCsv("numeros-de-serie.csv", ["Numéro", "Produit", "Référence", "Statut", "Entrepôt", "Entré le", "Vendu le", "Facture", "Client", "Fin de garantie"], rows.map(row => [row.serialNumber, row.productName, row.productReference, SERIAL_STATUS_LABELS[row.status as SerialStatus], row.warehouseName ?? "", date(row.receivedAt), row.soldAt ? date(row.soldAt) : "", row.invoiceNumber ?? "", row.customer?.name ?? "", row.warrantyEndsAt ? isoDate(row.warrantyEndsAt) : ""]));

  return <div className="mx-auto flex max-w-[1200px] flex-col gap-5">
    <PageHeader title="Numéros de série" description="Retrouvez un appareil par son numéro (IMEI…) : où il est, à qui il a été vendu et jusqu’à quand il est garanti." />

    <Panel className="p-4">
      <form className="flex flex-col gap-2 sm:flex-row" onSubmit={event => { event.preventDefault(); setLookupCode(code.trim()); }}>
        <div className="relative flex-1"><ScanBarcode className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-primary" /><Input autoFocus value={code} onChange={event => setCode(event.target.value)} placeholder="Scannez ou saisissez un numéro de série" className="h-12 pl-11 font-mono text-base" aria-label="Numéro de série à rechercher" /></div>
        <Button type="submit" className="h-12" disabled={!code.trim()}><Search className="h-4 w-4" />Vérifier</Button>
      </form>
      {lookupCode && <div className="mt-4">{isFetching && !found ? <p className="text-sm text-muted-foreground">Recherche…</p> : !found?.length ? <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Aucune unité ne porte le numéro <strong className="font-mono text-foreground">{lookupCode}</strong>.</p> : <div className="space-y-3">{found.map(serial => <SerialCard key={serial.id} serial={serial} canFix={canFix} />)}</div>}</div>}
    </Panel>

    <StatGrid>
      <StatCard label="En stock" value={String(summary?.inStock ?? 0)} note={summary?.inTransit ? `${summary.inTransit} en transfert` : `${summary?.products ?? 0} produit(s) suivi(s)`} />
      <StatCard label="Vendus" value={String(summary?.sold ?? 0)} />
      <StatCard label="Sous garantie" value={String(summary?.underWarranty ?? 0)} note="Unités vendues encore garanties" />
      <StatCard label="Retirés" value={String(summary?.removed ?? 0)} note="Casse, perte, retour non remis en vente" tone={summary?.removed ? "warning" : "default"} />
    </StatGrid>

    <Panel>
      <div className="flex flex-col gap-3 border-b border-border p-4">
        <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1" role="tablist" aria-label="Statut">{(["in_stock", "sold", "in_transit", "removed", "all"] as const).map(value => <button key={value} type="button" role="tab" aria-selected={status === value} onClick={() => setStatus(value)} className={`rounded-md px-3 py-1.5 text-xs font-medium ${status === value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>{value === "all" ? "Tous" : SERIAL_STATUS_LABELS[value]}</button>)}</div>
        <div className="grid gap-2 sm:grid-cols-[1fr_220px_200px_auto]">
          <Input value={search} onChange={event => setSearch(event.target.value)} placeholder="Filtrer par numéro" aria-label="Filtrer par numéro" className="font-mono" />
          <SearchableSelect ariaLabel="Produit" value={productId} onValueChange={setProductId} options={[{ value: "all", label: "Tous les produits" }, ...serialProducts.map(product => ({ value: String(product.id), label: product.name, hint: product.reference }))]} />
          {warehouses.length > 1 ? <SearchableSelect ariaLabel="Entrepôt" value={warehouseId} onValueChange={setWarehouseId} options={[{ value: "all", label: "Tous les entrepôts" }, ...warehouses.map(warehouse => ({ value: String(warehouse.id), label: warehouse.name }))]} /> : <span className="hidden sm:block" />}
          <div className="flex gap-2"><Button variant="outline" onClick={exportRows} disabled={!rows.length} className="flex-1"><Download className="h-4 w-4" />Exporter</Button><Button variant="outline" disabled={!rows.some(row => row.status === "in_stock")} onClick={() => { queueLabels(rows.filter(row => row.status === "in_stock").map(row => ({ key: `s${row.id}`, title: row.productName, subtitle: row.productReference, code: row.serialNumber, priceCents: null, copies: 1 }))); setLocation("/etiquettes"); }} className="flex-1"><Tags className="h-4 w-4" />Étiquettes</Button></div>
        </div>
      </div>
      {isLoading ? <p className="p-6 text-sm text-muted-foreground">Chargement…</p> : !rows.length ? <EmptyState icon={ScanBarcode} title="Aucune unité" detail={serialProducts.length ? "Aucun numéro ne correspond à ces filtres." : "Activez le type « Numéro de série » dans Paramètres › Types de produits, puis créez un produit de ce type."} /> : <ul className="divide-y divide-border">{rows.map(row => <li key={row.id}>
        <button type="button" onClick={() => { setCode(row.serialNumber); setLookupCode(row.serialNumber); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-muted/40">
          <span className="min-w-0 flex-1"><span className="block font-mono text-sm font-semibold">{row.serialNumber}</span><span className="block truncate text-xs text-muted-foreground">{row.productName} · {row.productReference}</span></span>
          <span className="text-xs text-muted-foreground sm:w-40">{row.status === "sold" ? <>Vendu le {date(row.soldAt)}{row.customer ? ` · ${row.customer.name}` : ""}</> : row.warehouseName ?? "—"}</span>
          {row.status === "sold" && <WarrantyBadge warranty={row.warranty} endsAt={row.warrantyEndsAt} />}
          <StatusBadge status={row.status as SerialStatus} />
        </button>
      </li>)}</ul>}
      {rows.length >= 200 && <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">200 premières unités affichées : affinez avec les filtres.</p>}
    </Panel>
  </div>;
}

type Found = inferRouterOutputs<AppRouter>["serials"]["lookup"][number];

function SerialCard({ serial, canFix }: { serial: Found; canFix: boolean }) {
  const [renaming, setRenaming] = useState(false);
  const [swapping, setSwapping] = useState(false);
  return <article className="rounded-xl border border-border bg-card">
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-4">
      <div className="min-w-0"><p className="font-mono text-lg font-bold">{serial.serialNumber}</p><Link href={`/produits/${serial.productId}`} className="text-sm text-muted-foreground hover:text-primary">{serial.productName} · {serial.productReference}</Link></div>
      <div className="flex flex-wrap items-center gap-2"><StatusBadge status={serial.status as SerialStatus} />{serial.status === "sold" && <WarrantyBadge warranty={serial.warranty} endsAt={serial.warrantyEndsAt} />}</div>
    </div>
    <dl className="grid gap-3 p-4 text-sm sm:grid-cols-3">
      <div><dt className="text-xs text-muted-foreground">{serial.status === "sold" ? "Vendu depuis" : "Entrepôt"}</dt><dd className="font-medium">{serial.warehouseName ?? "—"}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Entré en stock</dt><dd className="font-medium">{date(serial.receivedAt)}</dd></div>
      {serial.status === "sold" && <>
        <div><dt className="text-xs text-muted-foreground">Vente</dt><dd className="font-medium">{serial.invoiceNumber ? serial.saleChannel === "pos" ? <Link href="/tickets" className="text-primary hover:underline">{serial.invoiceNumber}</Link> : <Link href={`/factures/${serial.saleId}`} className="text-primary hover:underline">{serial.invoiceNumber}</Link> : "—"} · {date(serial.soldAt)}</dd></div>
        <div className="sm:col-span-3"><dt className="text-xs text-muted-foreground">Client</dt><dd className="font-medium">{serial.customer ? `${serial.customer.name}${serial.customer.phone ? ` · ${serial.customer.phone}` : ""}` : "Client de passage"}</dd></div>
      </>}
    </dl>
    <div className="border-t border-border p-4">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Historique</h3>
      <ol className="space-y-2">{serial.events.map(event => <li key={event.id} className="flex gap-3 text-sm"><span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" /><div className="min-w-0"><p><span className="font-medium">{SERIAL_EVENT_LABELS[event.type as keyof typeof SERIAL_EVENT_LABELS]}</span>{event.warehouseName ? ` · ${event.warehouseName}` : ""}{event.invoiceNumber ? ` · ${event.invoiceNumber}` : ""}{event.transferNumber ? ` · ${event.transferNumber}` : ""}</p><p className="text-xs text-muted-foreground">{new Date(event.createdAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}{event.userName ? ` · ${event.userName}` : ""}{event.detail ? ` · ${event.detail}` : ""}</p></div></li>)}</ol>
    </div>
    {canFix && (serial.status === "in_stock" || serial.status === "sold") && <div className="flex flex-wrap gap-2 border-t border-border p-4">
      {serial.status === "in_stock" && <Button size="sm" variant="outline" onClick={() => setRenaming(true)}><PencilLine className="h-4 w-4" />Corriger le numéro</Button>}
      {serial.status === "sold" && <Button size="sm" variant="outline" onClick={() => setSwapping(true)}><ArrowLeftRight className="h-4 w-4" />Échanger l’unité vendue</Button>}
    </div>}
    {renaming && <FixDialog mode="rename" serial={serial} onClose={() => setRenaming(false)} />}
    {swapping && <FixDialog mode="swap" serial={serial} onClose={() => setSwapping(false)} />}
  </article>;
}

function FixDialog({ mode, serial, onClose }: { mode: "rename" | "swap"; serial: Found; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [value, setValue] = useState(mode === "rename" ? serial.serialNumber : "");
  const done = (message: string) => { toast.success(message); void utils.serials.invalidate(); void utils.commerce.sales.invalidate(); onClose(); };
  const rename = trpc.serials.rename.useMutation({ onSuccess: () => done("Numéro corrigé."), onError: error => toast.error(error.message) });
  const swap = trpc.serials.swapSold.useMutation({ onSuccess: () => done("Unité échangée : la facture indique maintenant le bon numéro."), onError: error => toast.error(error.message) });
  const pending = rename.isPending || swap.isPending;
  const submit = () => mode === "rename" ? rename.mutate({ id: serial.id, serialNumber: value.trim() }) : swap.mutate({ id: serial.id, replacement: value.trim() });
  return <Dialog open onOpenChange={open => !open && !pending && onClose()}><DialogContent className="sm:max-w-md">
    <DialogHeader><DialogTitle>{mode === "rename" ? "Corriger le numéro" : "Échanger l’unité vendue"}</DialogTitle><DialogDescription>{mode === "rename" ? "Pour une faute de frappe à l’entrée en stock. L’historique garde l’ancien numéro." : `L’unité remise au client n’est pas ${serial.serialNumber} : indiquez le numéro de l’unité réellement remise. ${serial.serialNumber} revient en stock et la facture est corrigée.`}</DialogDescription></DialogHeader>
    <Input autoFocus value={value} onChange={event => setValue(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && value.trim()) submit(); }} className="font-mono" placeholder={mode === "rename" ? "Numéro correct" : "Numéro de l’unité remise"} aria-label="Numéro de série" />
    <DialogFooter><Button variant="outline" onClick={onClose} disabled={pending}>Annuler</Button><Button onClick={submit} disabled={pending || !value.trim()}>{pending ? "Enregistrement…" : mode === "rename" ? "Corriger" : "Échanger"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
