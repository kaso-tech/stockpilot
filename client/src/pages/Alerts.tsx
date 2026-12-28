import { Badge } from "@/components/ui/badge";
import { formatQuantity } from "@shared/quantity";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { formatCurrency } from "@/lib/format";
import { groupRestockBySupplier, restockEstimateCents } from "@/lib/replenishmentRules";
import { RESTOCK_COVER_DAYS, suggestedRestock, type RestockMode } from "@shared/restock";
import { savePurchasePrefill } from "@/lib/purchasePrefill";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/_core/hooks/useAuth";
import { can } from "@shared/permissions";
import { formatQuantity as fq, parseQuantity, roundQty } from "@shared/quantity";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { ArrowRight, CheckCheck, ShoppingCart, CircleAlert, FileText, Printer, ShieldCheck, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";

export default function Alerts() {
  const [, setLocation] = useLocation();
  const { activeWarehouseId, activeWarehouse } = useActiveWarehouse();
  const { data: thresholdRows = [], isLoading } = trpc.warehouses.thresholds.list.useQuery({ warehouseId: activeWarehouseId ?? 0 }, { enabled: Boolean(activeWarehouseId) });
  const { data: suppliers = [] } = trpc.suppliers.list.useQuery();
  const utils = trpc.useUtils();
  const acknowledge = trpc.warehouses.acknowledgeAlert.useMutation({ onSuccess: () => { void utils.warehouses.thresholds.list.invalidate(); void utils.notifications.list.invalidate(); }, onError: () => undefined });
  const [orderOpen, setOrderOpen] = useState(false);
  const { data: restockData } = trpc.warehouses.restockSettings.useQuery();
  const restock = restockData ?? { mode: "threshold" as RestockMode, coverDays: 30, historyDays: 30 };
  const saveRestock = trpc.warehouses.saveRestockSettings.useMutation({ onSuccess: () => { void utils.warehouses.restockSettings.invalidate(); toast.success("Calcul des quantités enregistré pour l’entreprise."); }, onError: error => toast.error(error.message) });
  // Même règle que l'accueil : sous le seuil de l'entrepôt (ou, à défaut, le seuil minimum du produit).
  const alerts = thresholdRows.filter(product => product.alert || product.low).map(product => ({ ...product, threshold: product.effectiveThreshold || product.threshold })).sort((a, b) => (a.quantity - a.threshold) - (b.quantity - b.threshold));
  const orderLines = useMemo(() => alerts.map(product => ({
    ...product,
    id: product.productId,
    supplierName: suppliers.find(supplier => supplier.id === product.supplierId)?.name ?? "Fournisseur à définir",
    ...(() => { const suggestion = suggestedRestock({ stock: product.quantity, threshold: product.threshold, sold: product.soldQuantity, mode: restock.mode, coverDays: restock.coverDays, historyDays: restock.historyDays, decimal: product.decimalQuantities }); return { quantityToOrder: suggestion.quantity, basis: suggestion.basis, dailyRate: suggestion.dailyRate, estimatedCents: restockEstimateCents(suggestion.quantity, product.purchasePriceCents) }; })(),
  })), [alerts, suppliers, restock.mode, restock.coverDays]); // eslint-disable-line react-hooks/exhaustive-deps
  const { user } = useAuth();
  const canOrder = can(user?.role, "purchasing.manage", user?.permissions);
  // Quantités modifiables dans la fenêtre (préremplies avec la quantité conseillée).
  const [quantities, setQuantities] = useState<Record<number, string>>({});
  useEffect(() => { if (orderOpen) setQuantities(Object.fromEntries(orderLines.map(line => [line.id, String(line.quantityToOrder)]))); }, [orderOpen, restock.mode, restock.coverDays]); // eslint-disable-line react-hooks/exhaustive-deps
  const quantityOf = (id: number, fallback: number) => { const raw = quantities[id]; if (raw === undefined) return fallback; const parsed = parseQuantity(raw); return parsed !== null && parsed > 0 ? parsed : 0; };
  const supplierName = (id: number) => suppliers.find(supplier => supplier.id === id)?.name ?? "Fournisseur";
  const groups = useMemo(() => groupRestockBySupplier(orderLines.map(line => ({ ...line, stock: line.quantity, productId: line.id, supplierId: line.supplierId ?? null, quantity: quantityOf(line.id, line.quantityToOrder) })), supplierName), [orderLines, quantities, suppliers]); // eslint-disable-line react-hooks/exhaustive-deps
  const notes = `Réassort des produits sous le seuil${activeWarehouse?.name ? ` (${activeWarehouse.name})` : ""}.`;
  const review = (group: (typeof groups)[number]) => {
    savePurchasePrefill({ warehouseId: activeWarehouseId ?? null, supplierId: group.supplierId, lines: group.lines.map(line => ({ productId: line.productId, quantity: line.quantity })), notes });
    setLocation("/bons-commande?prerempli=1");
  };
  const createOrder = trpc.purchaseOrders.create.useMutation();
  const [creating, setCreating] = useState(false);
  const withSupplier = groups.filter(group => group.supplierId !== null);
  const createAll = async () => {
    setCreating(true);
    const created: number[] = [];
    try {
      for (const group of withSupplier) created.push((await createOrder.mutateAsync({ supplierId: group.supplierId!, ...(activeWarehouseId ? { warehouseId: activeWarehouseId } : {}), notes, items: group.lines.map(line => ({ productId: line.productId, quantity: line.quantity, unitPriceCents: line.purchasePriceCents })) })).id);
      toast.success(`${created.length} bon(s) de commande créé(s) en brouillon.`);
      void utils.purchaseOrders.list.invalidate();
      setOrderOpen(false);
      setLocation(created.length === 1 ? `/bons-commande/${created[0]}?origine=bons&envoyer=1` : "/bons-commande");
    } catch (error) {
      toast.error(`${created.length ? `${created.length} bon(s) créé(s), puis : ` : ""}${error instanceof Error ? error.message : "Création impossible."}`);
      if (created.length) void utils.purchaseOrders.list.invalidate();
    } finally { setCreating(false); }
  };
  const total = groups.reduce((sum, group) => sum + group.totalCents, 0);
  const printOrder = () => {
    const content = `<h1>Bon de commande de réapprovisionnement</h1><p>Entrepôt : ${activeWarehouse?.name ?? ""}</p><p>Généré le ${new Date().toLocaleDateString("fr-FR")}</p><table border="1" cellpadding="8" cellspacing="0"><tr><th>Fournisseur</th><th>Produit</th><th>Référence</th><th>À commander</th><th>Estimation</th></tr>${orderLines.filter(line => quantityOf(line.id, line.quantityToOrder) > 0).map(line => `<tr><td>${line.supplierName}</td><td>${line.name}</td><td>${line.reference}</td><td>${fq(quantityOf(line.id, line.quantityToOrder))} ${line.unit}</td><td>${formatCurrency(restockEstimateCents(quantityOf(line.id, line.quantityToOrder), line.purchasePriceCents))}</td></tr>`).join("")}</table><p><b>Total estimé : ${formatCurrency(total)}</b></p>`;
    const popup = window.open("", "_blank", "width=820,height=720");
    if (!popup) return;
    popup.document.write(`<html><head><title>Bon de commande</title><style>body{font-family:Arial;padding:32px}table{width:100%;border-collapse:collapse}</style></head><body>${content}</body></html>`);
    popup.document.close(); popup.focus(); popup.print();
  };

  return <div className="mx-auto max-w-[1200px] space-y-6">
    <header><h1 className="text-[22px] font-bold tracking-tight text-foreground">Alertes de seuil</h1><p className="mt-0.5 text-[13px] text-muted-foreground">Entrepôt actif : <span className="font-medium text-foreground">{activeWarehouse?.name ?? "Chargement…"}</span></p></header>
    <Card className="border-warning/25 bg-gradient-to-r to-transparent shadow-none gap-0 py-0"><CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-start gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-warning-soft text-warning "><TriangleAlert className="h-5 w-5" /></span><div><p className="font-semibold text-warning ">{alerts.length} alerte{alerts.length > 1 ? "s" : ""} active{alerts.length > 1 ? "s" : ""}</p><p className="mt-1 text-sm text-warning ">Les alertes et seuils sont propres au dépôt actif.</p></div></div><div className="flex flex-wrap gap-2"><Button variant="outline" disabled={!alerts.length} onClick={() => setOrderOpen(true)} className="border-warning/40 text-warning hover:bg-warning-soft ">{canOrder ? <ShoppingCart className="mr-2 h-4 w-4" /> : <FileText className="mr-2 h-4 w-4" />}{canOrder ? "Commander les produits sous le seuil" : "Bon de commande"}</Button><Button onClick={() => setLocation("/mouvements")} className="bg-primary text-primary-foreground hover:bg-primary/90">Créer une entrée <ArrowRight className="ml-2 h-4 w-4" /></Button></div></CardContent></Card>
    <Card className="border-border bg-card shadow-none gap-0 py-0"><CardContent className="p-0"><div className="divide-y divide-border">{isLoading ? <div className="px-6 py-12 text-center text-sm text-faint">Chargement des alertes…</div> : alerts.length ? alerts.map(product => { const gap = formatQuantity(roundQty(product.threshold - product.quantity)); const urgency = product.alert?.urgency ?? "medium"; const coverage = product.alert?.coverageDays; const acknowledged = Boolean(product.alert?.acknowledgedAt); const urgencyLabel = urgency === "critical" ? "Critique" : urgency === "high" ? "Élevée" : "À surveiller"; return <div key={product.productId} className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-start gap-3"><span className={`mt-0.5 grid h-8 w-8 place-items-center rounded-lg ${urgency === "critical" ? "bg-destructive-soft text-destructive " : urgency === "high" ? "bg-warning-soft text-warning " : "bg-warning-soft text-warning "}`}><CircleAlert className="h-4 w-4" /></span><span><p className="font-medium text-foreground">{product.name}</p><p className="mt-1 text-xs text-faint">{product.reference} · {product.category}{coverage === null || coverage === undefined ? "" : ` · ${coverage} j de couverture`}</p></span></div><div className="flex flex-wrap items-center gap-3 sm:justify-end"><span className="text-right"><span className="block text-xs font-semibold text-muted-foreground">Disponible</span><span className="mt-1 block text-sm font-semibold text-warning ">{formatQuantity(product.quantity)} {product.unit}</span></span><span className="text-right"><span className="block text-xs font-semibold text-muted-foreground">Seuil du dépôt</span><span className="mt-1 block text-sm text-muted-foreground">{formatQuantity(product.threshold)} {product.unit}</span></span><Badge className={`border-0 ${urgency === "critical" ? "bg-destructive-soft text-destructive " : urgency === "high" ? "bg-warning-soft text-warning " : "bg-warning-soft text-warning "}`}>{urgencyLabel}</Badge><Badge className="border-0 bg-destructive-soft text-destructive ">Manque {gap}</Badge>{product.canAcknowledge && product.alert && <Button variant={acknowledged ? "outline" : "secondary"} size="sm" disabled={acknowledged || acknowledge.isPending} onClick={() => acknowledge.mutate({ alertId: product.alert!.id })} className={acknowledged ? "border-success/25 text-success " : "bg-primary text-primary-foreground"}><CheckCheck className="mr-2 h-4 w-4" />{acknowledged ? "Accusée" : "Accuser réception"}</Button>}</div></div>; }) : <div className="px-6 py-16 text-center"><span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-success-soft text-success"><ShieldCheck className="h-6 w-6" /></span><p className="mt-4 font-medium text-foreground">Aucune rupture à anticiper</p><p className="mt-1 text-sm text-faint">Tous les niveaux du dépôt respectent leurs seuils configurés.</p></div>}</div></CardContent></Card>
    <Dialog open={orderOpen} onOpenChange={setOrderOpen}><DialogContent className="max-h-[85dvh] overflow-y-auto border-border bg-popover text-foreground sm:max-w-3xl"><DialogHeader><DialogTitle>Bon de commande de réapprovisionnement</DialogTitle></DialogHeader><div className="rounded-xl border border-border bg-muted/30 p-3 text-sm">
        <div className="flex flex-wrap items-center gap-2"><span className="font-medium">Quantités conseillées :</span>
          <select aria-label="Calcul des quantités conseillées" className="h-8 rounded-md border border-border bg-background px-2 text-sm" value={restock.mode} disabled={!canOrder || saveRestock.isPending} onChange={event => saveRestock.mutate({ mode: event.target.value as RestockMode, coverDays: restock.coverDays })}><option value="threshold">Juste au-dessus du seuil</option><option value="sales">Selon les ventes</option></select>
          {restock.mode === "sales" && <><span>pour couvrir</span><select aria-label="Jours de ventes à couvrir" className="h-8 rounded-md border border-border bg-background px-2 text-sm" value={restock.coverDays} disabled={!canOrder || saveRestock.isPending} onChange={event => saveRestock.mutate({ mode: "sales", coverDays: Number(event.target.value) })}>{[...new Set([...RESTOCK_COVER_DAYS, restock.coverDays])].sort((a, b) => a - b).map(days => <option key={days} value={days}>{days} jours</option>)}</select></>}
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">{restock.mode === "sales" ? `Ventes moyennes des ${restock.historyDays} derniers jours dans le dépôt ${activeWarehouse?.name ?? "actif"} × ${restock.coverDays} jours, moins le stock ; jamais moins que le seuil. Sans vente récente, on remonte juste au-dessus du seuil.` : `Juste de quoi repasser au-dessus du seuil du dépôt ${activeWarehouse?.name ?? "actif"}.`} Modifiez les quantités si besoin : un bon par fournisseur.{canOrder ? " Ce choix s’applique à toute l’entreprise." : ""}</p>
      </div>
      <div className="mt-2 space-y-4">{groups.map(group => <div key={group.supplierId ?? "none"} className="rounded-xl border border-border">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2.5">
          <div><p className="font-semibold">{group.supplierId === null ? "Fournisseur à définir" : supplierName(group.supplierId)}</p><p className="text-xs text-muted-foreground">{group.lines.length} produit(s) · {formatCurrency(group.totalCents)}</p></div>
          {canOrder && <Button size="sm" variant={group.supplierId === null ? "default" : "outline"} onClick={() => review(group)}>{group.supplierId === null ? "Choisir le fournisseur et commander" : "Vérifier et créer ce bon"}<ArrowRight className="ml-1 h-4 w-4" /></Button>}
        </div>
        <div className="divide-y divide-border">{group.lines.map(line => <div key={line.id} className="grid items-center gap-2 px-4 py-2.5 sm:grid-cols-[1.6fr_auto_auto]">
          <span className="font-medium">{line.name}<span className="ml-2 text-xs text-faint">{line.reference} · stock {fq(line.stock)} / seuil {fq(line.threshold)}</span>{restock.mode === "sales" && <span className="block text-xs text-muted-foreground">{line.basis === "sales" ? `≈ ${fq(Math.round(line.dailyRate * 10) / 10)} ${line.unit}/jour → ${restock.coverDays} jours` : line.dailyRate > 0 ? "Ventes faibles : seuil appliqué" : "Pas de vente sur 30 jours : seuil appliqué"}</span>}</span>
          <span className="flex items-center gap-1.5"><Input aria-label={`Quantité à commander : ${line.name}`} inputMode="decimal" className="h-8 w-24 text-right" value={quantities[line.id] ?? ""} onChange={event => setQuantities(current => ({ ...current, [line.id]: event.target.value }))} /><span className="text-xs text-muted-foreground">{line.unit}</span></span>
          <span className="text-right text-sm">{formatCurrency(restockEstimateCents(line.quantity, line.purchasePriceCents))}</span>
        </div>)}</div>
      </div>)}
      {orderLines.some(line => quantityOf(line.id, line.quantityToOrder) <= 0) && <p className="text-xs text-muted-foreground">Les produits à 0 ne sont pas commandés.</p>}
      </div>
      <p className="text-right text-lg font-semibold">Total estimé : {formatCurrency(total)}</p>
      <DialogFooter className="flex-wrap gap-2"><Button variant="ghost" onClick={() => setOrderOpen(false)}>Fermer</Button><Button variant="outline" onClick={printOrder}><Printer className="mr-2 h-4 w-4" />Imprimer</Button>{canOrder && withSupplier.length > 0 && <Button disabled={creating} onClick={() => void createAll()} className="bg-primary text-primary-foreground"><ShoppingCart className="mr-2 h-4 w-4" />{creating ? "Création…" : withSupplier.length > 1 ? `Créer les ${withSupplier.length} bons de commande` : "Créer le bon de commande"}</Button>}</DialogFooter></DialogContent></Dialog>
  </div>;
}
