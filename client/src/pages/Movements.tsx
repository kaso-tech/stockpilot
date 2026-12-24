import { SerialChooser, SerialEntry, serialInputError } from "@/components/SerialFields";
import { formatQuantity, parseQuantity, quantityError, roundQty } from "@shared/quantity";
import { packagingLabel, plural, stockBreakdownLabel } from "@shared/packaging";
import { parseSerialList } from "@shared/serials";
import { can } from "@shared/permissions";
import { SearchableSelect } from "@/components/SearchableSelect";
import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDate, formatSignedQuantity, movementLabels } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { ArrowDownToLine, ArrowUpFromLine, SlidersHorizontal } from "lucide-react";
import { useEffect, useState, useMemo } from "react";
import { toast } from "sonner";

type MovementType = "entry" | "exit" | "adjustment";

export default function Movements() {
  const { user } = useAuth();
  const canManage = can(user?.role, "stock.adjust", user?.permissions);
  const { activeWarehouseId, activeWarehouse, setActiveWarehouseId, singleWarehouse } = useActiveWarehouse();
  const { data: settings } = trpc.commerce.settings.get.useQuery();
  const canCorrectStock = !canManage && Boolean(settings?.sellerCanCorrectStock);
  const canRecordMovement = canManage || canCorrectStock;
  const utils = trpc.useUtils();
  const { data: warehouses = [] } = trpc.warehouses.list.useQuery();
  const [warehouseId, setWarehouseId] = useState("unselected");
  useEffect(() => { if (warehouseId === "unselected" && warehouses.length) setWarehouseId(String(warehouses.find(warehouse => warehouse.isDefault)?.id ?? warehouses.find(warehouse => warehouse.active)?.id ?? "unselected")); }, [warehouseId, warehouses]);
  useEffect(() => { if (canManage && activeWarehouseId) { setWarehouseId(String(activeWarehouseId)); setProductId(""); } }, [activeWarehouseId, canManage]);
  const effectiveWarehouseId = canManage ? activeWarehouseId : warehouseId !== "unselected" ? Number(warehouseId) : null;
  const { data: catalogProducts = [] } = trpc.products.list.useQuery(effectiveWarehouseId ? { warehouseId: effectiveWarehouseId, includeUnlisted: true } : undefined, { enabled: canRecordMovement });
  // Les services n'ont pas de stock : ni achat, ni transfert, ni mouvement.
  const products = useMemo(() => catalogProducts.filter(product => product.productType !== "service"), [catalogProducts]);
  const { data: suppliers = [] } = trpc.suppliers.list.useQuery(undefined, { enabled: canManage });
  const { data: movements = [], isLoading } = trpc.movements.list.useQuery(effectiveWarehouseId ? { warehouseId: effectiveWarehouseId } : undefined);
  const [productId, setProductId] = useState("");
  const [supplierId, setSupplierId] = useState("none");
  const [type, setType] = useState<MovementType>("entry");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [lotNumber, setLotNumber] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const selectedProduct = products.find(product => product.id === Number(productId));
  // Saisie en cartons (ou autre conditionnement) : la quantité envoyée reste en unités de base.
  const [countIn, setCountIn] = useState("");
  const countPackaging = countIn ? selectedProduct?.packagings.find(item => item.id === Number(countIn)) ?? null : null;
  const typedQuantity = parseQuantity(quantity) ?? 0;
  const baseQuantity = roundQty(typedQuantity * (countPackaging?.unitsPerPackage ?? 1));
  useEffect(() => { setCountIn(""); }, [productId]);
  const effectiveType: MovementType = canManage ? type : "adjustment";
  // Produit suivi par lot : toute entrée de stock précise son lot et sa date de péremption.
  const needsLot = selectedProduct?.productType === "lot" && (effectiveType === "entry" || (effectiveType === "adjustment" && typedQuantity > 0));
  // Produit à numéros de série : chaque unité qui entre est saisie, chaque unité qui sort est choisie.
  const [serialsText, setSerialsText] = useState("");
  const [chosenSerials, setChosenSerials] = useState<string[]>([]);
  const serialProduct = selectedProduct?.productType === "serial";
  const serialIn = serialProduct && (effectiveType === "entry" || (effectiveType === "adjustment" && typedQuantity > 0));
  useEffect(() => { setSerialsText(""); setChosenSerials([]); }, [productId, type]);
  const serialOut = serialProduct && !serialIn && (effectiveType === "exit" || (effectiveType === "adjustment" && typedQuantity < 0));
  const createMovement = trpc.movements.create.useMutation({
    onSuccess: () => {
      utils.movements.list.invalidate();
      utils.products.invalidate();
      utils.dashboard.get.invalidate();
      utils.expiry.invalidate();
      setQuantity("");
      setReason("");
      setLotNumber("");
      setExpiryDate("");
      setSerialsText("");
      setChosenSerials([]);
      toast.success(canManage ? "Mouvement enregistré." : "Correction de stock enregistrée.");
    },
    onError: error => toast.error(error.message),
  });
  const submit = () => {
    if (!productId || !quantity || !reason) return toast.error("Sélectionnez un produit, une quantité et un motif.");
    if (!typedQuantity) return toast.error("Saisissez une quantité valide (ex. 2 ou 2,5).");
    { const invalid = selectedProduct ? quantityError(countPackaging ? { decimalQuantities: false, name: countPackaging.name } : selectedProduct, Math.abs(typedQuantity)) : null; if (invalid) return toast.error(invalid); }
    if (!effectiveWarehouseId) return toast.error("Sélectionnez un entrepôt.");
    if (needsLot && (!lotNumber.trim() || !expiryDate)) return toast.error("Indiquez le numéro de lot et la date de péremption.");
    const incoming = parseSerialList(serialsText);
    if (serialIn) { const error = serialInputError(incoming, Math.abs(typedQuantity)); if (error) return toast.error(error); }
    createMovement.mutate({ productId: Number(productId), warehouseId: effectiveWarehouseId, supplierId: canManage && supplierId !== "none" ? Number(supplierId) : null, type: effectiveType, quantity: baseQuantity, reason: countPackaging ? `${reason} — ${Math.abs(typedQuantity)} × ${packagingLabel(countPackaging, selectedProduct!.unit)}` : reason, ...(needsLot ? { lotNumber: lotNumber.trim(), expiryDate } : {}), ...(serialIn ? { serialNumbers: incoming } : serialOut && chosenSerials.length ? { serialNumbers: chosenSerials } : {}) });
  };

  const registry = <Card className="border-border bg-card shadow-none gap-0 py-0"><CardContent className="p-0"><div className="border-b border-border px-5 py-5"><p className="text-sm font-semibold text-foreground">Registre des mouvements</p><p className="mt-1 text-xs text-faint">Chaque ligne contient le niveau avant et après opération.</p></div>{isLoading ? <div className="px-5 py-12 text-center text-sm text-faint">Chargement des mouvements…</div> : movements.length === 0 ? <div className="px-5 py-16 text-center"><p className="font-medium text-muted-foreground">Aucun mouvement enregistré</p><p className="mt-1 text-xs text-faint">{canRecordMovement ? "Utilisez le formulaire pour tracer votre première opération." : "Les mouvements enregistrés apparaîtront ici."}</p></div> : <div className="overflow-x-auto"><table className="w-full min-w-[800px] text-left"><thead className="bg-muted text-xs font-semibold text-muted-foreground"><tr><th className="px-5 py-3">Produit</th><th className="px-4 py-3">Mouvement</th><th className="px-4 py-3">Variation</th><th className="px-4 py-3">Avant → après</th><th className="px-5 py-3 text-right">Horodatage</th></tr></thead><tbody className="divide-y divide-border">{movements.map(movement => <tr key={movement.id} className="text-sm hover:bg-accent"><td className="px-5 py-4"><p className="font-medium text-foreground">{movement.productName}</p><p className="mt-0.5 text-xs text-faint">{movement.reason}</p></td><td className="px-4 py-4"><Badge className={`border-0 ${movement.type === "entry" ? "bg-success-soft text-success" : movement.type === "exit" ? "bg-destructive-soft text-destructive" : "bg-info-soft text-info"}`}>{movementLabels[movement.type]}</Badge></td><td className={`px-4 py-4 font-semibold ${movement.quantity >= 0 ? "text-success" : "text-destructive"}`}>{formatSignedQuantity(movement.quantity)}</td><td className="px-4 py-4 text-muted-foreground">{formatQuantity(movement.previousQuantity)} <span className="px-1 text-faint">→</span> {formatQuantity(movement.resultingQuantity)}</td><td className="px-5 py-4 text-right text-xs text-faint">{formatDate(movement.occurredAt, true)}</td></tr>)}</tbody></table></div>}</CardContent></Card>;

  return <div className="mx-auto max-w-[1500px] space-y-6"><header><h1 className="text-[22px] font-bold tracking-tight text-foreground">Mouvements de stock</h1>{canManage && <p className="mt-1.5 text-sm text-muted-foreground">Registre et mouvements appliqués à l’entrepôt actif : <span className="font-medium text-foreground">{activeWarehouse?.name ?? "Chargement…"}</span></p>}</header>{!canManage && <Card className="border-primary/20 bg-primary/[0.06] shadow-none gap-0 py-0"><CardContent className="flex items-center gap-3 p-4"><span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary"><SlidersHorizontal className="h-5 w-5" /></span><div><p className="text-sm font-semibold text-foreground">{canCorrectStock ? "Correction de stock autorisée" : "Consultation des mouvements"}</p><p className="mt-0.5 text-xs text-muted-foreground">{canCorrectStock ? "Vous pouvez uniquement enregistrer un ajustement sans fournisseur. Les entrées et sorties restent réservées à l’administrateur." : "Votre rôle vendeur permet de suivre le registre sans enregistrer ni corriger le stock."}</p></div></CardContent></Card>}<section className={canRecordMovement ? "grid gap-6 xl:grid-cols-[390px_minmax(0,1fr)]" : ""}>{canRecordMovement && <Card className="h-fit border-border bg-card shadow-none gap-0 py-0"><CardContent className="p-5"><div className="mb-5 flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary"><SlidersHorizontal className="h-5 w-5" /></span><div><p className="text-sm font-semibold text-foreground">{canManage ? "Nouveau mouvement" : "Correction de stock"}</p><p className="text-xs text-faint">{canManage ? "Mise à jour instantanée du stock" : "Ajustement tracé dans le journal"}</p></div></div><div className="space-y-4">{!singleWarehouse && <Field label="Entrepôt">{canManage ? <Select value={activeWarehouseId ? String(activeWarehouseId) : ""} onValueChange={value => setActiveWarehouseId(Number(value))}><SelectTrigger aria-label="Entrepôt actif"><SelectValue placeholder="Choisir un entrepôt" /></SelectTrigger><SelectContent>{warehouses.filter(warehouse => warehouse.active).map(warehouse => <SelectItem key={warehouse.id} value={String(warehouse.id)}>{warehouse.name}{warehouse.isDefault ? " · Principal" : ""}</SelectItem>)}</SelectContent></Select> : <Select value={warehouseId} onValueChange={value => { setWarehouseId(value); setProductId(""); }}><SelectTrigger><SelectValue placeholder="Choisir un entrepôt" /></SelectTrigger><SelectContent><SelectItem value="unselected">Choisir un entrepôt</SelectItem>{warehouses.filter(warehouse => warehouse.active).map(warehouse => <SelectItem key={warehouse.id} value={String(warehouse.id)}>{warehouse.name}{warehouse.isDefault ? " · Principal" : ""}</SelectItem>)}</SelectContent></Select>}</Field>}{canManage && <Field label="Type de mouvement"><Select value={type} onValueChange={value => setType(value as MovementType)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="entry">Entrée en stock</SelectItem><SelectItem value="exit">Sortie de stock</SelectItem><SelectItem value="adjustment">Ajustement</SelectItem></SelectContent></Select></Field>}<Field label="Produit"><SearchableSelect ariaLabel="Produit" value={productId} onValueChange={setProductId} placeholder="Choisir un produit" searchPlaceholder="Nom ou référence du produit" options={products.map(product => ({ value: String(product.id), label: product.name, hint: `${product.reference} · stock ${formatQuantity(product.quantity)} ${product.unit}`, keywords: [product.reference, product.category] }))} />{selectedProduct && <p className="pt-1 text-xs text-faint">Stock disponible : <span className="font-medium text-muted-foreground">{formatQuantity(selectedProduct.quantity)} {selectedProduct.unit}</span>{stockBreakdownLabel(selectedProduct.quantity, selectedProduct.packagings, selectedProduct.unit) ? ` · ${stockBreakdownLabel(selectedProduct.quantity, selectedProduct.packagings, selectedProduct.unit)}` : ""}</p>}</Field><Field label="Quantité"><div className="flex gap-2"><Input type="text" inputMode={selectedProduct?.decimalQuantities && !countPackaging ? "decimal" : "numeric"} value={quantity} onChange={event => setQuantity(event.target.value.replace(/[^\d,.-]/g, ""))} placeholder={effectiveType === "adjustment" ? (selectedProduct?.decimalQuantities ? "Ex. -0,5 ou 2,5" : "Ex. -2 ou 5") : selectedProduct?.decimalQuantities ? "Ex. 12,5" : "Ex. 20"} />{selectedProduct && selectedProduct.packagings.length > 0 && <select aria-label="Compter en" value={countIn} onChange={event => setCountIn(event.target.value)} className="h-9 max-w-[55%] rounded-md border border-border bg-background px-2 text-sm text-foreground"><option value="">{plural(selectedProduct.unit, 2)}</option>{selectedProduct.packagings.map(item => <option key={item.id} value={item.id}>{plural(item.name.toLowerCase(), 2)} de {item.unitsPerPackage}</option>)}</select>}</div>{countPackaging && typedQuantity !== 0 && Number.isFinite(baseQuantity) && <p className="pt-1 text-xs text-primary">= {Math.abs(baseQuantity)} {plural(selectedProduct!.unit, Math.abs(baseQuantity))}</p>}</Field>{serialIn && <div className="sm:col-span-2"><SerialEntry value={serialsText} expected={Math.abs(typedQuantity) || undefined} onChange={(text, serials) => { setSerialsText(text); setQuantity(String(effectiveType === "adjustment" ? Math.max(1, serials.length) : serials.length || "")); }} /></div>}{serialOut && effectiveWarehouseId && <div className="sm:col-span-2"><SerialChooser productId={Number(productId)} warehouseId={effectiveWarehouseId} selected={chosenSerials} max={Math.abs(typedQuantity) || undefined} onChange={serials => { setChosenSerials(serials); if (serials.length > Math.abs(typedQuantity || 0)) setQuantity(String(effectiveType === "adjustment" ? -serials.length : serials.length)); }} /></div>}{needsLot && <><Field label="Numéro de lot *"><Input value={lotNumber} maxLength={80} onChange={event => setLotNumber(event.target.value)} placeholder="Ex. LP-2027-A" /></Field><Field label="Date de péremption *"><Input type="date" value={expiryDate} onChange={event => setExpiryDate(event.target.value)} /></Field></>}{canManage && <Field label="Fournisseur (optionnel)"><SearchableSelect ariaLabel="Fournisseur" value={supplierId} onValueChange={setSupplierId} placeholder="Sans fournisseur" searchPlaceholder="Nom du fournisseur" options={[{ value: "none", label: "Sans fournisseur" }, ...suppliers.map(supplier => ({ value: String(supplier.id), label: supplier.name, hint: supplier.phone ?? null }))]} /></Field>}<Field label="Motif"><Input value={reason} onChange={event => setReason(event.target.value)} placeholder={canManage ? "Ex. Réception commande BC-1042" : "Ex. Écart constaté lors du comptage"} /></Field><Button onClick={submit} disabled={createMovement.isPending || !products.length} className="h-10 w-full bg-primary text-primary-foreground hover:bg-primary/90">{effectiveType === "entry" ? <ArrowDownToLine className="mr-2 h-4 w-4" /> : <ArrowUpFromLine className="mr-2 h-4 w-4" />}{canManage ? "Enregistrer le mouvement" : "Enregistrer la correction"}</Button></div></CardContent></Card>}{registry}</section></div>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-2"><Label className="text-xs font-medium text-muted-foreground">{label}</Label>{children}</div>;
}
