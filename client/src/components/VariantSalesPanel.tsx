import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatDate } from "@/lib/format";
import { savePurchasePrefill } from "@/lib/purchasePrefill";
import { can } from "@shared/permissions";
import { ShoppingCart } from "lucide-react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { formatQuantity } from "@shared/quantity";
import { variantKey, type VariantAxis } from "@shared/variants";
import { useState } from "react";

const PERIODS = [7, 30, 90] as const;
const STATUS: Record<string, { label: string; className: string } | undefined> = {
  best: { label: "Meilleure vente", className: "bg-success-soft text-success" },
  low: { label: "Bientôt en rupture", className: "bg-warning-soft text-warning" },
  out: { label: "En rupture", className: "bg-destructive-soft text-destructive" },
  dormant: { label: "Dort en stock", className: "bg-muted text-muted-foreground" },
};

/**
 * Ventes d'un modèle variante par variante : grille des quantités vendues (plus la case est foncée, plus elle se vend),
 * stock, jours de stock restants et quantité à commander pour couvrir 30 jours.
 */
export function VariantSalesPanel({ modelId, modelName, axes, warehouseId }: { modelId: number; modelName?: string; axes: VariantAxis[]; warehouseId?: number }) {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const canOrder = can(user?.role, "purchasing.manage", user?.permissions);
  const [days, setDays] = useState<number>(30);
  const { data: restock } = trpc.warehouses.restockSettings.useQuery();
  const coverDays = restock?.coverDays ?? 30;
  const { data, isLoading } = trpc.productModels.performance.useQuery({ id: modelId, days, warehouseId, coverDays });
  const rows = data?.rows ?? [];
  const sorted = [...rows].sort((left, right) => right.sold - left.sold || right.stock - left.stock);
  const max = Math.max(0, ...rows.map(row => row.sold));
  const totalSold = rows.reduce((sum, row) => sum + row.sold, 0);
  const totalRevenue = rows.reduce((sum, row) => sum + row.revenueCents, 0);
  const toOrder = rows.reduce((sum, row) => sum + row.suggested, 0);
  const dormant = rows.filter(row => row.status === "dormant");
  const byKey = new Map(rows.map(row => [variantKey(axes, row.variantValues), row]));
  const [rowAxis, colAxis] = axes.length === 2 && axes[1]!.values.length > axes[0]!.values.length ? [axes[1]!, axes[0]!] : [axes[0]!, axes[1]!];
  const orderSuggested = () => {
    const lines = rows.filter(row => row.suggested > 0).map(row => ({ productId: row.id, quantity: row.suggested }));
    if (!lines.length) return;
    savePurchasePrefill({ warehouseId: warehouseId ?? null, lines, notes: `Réassort${modelName ? ` ${modelName}` : ""} : quantités conseillées pour ${coverDays} jours (ventes des ${days} derniers jours).` });
    setLocation("/bons-commande?prerempli=1");
  };
  const shade = (sold: number) => max > 0 && sold > 0 ? `rgba(0, 123, 139, ${0.12 + 0.78 * (sold / max)})` : undefined;

  return <section className="rounded-xl border border-border bg-card">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
      <div><h2 className="text-sm font-semibold">Ventes par variante</h2><p className="text-xs text-muted-foreground">{formatQuantity(totalSold)} vendu(s) · {formatCurrency(totalRevenue)} sur {days} jours{toOrder > 0 ? ` · ${formatQuantity(toOrder)} à commander pour ${coverDays} jours` : ""}</p></div>
      <div className="flex flex-wrap items-center gap-2">{canOrder && toOrder > 0 && <Button size="sm" onClick={orderSuggested}><ShoppingCart className="h-4 w-4" />Commander les quantités conseillées</Button>}
      <div className="flex gap-1" role="group" aria-label="Période">{PERIODS.map(period => <button key={period} type="button" aria-pressed={days === period} onClick={() => setDays(period)} className={`rounded-full border px-3 py-1 text-xs ${days === period ? "border-primary bg-primary text-primary-foreground" : "border-border hover:border-primary"}`}>{period} j</button>)}</div></div>
    </div>
    {isLoading ? <p className="px-4 py-8 text-center text-sm text-muted-foreground">Chargement des ventes…</p> : !rows.length ? <p className="px-4 py-8 text-center text-sm text-muted-foreground">Aucune variante.</p> : <>
      {axes.length === 2 && <div className="overflow-x-auto p-4">
        <table className="border-separate border-spacing-1.5 text-sm">
          <thead><tr><th className="pr-3 text-left text-xs font-medium text-muted-foreground">{rowAxis.name} \ {colAxis.name}</th>{colAxis.values.map(value => <th key={value} className="min-w-16 text-xs font-semibold">{value}</th>)}</tr></thead>
          <tbody>{rowAxis.values.filter(row => colAxis.values.some(col => byKey.has(variantKey(axes, { [rowAxis.id]: row, [colAxis.id]: col })))).map(row => <tr key={row}>
            <th className="whitespace-nowrap pr-3 text-left font-semibold">{row}</th>
            {colAxis.values.map(col => { const cell = byKey.get(variantKey(axes, { [rowAxis.id]: row, [colAxis.id]: col })); return <td key={col}>{cell ? <div title={`${cell.label} : ${formatQuantity(cell.sold)} vendu(s), ${formatQuantity(cell.stock)} en stock`} style={{ backgroundColor: shade(cell.sold) }} className={`grid h-11 place-items-center rounded-lg border border-border text-center leading-tight ${max > 0 && cell.sold / max > 0.55 ? "text-white" : ""}`}><span className="font-semibold">{formatQuantity(cell.sold)}</span><span className="text-[10px] opacity-80">stock {formatQuantity(cell.stock)}</span></div> : <span className="grid h-11 place-items-center rounded-lg border border-dashed border-border text-xs text-faint">—</span>}</td>; })}
          </tr>)}</tbody>
        </table>
        <p className="mt-2 text-xs text-muted-foreground">Quantités vendues sur {days} jours (retours déduits) : plus la case est foncée, plus la variante se vend.</p>
      </div>}
      {dormant.length > 0 && <p className="mx-4 mb-3 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">Aucune vente depuis {days} jours pour {dormant.map(row => row.label).join(", ")} : {formatQuantity(dormant.reduce((sum, row) => sum + row.stock, 0))} unité(s) immobilisée(s). Pensez à une promotion ou à ne pas les recommander.</p>}
      <div className="overflow-x-auto border-t border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground"><tr><th className="px-4 py-2 text-left">Variante</th><th className="px-3 py-2 text-right">Vendus</th><th className="px-3 py-2 text-right">CA</th><th className="px-3 py-2 text-right">Stock</th><th className="px-3 py-2 text-right">Jours de stock</th><th className="px-3 py-2 text-right">À commander</th><th className="px-4 py-2 text-left">Repère</th></tr></thead>
          <tbody className="divide-y divide-border">{sorted.map(row => { const status = STATUS[row.status]; return <tr key={row.id}>
            <td className="px-4 py-2"><p className="font-medium">{row.label}</p><p className="text-xs text-muted-foreground">{row.reference}{row.lastSoldAt ? ` · dernière vente ${formatDate(row.lastSoldAt)}` : ""}</p></td>
            <td className="px-3 py-2 text-right font-semibold">{formatQuantity(row.sold)}</td>
            <td className="px-3 py-2 text-right">{formatCurrency(row.revenueCents)}</td>
            <td className="px-3 py-2 text-right">{formatQuantity(row.stock)}</td>
            <td className="px-3 py-2 text-right">{row.daysOfStock === null ? "—" : `${row.daysOfStock} j`}</td>
            <td className="px-3 py-2 text-right font-semibold text-primary">{row.suggested > 0 ? formatQuantity(row.suggested) : "—"}</td>
            <td className="px-4 py-2">{status && <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${status.className}`}>{status.label}</span>}</td>
          </tr>; })}</tbody>
        </table>
      </div>
      <p className="px-4 py-2 text-xs text-muted-foreground">« À commander » : ventes moyennes de la période × {coverDays} jours, moins le stock actuel.</p>
    </>}
  </section>;
}
