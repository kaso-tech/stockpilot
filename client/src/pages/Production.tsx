import { SearchableSelect } from "@/components/SearchableSelect";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/_core/hooks/useAuth";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency, currencyLabel } from "@/lib/format";
import { createOperationId } from "@/lib/operationId";
import { trpc } from "@/lib/trpc";
import { can } from "@shared/permissions";
import { productionCost, scaledExtraCost, scaleRecipe } from "@shared/production";
import { formatQuantity, parseQuantity } from "@shared/quantity";
import { AlertTriangle, BookOpen, Edit3, Factory, FileDown, Plus, Trash2, Undo2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";

const pad = (value: number) => String(value).padStart(2, "0");
const localDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const dateTime = (value: Date | string) => new Date(value).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const toCents = (value: string) => { const parsed = Number(value.replace(/\s/g, "").replace(",", ".")); return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) : 0; };
const fromCents = (cents: number) => (cents ? String(Math.round(cents) / 100) : "");

type RecipeRow = inferRouterOutputs<AppRouter>["production"]["recipes"]["recipes"][number];

/** Recettes et production : fiches recettes, lancement d'une production, historique et coûts de revient. */
export default function Production() {
  const { user } = useAuth();
  const canProduce = can(user?.role, "stock.adjust", user?.permissions);
  const canManage = can(user?.role, "catalog.manage", user?.permissions);
  const { activeWarehouseId, warehouses } = useActiveWarehouse();
  const warehouseId = activeWarehouseId;
  const { data, isLoading } = trpc.production.recipes.useQuery(warehouseId ? { warehouseId } : undefined);
  const recipes = data?.recipes ?? [];
  const hideCosts = Boolean(data?.hideCosts);
  const [editing, setEditing] = useState<RecipeRow | "new" | null>(null);
  const [producing, setProducing] = useState<RecipeRow | null>(null);
  const today = localDay(new Date());
  const monthStart = `${today.slice(0, 8)}01`;
  const runsQuery = trpc.production.runs.useQuery({ from: monthStart, to: today });
  const runs = runsQuery.data ?? [];
  const done = runs.filter(run => run.status === "done");
  const producedValue = done.reduce((sum, run) => sum + Math.round(run.producedQuantity * run.unitCostCents), 0);
  const blocked = recipes.filter(recipe => recipe.active && recipe.producible <= 0).length;

  return <div className="mx-auto max-w-5xl space-y-6">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary"><Factory className="h-5 w-5" /></span><div><h1 className="text-[22px] font-bold tracking-tight text-foreground">Production</h1><p className="text-sm text-muted-foreground">Recettes des produits fabriqués : produits à l’avance (le produit fini entre en stock à son coût de revient) ou déduits à chaque vente (plats, menus).</p></div></div>
      <div className="flex flex-wrap items-center gap-2">
        {canManage && <Button size="sm" onClick={() => setEditing("new")}><Plus className="mr-1.5 h-4 w-4" />Nouvelle recette</Button>}
      </div>
    </header>
    <div className="grid gap-3 sm:grid-cols-3">
      {([["Productions ce mois-ci", String(done.length), "text-foreground"], hideCosts ? null : ["Valeur produite ce mois-ci", formatCurrency(producedValue), "text-foreground"], ["Recettes sans ingrédients suffisants", String(blocked), blocked ? "text-warning" : "text-foreground"]] as Array<[string, string, string] | null>).filter(Boolean).map(item => <Card key={item![0]} className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="p-4"><p className="text-xs text-muted-foreground">{item![0]}</p><p className={`mt-1 text-xl font-bold ${item![2]}`}>{item![1]}</p></CardContent></Card>)}
    </div>
    <Tabs key={data ? "ready" : "loading"} defaultValue="recipes">
      <TabsList className="flex w-full flex-wrap justify-start"><TabsTrigger value="recipes">Recettes</TabsTrigger><TabsTrigger value="runs">Productions</TabsTrigger></TabsList>
      <TabsContent value="recipes" className="mt-4">
        {isLoading ? <p className="text-sm text-muted-foreground">Chargement…</p> : recipes.length ? <div className="grid gap-3 md:grid-cols-2">{recipes.map(recipe => <RecipeCard key={recipe.id} recipe={recipe} hideCosts={hideCosts} canProduce={canProduce} canManage={canManage} onProduce={() => setProducing(recipe)} onEdit={() => setEditing(recipe)} />)}</div>
          : <Card className="gap-0 border-dashed border-border bg-card py-0 shadow-none"><CardContent className="space-y-2 p-8 text-center"><BookOpen className="mx-auto h-8 w-8 text-muted-foreground" /><p className="font-semibold text-foreground">Aucune recette</p><p className="mx-auto max-w-md text-sm text-muted-foreground">Créez d’abord le produit fini et ses ingrédients dans Produits (farine en kg, levure, sachets…), puis décrivez ici ce qu’il faut pour une fournée.</p>{canManage && <Button size="sm" className="mt-2" onClick={() => setEditing("new")}><Plus className="mr-1.5 h-4 w-4" />Nouvelle recette</Button>}</CardContent></Card>}
      </TabsContent>
      <TabsContent value="runs" className="mt-4"><RunsPanel hideCosts={hideCosts} canProduce={canProduce} /></TabsContent>
    </Tabs>
    {editing && <RecipeDialog recipe={editing === "new" ? null : editing} warehouseId={warehouseId} onClose={() => setEditing(null)} />}
    {producing && warehouseId && <ProduceDialog recipe={producing} warehouseId={warehouseId} warehouseName={warehouses.find(warehouse => warehouse.id === warehouseId)?.name ?? ""} hideCosts={hideCosts} onClose={() => setProducing(null)} />}
  </div>;
}

