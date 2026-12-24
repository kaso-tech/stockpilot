import { EmptyState, PageHeader, Panel, StatCard, StatGrid } from "@/components/page";
import { formatQuantity } from "@shared/quantity";
import { SearchableSelect } from "@/components/SearchableSelect";
import { Button } from "@/components/ui/button";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { Download, Layers } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";

const PERIODS = [7, 30, 90] as const;

/** Stock et ventes cumulés par taille, couleur… sur tous les modèles à variantes. */
export default function VariantStock() {
  const { warehouses } = useActiveWarehouse();
  const [warehouseId, setWarehouseId] = useState("all");
  const [categoryId, setCategoryId] = useState("all");
  const [days, setDays] = useState<number>(30);
  const { data: categories = [] } = trpc.categories.list.useQuery();
  const { data, isLoading } = trpc.productModels.stockByValue.useQuery({ warehouseId: warehouseId === "all" ? undefined : Number(warehouseId), categoryId: categoryId === "all" ? undefined : Number(categoryId), days });
  const exportAxis = (axis: NonNullable<typeof data>["axes"][number]) => downloadCsv(`stock-par-${axis.name.toLocaleLowerCase("fr")}.csv`.replace(/\s+/g, "-"), [axis.name, "Stock", ...(data?.costsHidden ? [] : ["Valeur au coût"]), "Valeur de vente", "Variantes", "En rupture", "Au seuil", `Vendus (${days} j)`, `Chiffre d’affaires (${days} j)`], axis.values.map(row => [row.value, row.quantity, ...(data?.costsHidden ? [] : [row.stockCostCents / 100]), row.stockRetailCents / 100, row.variants, row.outOfStock, row.low, row.sold, row.revenueCents / 100]));

  return <div className="mx-auto flex max-w-[1200px] flex-col gap-5">
    <PageHeader title="Stock par variante" description="Combien de XL, de rouge, de pointure 42… tous modèles confondus, avec les ventes de la période pour mieux réassortir." />
    <Panel className="flex flex-wrap items-center gap-3 p-4">
      {warehouses.length > 1 && <div className="w-full sm:w-56"><SearchableSelect ariaLabel="Entrepôt" value={warehouseId} onValueChange={setWarehouseId} options={[{ value: "all", label: "Tous mes entrepôts" }, ...warehouses.map(warehouse => ({ value: String(warehouse.id), label: warehouse.name }))]} /></div>}
      <div className="w-full sm:w-56"><SearchableSelect ariaLabel="Catégorie" value={categoryId} onValueChange={setCategoryId} options={[{ value: "all", label: "Toutes catégories" }, ...categories.map(category => ({ value: String(category.id), label: category.name }))]} /></div>
      <div className="flex gap-1 rounded-lg bg-muted p-1" aria-label="Période des ventes">{PERIODS.map(period => <button key={period} type="button" onClick={() => setDays(period)} className={`rounded-md px-2.5 py-1 text-xs font-medium ${days === period ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>Ventes {period} j</button>)}</div>
    </Panel>
    {isLoading ? <p className="text-sm text-muted-foreground">Chargement…</p> : !data?.variants ? <Panel><EmptyState icon={Layers} title="Aucun produit à variantes" detail="Créez un produit à variantes depuis la page Produits pour suivre le stock par taille et par couleur." action={<Link href="/produits" className="text-sm font-medium text-primary hover:underline">Aller aux produits</Link>} /></Panel> : <>
      <StatGrid>
        <StatCard label="Modèles" value={String(data.models)} note={`${data.variants} variantes`} />
        <StatCard label="Unités en stock" value={String(data.quantity)} />
        <StatCard label="Valeur du stock" value={data.costsHidden ? "—" : formatCurrency(data.stockCostCents)} note={data.costsHidden ? "Coûts masqués" : "Au coût d’achat"} />
        <StatCard label={`Vendus (${days} j)`} value={String(data.sold)} />
      </StatGrid>
      {data.axes.map(axis => {
        const max = Math.max(1, ...axis.values.map(row => row.quantity));
        return <Panel key={axis.name}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div><h2 className="text-sm font-semibold">Par {axis.name.toLocaleLowerCase("fr")}</h2><p className="text-xs text-muted-foreground">{axis.models} modèle(s) · {axis.values.length} valeur(s)</p></div>
            <Button size="sm" variant="outline" onClick={() => exportAxis(axis)}><Download className="h-4 w-4" />Exporter</Button>
          </div>
          <ul className="divide-y divide-border md:hidden">{axis.values.map(row => { const coverage = row.sold > 0 ? Math.round(row.quantity / (row.sold / days)) : null; return <li key={row.value} className="px-4 py-3">
              <div className="flex items-center justify-between gap-3"><span className="font-semibold">{row.value}</span><span className="text-sm font-bold">{formatQuantity(row.quantity)} en stock</span></div>
              <span className="mt-1.5 block h-1.5 rounded-full bg-muted"><span className={`block h-1.5 rounded-full ${row.quantity <= 0 ? "bg-destructive" : "bg-primary"}`} style={{ width: `${Math.max(row.quantity > 0 ? 3 : 0, (row.quantity / max) * 100)}%` }} /></span>
              <p className="mt-1.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">{!data.costsHidden && <span>{formatCurrency(row.stockCostCents)}</span>}<span className={row.outOfStock ? "font-semibold text-destructive" : ""}>{row.outOfStock} rupture(s) sur {row.variants}</span><span>{row.sold} vendu(s)</span>{coverage !== null && <span className={coverage < 14 ? "font-semibold text-warning" : ""}>{coverage} j de stock</span>}</p>
            </li>; })}</ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground"><tr><th className="px-4 py-2 text-left">{axis.name}</th><th className="px-4 py-2 text-left">Stock</th>{!data.costsHidden && <th className="px-4 py-2 text-right">Valeur</th>}<th className="px-4 py-2 text-right">Variantes en rupture</th><th className="px-4 py-2 text-right">Vendus</th><th className="px-4 py-2 text-right">Couverture</th></tr></thead>
              <tbody className="divide-y divide-border">{axis.values.map(row => {
                // Jours de vente couverts par le stock, au rythme de la période.
                const coverage = row.sold > 0 ? Math.round(row.quantity / (row.sold / days)) : null;
                return <tr key={row.value}>
                  <td className="px-4 py-2.5 font-semibold">{row.value}</td>
                  <td className="px-4 py-2.5"><div className="flex items-center gap-2"><span className="w-12 font-semibold">{formatQuantity(row.quantity)}</span><span className="h-2 flex-1 rounded-full bg-muted"><span className={`block h-2 rounded-full ${row.quantity <= 0 ? "bg-destructive" : "bg-primary"}`} style={{ width: `${Math.max(row.quantity > 0 ? 3 : 0, (row.quantity / max) * 100)}%` }} /></span></div></td>
                  {!data.costsHidden && <td className="px-4 py-2.5 text-right">{formatCurrency(row.stockCostCents)}</td>}
                  <td className={`px-4 py-2.5 text-right ${row.outOfStock ? "font-semibold text-destructive" : "text-muted-foreground"}`}>{row.outOfStock} sur {row.variants}{row.low ? <span className="ml-1 text-xs text-warning">· {row.low} au seuil</span> : null}</td>
                  <td className="px-4 py-2.5 text-right">{row.sold}<span className="block text-xs text-muted-foreground">{formatCurrency(row.revenueCents)}</span></td>
                  <td className={`px-4 py-2.5 text-right ${coverage !== null && coverage < 14 ? "font-semibold text-warning" : "text-muted-foreground"}`}>{coverage === null ? "—" : `${coverage} j`}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        </Panel>;
      })}
      <p className="text-xs text-muted-foreground">Les valeurs identiques s’additionnent d’un modèle à l’autre (« XL » et « xl », « Taille » et « taille »). Couverture : nombre de jours de vente que le stock permet au rythme de la période ; en orange sous 14 jours.</p>
    </>}
  </div>;
}