function RecipeCard({ recipe, hideCosts, canProduce, canManage, onProduce, onEdit }: { recipe: RecipeRow; hideCosts: boolean; canProduce: boolean; canManage: boolean; onProduce: () => void; onEdit: () => void }) {
  const utils = trpc.useUtils();
  const remove = trpc.production.removeRecipe.useMutation({ onSuccess: async () => { await utils.production.invalidate(); toast.success("Recette supprimée."); }, onError: error => toast.error(error.message) });
  const margin = recipe.retailPriceCents > 0 && recipe.estimatedUnitCostCents > 0 ? Math.round(((recipe.retailPriceCents - recipe.estimatedUnitCostCents) / recipe.retailPriceCents) * 100) : null;
  const limiting = recipe.items.filter(item => item.stock < item.quantity);
  return <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-3 p-5">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0"><p className="font-semibold text-foreground">{recipe.productName}{recipe.mode === "sale" && <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">Déduit à la vente</span>}{!recipe.active && <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">Désactivée</span>}</p><p className="text-xs text-muted-foreground">Pour {formatQuantity(recipe.yieldQuantity)} {recipe.unit}{recipe.mode === "sale" ? " · ingrédients sortis à chaque encaissement" : ` · en stock : ${formatQuantity(recipe.stock)}`}</p></div>
      {canManage && <div className="flex shrink-0 gap-1"><Button size="icon" variant="ghost" aria-label={`Modifier la recette ${recipe.productName}`} onClick={onEdit}><Edit3 className="h-4 w-4" /></Button><Button size="icon" variant="ghost" aria-label={`Supprimer la recette ${recipe.productName}`} disabled={remove.isPending} onClick={() => { if (window.confirm(`Supprimer la recette de « ${recipe.productName} » ? L’historique des productions est conservé.`)) remove.mutate({ id: recipe.id }); }}><Trash2 className="h-4 w-4 text-destructive" /></Button></div>}
    </div>
    <ul className="space-y-1 text-sm">{recipe.items.map(item => <li key={item.id} className="flex justify-between gap-3"><span className="min-w-0 truncate text-foreground">{item.name}</span><span className={`shrink-0 ${item.stock < item.quantity ? "font-medium text-warning" : "text-muted-foreground"}`}>{formatQuantity(item.quantity)} {item.unit}</span></li>)}</ul>
    {!hideCosts && <p className="text-xs text-muted-foreground">Coût de revient estimé : <span className="font-semibold text-foreground">{formatCurrency(recipe.estimatedUnitCostCents)}</span> / {recipe.unit}{recipe.extraCostCents ? ` (dont frais ${formatCurrency(recipe.extraCostCents)} ${recipe.mode === "sale" ? `pour ${formatQuantity(recipe.yieldQuantity)} ${recipe.unit}` : "par fournée"})` : ""}{margin !== null && <> · prix de vente {formatCurrency(recipe.retailPriceCents)} · <span className={margin < 0 ? "font-semibold text-destructive" : "font-semibold text-success"}>marge {margin} %</span></>}</p>}
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
      <p className={`text-xs ${recipe.producible > 0 ? "text-muted-foreground" : "font-medium text-warning"}`}>{recipe.producible > 0 ? <>{recipe.mode === "sale" ? "Vendable avec le stock : " : "Productible avec le stock : "}<span className="font-semibold text-foreground">{formatQuantity(recipe.producible)} {recipe.unit}</span></> : <><AlertTriangle className="mr-1 inline h-3.5 w-3.5" />Manque : {limiting.map(item => item.name).join(", ") || "ingrédients"}</>}</p>
      {canProduce && recipe.mode === "production" && <Button size="sm" disabled={!recipe.active} onClick={onProduce}><Factory className="mr-1.5 h-4 w-4" />Produire</Button>}
    </div>
  </CardContent></Card>;
}

function RecipeDialog({ recipe, warehouseId, onClose }: { recipe: RecipeRow | null; warehouseId: number | null; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data: productList } = trpc.products.list.useQuery({ warehouseId: warehouseId ?? undefined, includeUnlisted: true });
  const products = useMemo(() => (productList ?? []).filter(product => product.productType !== "service" && product.productType !== "serial"), [productList]);
  const options = products.map(product => ({ value: String(product.id), label: product.name, hint: `${product.reference} · ${product.unit}`, keywords: [product.reference] }));
  const [productId, setProductId] = useState(recipe ? String(recipe.productId) : "");
  const [yieldQuantity, setYieldQuantity] = useState(recipe ? String(recipe.yieldQuantity).replace(".", ",") : "");
  const [extraCost, setExtraCost] = useState(recipe ? fromCents(recipe.extraCostCents) : "");
  const [note, setNote] = useState(recipe?.note ?? "");
  const [active, setActive] = useState(recipe?.active ?? true);
  const [mode, setMode] = useState<"production" | "sale">(recipe?.mode ?? "production");
  const [items, setItems] = useState<Array<{ key: number; productId: string; quantity: string }>>(recipe ? recipe.items.map((item, index) => ({ key: index, productId: String(item.productId), quantity: String(item.quantity).replace(".", ",") })) : [{ key: 0, productId: "", quantity: "" }]);
  const nextKey = useRef(items.length + 1);
  const output = products.find(product => String(product.id) === productId);
  const save = trpc.production.saveRecipe.useMutation({ onSuccess: async () => { await utils.production.invalidate(); toast.success(recipe ? "Recette modifiée." : "Recette créée."); onClose(); }, onError: error => toast.error(error.message) });
  const submit = () => {
    const parsedYield = parseQuantity(yieldQuantity);
    if (!productId || !parsedYield) { toast.error("Choisissez le produit fini et la quantité obtenue."); return; }
    const lines = items.filter(item => item.productId).map(item => ({ productId: Number(item.productId), quantity: parseQuantity(item.quantity) ?? 0 }));
    if (!lines.length || lines.some(line => !(line.quantity > 0))) { toast.error("Indiquez la quantité de chaque ingrédient."); return; }
    save.mutate({ id: recipe?.id, productId: Number(productId), yieldQuantity: parsedYield, extraCostCents: toCents(extraCost), mode, note: note.trim() || null, active, items: lines });
  };
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader><DialogTitle>{recipe ? `Recette de ${recipe.productName}` : "Nouvelle recette"}</DialogTitle><DialogDescription>Ce qu’il faut pour une fournée ou une portion. Les quantités sont dans l’unité de stock de chaque produit (kg, litre, sachet…).</DialogDescription></DialogHeader>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
          <div><Label className="text-xs text-muted-foreground">Produit fabriqué</Label><SearchableSelect ariaLabel="Produit fabriqué" value={productId} onValueChange={setProductId} options={options} placeholder="Choisir le produit fini" /></div>
          <div><Label htmlFor="recipe-yield" className="text-xs text-muted-foreground">{mode === "sale" ? "Portions" : "Quantité obtenue"}{output ? ` (${output.unit})` : ""}</Label><Input id="recipe-yield" inputMode="decimal" value={yieldQuantity} onChange={event => setYieldQuantity(event.target.value)} placeholder={mode === "sale" ? "1" : "50"} /></div>
        </div>
        <div role="radiogroup" aria-label="Utilisation de la recette" className="grid gap-2 sm:grid-cols-2">
          {([["production", "Produit à l’avance", "Boulangerie, savonnerie, jus : on produit une fournée, le produit fini entre en stock puis se vend."], ["sale", "Déduit à la vente", "Restaurant, snack, menus, paniers garnis : pas de stock propre, les ingrédients sortent à chaque encaissement."]] as const).map(([value, title, hint]) => <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => setMode(value)} className={`rounded-xl border p-3 text-left transition-colors ${mode === value ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border hover:bg-accent/50"}`}><p className="text-sm font-semibold text-foreground">{title}</p><p className="mt-0.5 text-xs text-muted-foreground">{hint}</p></button>)}
        </div>
        {mode === "sale" && <p className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">Indiquez les ingrédients d’une portion (quantité obtenue : 1) ou d’une marmite (quantité obtenue : 20 plats). Pour les ingrédients comptés à la pièce, chaque vente arrondit à l’unité supérieure : préférez les kg ou litres pour les petites quantités. Le prix d’achat du produit suit le coût des ingrédients, pour des marges justes.</p>}
        <fieldset className="space-y-2 rounded-xl border border-border p-3">
          <legend className="px-1 text-sm font-semibold text-foreground">Ingrédients et composants</legend>
          {items.map((item, index) => { const component = products.find(product => String(product.id) === item.productId); return <div key={item.key} className="grid grid-cols-[minmax(0,1fr)_110px_auto] items-end gap-2">
            <div>{index === 0 && <Label className="text-xs text-muted-foreground">Produit</Label>}<SearchableSelect ariaLabel={`Composant ${index + 1}`} value={item.productId} onValueChange={value => setItems(items.map(row => row.key === item.key ? { ...row, productId: value } : row))} options={options.filter(option => option.value !== productId)} placeholder="Choisir" /></div>
            <div>{index === 0 && <Label className="text-xs text-muted-foreground">Quantité</Label>}<div className="relative"><Input aria-label={`Quantité du composant ${index + 1}`} inputMode="decimal" value={item.quantity} onChange={event => setItems(items.map(row => row.key === item.key ? { ...row, quantity: event.target.value } : row))} className={component ? "pr-10" : ""} />{component && <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{component.unit}</span>}</div></div>
            <Button type="button" size="icon" variant="ghost" aria-label={`Retirer le composant ${index + 1}`} disabled={items.length === 1} onClick={() => setItems(items.filter(row => row.key !== item.key))}><Trash2 className="h-4 w-4" /></Button>
          </div>; })}
          <Button type="button" size="sm" variant="outline" onClick={() => setItems([...items, { key: nextKey.current++, productId: "", quantity: "" }])}><Plus className="mr-1.5 h-4 w-4" />Ajouter un ingrédient</Button>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label htmlFor="recipe-extra" className="text-xs text-muted-foreground">{mode === "sale" ? `Autres frais (${currencyLabel()})` : `Autres frais par fournée (${currencyLabel()})`}</Label><Input id="recipe-extra" inputMode="decimal" value={extraCost} onChange={event => setExtraCost(event.target.value)} placeholder="Gaz, électricité, main-d’œuvre…" /></div>
          <div><Label htmlFor="recipe-note" className="text-xs text-muted-foreground">Note</Label><Input id="recipe-note" value={note} maxLength={300} onChange={event => setNote(event.target.value)} placeholder="Temps de cuisson, consignes…" /></div>
        </div>
        {recipe && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={active} onChange={event => setActive(event.target.checked)} />{mode === "sale" ? "Recette active (ingrédients déduits à la vente)" : "Recette active (proposée pour produire)"}</label>}
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button onClick={submit} disabled={save.isPending}>{save.isPending ? "Enregistrement…" : "Enregistrer"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function ProduceDialog({ recipe, warehouseId, warehouseName, hideCosts, onClose }: { recipe: RecipeRow; warehouseId: number; warehouseName: string; hideCosts: boolean; onClose: () => void }) {
  const utils = trpc.useUtils();
  const operationId = useRef(createOperationId("prd"));
  const [planned, setPlanned] = useState(String(recipe.yieldQuantity));
  const [produced, setProduced] = useState(String(recipe.yieldQuantity));
  const [producedTouched, setProducedTouched] = useState(false);
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [extraCost, setExtraCost] = useState<string | null>(null);
  const [lotNumber, setLotNumber] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [note, setNote] = useState("");
  const [updatePrice, setUpdatePrice] = useState(true);
  const plannedQuantity = parseQuantity(planned) ?? 0;
  const producedQuantity = parseQuantity(produced) ?? 0;
  const scaled = scaleRecipe(recipe.items, recipe.yieldQuantity, plannedQuantity);
  const components = scaled.map(item => ({ ...item, consumed: overrides[item.productId] !== undefined ? parseQuantity(overrides[item.productId]) ?? 0 : item.required }));
  const extraCents = extraCost === null ? scaledExtraCost(recipe.extraCostCents, recipe.yieldQuantity, plannedQuantity) : toCents(extraCost);
  const cost = productionCost(components.map(item => ({ quantity: item.consumed, unitCostCents: item.unitCostCents })), extraCents, producedQuantity);
  const missing = components.filter(item => item.consumed > item.stock);
  const isLot = recipe.productType === "lot";
  const produce = trpc.production.produce.useMutation({
    onSuccess: async result => { await Promise.all([utils.production.invalidate(), utils.products.invalidate()]); toast.success(`${result.number} : ${formatQuantity(producedQuantity)} ${recipe.unit} de ${recipe.productName} entrés en stock.`); onClose(); },
    onError: error => toast.error(error.message),
  });
  const submit = () => {
    if (!(plannedQuantity > 0) || !(producedQuantity > 0)) { toast.error("Indiquez la quantité à produire et la quantité obtenue."); return; }
    if (isLot && (!lotNumber.trim() || !expiryDate)) { toast.error("Indiquez le numéro de lot et la date de péremption."); return; }
    produce.mutate({ operationId: operationId.current, recipeId: recipe.id, warehouseId, plannedQuantity, producedQuantity, components: components.map(item => ({ productId: item.productId, quantity: item.consumed })), extraCostCents: extraCents, lotNumber: isLot ? lotNumber.trim() : null, expiryDate: isLot ? expiryDate : null, note: note.trim() || null, updatePurchasePrice: !hideCosts && updatePrice });
  };
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
      <DialogHeader><DialogTitle><Factory className="mr-2 inline h-5 w-5 text-primary" />Produire : {recipe.productName}</DialogTitle><DialogDescription>Les ingrédients sortent du stock de {warehouseName || "l’entrepôt"} et le produit fini y entre.</DialogDescription></DialogHeader>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label htmlFor="produce-planned" className="text-xs text-muted-foreground">Quantité à produire ({recipe.unit})</Label><Input id="produce-planned" inputMode="decimal" value={planned} onChange={event => { setPlanned(event.target.value); if (!producedTouched) setProduced(event.target.value); }} /><p className="mt-1 text-xs text-muted-foreground">Possible avec le stock : {formatQuantity(recipe.producible)}</p></div>
          <div><Label htmlFor="produce-produced" className="text-xs text-muted-foreground">Quantité obtenue ({recipe.unit})</Label><Input id="produce-produced" inputMode="decimal" value={produced} onChange={event => { setProduced(event.target.value); setProducedTouched(true); }} /><p className="mt-1 text-xs text-muted-foreground">Moins si des pièces sont ratées ou cassées.</p></div>
        </div>
        <fieldset className="rounded-xl border border-border p-3">
          <legend className="px-1 text-sm font-semibold text-foreground">Ingrédients consommés</legend>
          <div className="space-y-2">{components.map(item => <div key={item.productId} className="grid grid-cols-[minmax(0,1fr)_120px] items-center gap-2">
            <div className="min-w-0"><p className="truncate text-sm text-foreground">{item.name}</p><p className={`text-xs ${item.consumed > item.stock ? "font-medium text-destructive" : "text-muted-foreground"}`}>En stock : {formatQuantity(item.stock)} {item.unit}{!hideCosts && item.unitCostCents ? ` · ${formatCurrency(item.unitCostCents)} / ${item.unit}` : ""}</p></div>
            <div className="relative"><Input aria-label={`Consommé : ${item.name}`} inputMode="decimal" value={overrides[item.productId] ?? formatQuantity(item.required).replace(/\s/g, "")} onChange={event => setOverrides({ ...overrides, [item.productId]: event.target.value })} className="pr-10" /><span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{item.unit}</span></div>
          </div>)}</div>
          <p className="mt-2 text-xs text-muted-foreground">Calculé d’après la recette ; corrigez si la consommation réelle diffère.</p>
        </fieldset>
        {missing.length > 0 && <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Stock insuffisant : {missing.map(item => `${item.name} (manque ${formatQuantity(item.consumed - item.stock)} ${item.unit})`).join(", ")}.</p>}
        {isLot && <div className="grid gap-3 sm:grid-cols-2"><div><Label htmlFor="produce-lot" className="text-xs text-muted-foreground">Numéro de lot</Label><Input id="produce-lot" value={lotNumber} maxLength={80} onChange={event => setLotNumber(event.target.value)} placeholder={`L${localDay(new Date()).replace(/-/g, "")}`} /></div><div><Label htmlFor="produce-expiry" className="text-xs text-muted-foreground">Date de péremption</Label><Input id="produce-expiry" type="date" value={expiryDate} onChange={event => setExpiryDate(event.target.value)} /></div></div>}
        <div className="grid gap-3 sm:grid-cols-2">
          {!hideCosts && <div><Label htmlFor="produce-extra" className="text-xs text-muted-foreground">Autres frais ({currencyLabel()})</Label><Input id="produce-extra" inputMode="decimal" value={extraCost ?? fromCents(extraCents)} onChange={event => setExtraCost(event.target.value)} placeholder="0" /></div>}
          <div className={hideCosts ? "sm:col-span-2" : ""}><Label htmlFor="produce-note" className="text-xs text-muted-foreground">Note</Label><Input id="produce-note" value={note} maxLength={300} onChange={event => setNote(event.target.value)} placeholder="Fournée du matin…" /></div>
        </div>
        {!hideCosts && <div className="rounded-xl bg-muted/50 p-3 text-sm">
          <p className="flex justify-between"><span className="text-muted-foreground">Ingrédients</span><span>{formatCurrency(cost.componentsCostCents)}</span></p>
          <p className="flex justify-between"><span className="text-muted-foreground">Autres frais</span><span>{formatCurrency(extraCents)}</span></p>
          <p className="mt-1 flex justify-between border-t border-border pt-1 font-semibold"><span>Coût de revient</span><span>{formatCurrency(cost.unitCostCents)} / {recipe.unit}</span></p>
          <label className="mt-2 flex items-start gap-2 text-xs text-muted-foreground"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={updatePrice} onChange={event => setUpdatePrice(event.target.checked)} /><span>Mettre à jour le prix d’achat de « {recipe.productName} » avec ce coût (sert au calcul des marges sur les ventes).</span></label>
        </div>}
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button onClick={submit} disabled={produce.isPending || missing.length > 0}>{produce.isPending ? "Production…" : "Valider la production"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function RunsPanel({ hideCosts, canProduce }: { hideCosts: boolean; canProduce: boolean }) {
  const utils = trpc.useUtils();
  const today = localDay(new Date());
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const { data: runs = [], isLoading } = trpc.production.runs.useQuery({ from, to });
  const [expanded, setExpanded] = useState<number | null>(null);
  const cancel = trpc.production.cancel.useMutation({ onSuccess: async () => { await Promise.all([utils.production.invalidate(), utils.products.invalidate()]); toast.success("Production annulée : stocks rétablis."); }, onError: error => toast.error(error.message) });
  const exportCsv = () => downloadCsv(`productions-${from}-${to}.csv`, ["Numéro", "Date", "Produit", "Entrepôt", "Prévu", "Obtenu", "Unité", ...(hideCosts ? [] : ["Coût ingrédients", "Autres frais", "Coût unitaire"]), "Lot", "Péremption", "Statut", "Par", "Note"],
    runs.map(run => [run.number, dateTime(run.createdAt), run.productName, run.warehouseName, formatQuantity(run.plannedQuantity), formatQuantity(run.producedQuantity), run.unit, ...(hideCosts ? [] : [run.componentsCostCents / 100, run.extraCostCents / 100, run.unitCostCents / 100]), run.lotNumber, run.expiryDate, run.status === "done" ? "Réalisée" : `Annulée : ${run.cancelReason ?? ""}`, run.userName, run.note]));
  return <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-4 p-5">
    <div className="flex flex-wrap items-end gap-3">
      <div><Label htmlFor="runs-from" className="text-xs text-muted-foreground">Du</Label><Input id="runs-from" type="date" value={from} max={to} onChange={event => setFrom(event.target.value)} /></div>
      <div><Label htmlFor="runs-to" className="text-xs text-muted-foreground">Au</Label><Input id="runs-to" type="date" value={to} min={from} onChange={event => setTo(event.target.value)} /></div>
      <Button size="sm" variant="outline" disabled={!runs.length} onClick={exportCsv}><FileDown className="mr-1.5 h-4 w-4" />Exporter CSV</Button>
    </div>
    {isLoading ? <p className="text-sm text-muted-foreground">Chargement…</p> : runs.length ? <div className="divide-y divide-border rounded-xl border border-border">{runs.map(run => <div key={run.id} className={`px-4 py-3 text-sm ${run.status === "cancelled" ? "opacity-60" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="min-w-0 text-left" onClick={() => setExpanded(expanded === run.id ? null : run.id)} aria-expanded={expanded === run.id}>
          <p className="font-medium text-foreground">{run.productName} · {formatQuantity(run.producedQuantity)} {run.unit}{run.producedQuantity < run.plannedQuantity && <span className="ml-1 text-xs text-warning">(prévu {formatQuantity(run.plannedQuantity)})</span>}{run.status === "cancelled" && <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs">Annulée</span>}</p>
          <p className="text-xs text-muted-foreground">{run.number} · {dateTime(run.createdAt)} · {run.warehouseName}{run.userName ? ` · ${run.userName}` : ""}{run.lotNumber ? ` · lot ${run.lotNumber}` : ""}</p>
        </button>
        <div className="flex items-center gap-3">{!hideCosts && <span className="text-xs text-muted-foreground">{formatCurrency(run.unitCostCents)} / {run.unit}</span>}{canProduce && run.status === "done" && <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => { const reason = window.prompt(`Annuler ${run.number} ? Le produit fini ressort du stock et les ingrédients y reviennent.\nMotif :`); if (reason && reason.trim().length >= 3) cancel.mutate({ id: run.id, reason: reason.trim() }); else if (reason !== null) toast.error("Indiquez le motif de l’annulation."); }}><Undo2 className="mr-1 h-4 w-4" />Annuler</Button>}</div>
      </div>
      {expanded === run.id && <ul className="mt-2 space-y-1 rounded-lg bg-muted/40 p-3 text-xs">{run.items.map(item => <li key={item.productId} className="flex justify-between gap-3"><span>{item.productName}</span><span className="text-muted-foreground">{formatQuantity(item.quantity)} {item.unit}{hideCosts ? "" : ` · ${formatCurrency(item.totalCostCents)}`}</span></li>)}{!hideCosts && run.extraCostCents > 0 && <li className="flex justify-between gap-3"><span>Autres frais</span><span className="text-muted-foreground">{formatCurrency(run.extraCostCents)}</span></li>}{run.note && <li className="pt-1 text-muted-foreground">Note : {run.note}</li>}{run.cancelReason && <li className="pt-1 text-muted-foreground">Motif d’annulation : {run.cancelReason}</li>}</ul>}
    </div>)}</div> : <p className="py-6 text-center text-sm text-muted-foreground">Aucune production sur cette période.</p>}
  </CardContent></Card>;
}
