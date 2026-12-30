import { CartSerials, SerialPickDialog } from "@/components/SerialFields";
import { SaleContainersPrompt } from "@/components/ContainerOperationDialog";
import { SearchableSelect } from "@/components/SearchableSelect";
import { AuthorizationBadge, useAuthorizationPrompt } from "@/components/AuthorizationPrompt";
import { QuantityInput } from "@/components/QuantityInput";
import { formatQuantity, roundQty } from "@shared/quantity";
import { parseSerialsJson } from "@shared/serials";
import { packagingLabel, packagingPrices, plural, resolveCatalogCode } from "@shared/packaging";
import { ExpiryBadge } from "@/components/ExpiryBadge";
import { stockLabel, withSellableStock } from "@shared/productTypes";
import { ProductImage } from "@/components/ProductImage";
import { WholesalePriceLine, useWholesaleVisibility } from "@/components/WholesalePrice";
import { printTicketStub } from "@/lib/posTicketStub";
import { matchesSearch } from "@/lib/search";
import { BarcodeCameraDialog } from "@/components/BarcodeCameraDialog";
import { computeVatBreakdown, vatRatesLabel } from "@shared/pricing";
import { bestPromotion, promotionHint } from "@shared/promotions";
import {
  calculateDiscount,
  DiscountEditor,
  discountPayload,
  noDiscount,
  type DiscountForm,
} from "@/components/DiscountEditor";
import { useAuth } from "@/_core/hooks/useAuth";
import { CheckoutSheet } from "@/components/CheckoutSheet";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatCurrency } from "@/lib/format";
import {
  isCheckoutShortcut,
  stockAfterCartSelection,
} from "@/lib/posCartRules";
import { priceForQuantityTier } from "@/lib/priceTiers";
import {
  recommendedRestockQuantity,
  restockEstimateCents,
} from "@/lib/replenishmentRules";
import { trpc } from "@/lib/trpc";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { useOffline, type OfflinePosDraft } from "@/contexts/OfflineContext";
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Keyboard,
  Minus,
  PackagePlus,
  Plus,
  Search,
  ShoppingCart,
  PauseCircle,
  Send,
  TicketCheck,
  Tag,
  Trash2,
  XCircle,
  PackageCheck,
  Printer,
  ShieldCheck,
} from "lucide-react";
import { formatQueueNumber, notifyDevice, playAlert } from "@/lib/notifySound";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import { groupCatalog, groupSearchResults, priceRange, totalQuantity, type CatalogEntry } from "@/lib/variantGroups";
import { VariantPicker } from "@/components/VariantPicker";
import { isNetworkFailure } from "@/lib/offlineSession";
import { confirmServerUnreachable } from "@/lib/serverReachability";

type CartItem = { productId: number; quantity: number; discount: DiscountForm; /** Produit à numéros de série : unités choisies (IMEI…). */ serialNumbers?: string[]; /** Vente au conditionnement (carton…) : quantity compte alors des cartons. */ packagingId?: number | null };
type PurchaseItem = {
  id: number;
  name: string;
  reference: string;
  unit: string;
  quantity: number;
  minimumQuantity: number;
  quantityToOrder: number;
  supplierId: number | null;
  supplierName: string;
  estimateCents: number;
};
type CheckoutSale = {
  id: number | null;
  totalCents: number;
  invoiceNumber: string;
  channel: "pos";
  offlineDraft?: OfflinePosDraft;
};

export default function PointOfSale() {
  const utils = trpc.useUtils();
  const [, setLocation] = useLocation();
  const { user } = useAuth();
  const { activeWarehouseId, setActiveWarehouseId } = useActiveWarehouse();
  const isAdmin = user?.role === "admin";
  const { isOnline, pendingProductQuantitiesByWarehouse, lastLocalSnapshotAt } = useOffline();
  const { data: warehouses = [] } = trpc.warehouses.list.useQuery();
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<number | null>(null);
  const showWholesale = useWholesaleVisibility(warehouses.find(warehouse => warehouse.id === selectedWarehouseId) ?? null);
  useEffect(() => { if (selectedWarehouseId === null && warehouses.length) setSelectedWarehouseId(warehouses.find(warehouse => warehouse.isDefault)?.id ?? warehouses.find(warehouse => warehouse.active)?.id ?? null); }, [selectedWarehouseId, warehouses]);
  useEffect(() => { if (isAdmin && activeWarehouseId && activeWarehouseId !== selectedWarehouseId) { setCart([]); setSelectedWarehouseId(activeWarehouseId); } }, [activeWarehouseId, isAdmin, selectedWarehouseId]);
  const { data: catalogProducts = [] } = trpc.products.list.useQuery(selectedWarehouseId ? { warehouseId: selectedWarehouseId } : undefined);
  // Un service se vend sans stock : disponibilité illimitée côté panier.
  const products = useMemo(() => catalogProducts.map(withSellableStock), [catalogProducts]);
  const pendingProductQuantities = pendingProductQuantitiesByWarehouse[selectedWarehouseId ?? 0] ?? {};
  const { data: suppliers = [] } = trpc.suppliers.list.useQuery();
  const { data: agents = [] } = trpc.commerce.agents.list.useQuery(selectedWarehouseId ? { warehouseId: selectedWarehouseId } : undefined);
  const { data: settings } = trpc.commerce.settings.get.useQuery();
  const { data: promoRules = [] } = trpc.promotions.running.useQuery(undefined, { staleTime: 5 * 60_000 });
  const { data: transactions = [] } = trpc.transactions.list.useQuery(selectedWarehouseId ? { warehouseId: selectedWarehouseId } : undefined);
  // Circuit vendeur → caisse : ce que l’utilisateur peut faire ici, et ses tickets (paniers de côté, envoyés en caisse).
  const capabilities = trpc.posTickets.capabilities.useQuery({ warehouseId: selectedWarehouseId ?? 0 }, { enabled: Boolean(selectedWarehouseId) });
  const canCheckoutHere = capabilities.data?.canCheckout ?? true;
  // Sans caissier séparé dans l’entrepôt, on encaisse directement : pas de bouton « Envoyer en caisse ».
  const hasSeparateCashier = capabilities.data?.hasCashier ?? false;
  const myTickets = trpc.posTickets.mine.useQuery({ warehouseId: selectedWarehouseId ?? 0 }, { enabled: Boolean(selectedWarehouseId), refetchInterval: 5_000, refetchIntervalInBackground: true });
  const [holdLabel, setHoldLabel] = useState("");
  /** Client identifié : obligatoire seulement si le panier contient un produit réglementé. */
  const [regulatedCustomerId, setRegulatedCustomerId] = useState("");
  const [sentTicket, setSentTicket] = useState<{ saleId: number; queueNumber: number | null; invoiceNumber: string; label: string; totalCents: number; items: Array<{ name: string; quantity: number }> } | null>(null);
  const { data: sellerDiscountPermissions } =
    trpc.sellerDiscountPermissions.get.useQuery(undefined, {
      enabled: user?.role === "seller",
    });
  const canLineDiscount =
    user?.role !== "seller" ||
    Boolean(sellerDiscountPermissions?.sellerCanLineDiscount);
  const canCartDiscount =
    user?.role !== "seller" ||
    Boolean(sellerDiscountPermissions?.sellerCanCartDiscount);
  const [query, setQuery] = useState("");
  const [showPhotos, setShowPhotos] = useState(true);
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [purchaseListOpen, setPurchaseListOpen] = useState(false);
  const [cart, setCart] = useState<CartItem[]>([]);
  const regulatedCart = cart.some(item => catalogProducts.find(product => product.id === item.productId)?.regulationProfileId);
  const { data: regulatedCustomers = [] } = trpc.commerce.customers.list.useQuery(undefined, { enabled: regulatedCart });
  // Sur téléphone, le panier reste une barre de total pour laisser la place aux produits.
  const [cartCollapsed, setCartCollapsed] = useState(true);
  const [cameraOpen, setCameraOpen] = useState(false);
  // Variantes : un modèle (T-shirt) = une carte ; le choix de la taille/couleur se fait dans une grille.
  const [pickerModelId, setPickerModelId] = useState<number | null>(null);
  const [invoiceDiscount, setInvoiceDiscount] =
    useState<DiscountForm>(noDiscount);
  const [posApplyVat, setPosApplyVat] = useState(true);
  const [checkoutSale, setCheckoutSale] = useState<CheckoutSale | null>(null);
  /** Vente encaissée dont les emballages consignés restent à régler. */
  const [containerSaleId, setContainerSaleId] = useState<number | null>(null);
  // Ticket en attente rappelé dans le panier : modifiable, encaissable sous le même numéro, ou annulable.
  const [recalled, setRecalled] = useState<{ id: number; invoiceNumber: string } | null>(null);
  // Quand le panneau du panier apparaît, la grille se réorganise : on ignore brièvement les touches suivantes.
  const tapGuardUntil = useRef(0);
  const myOpenTickets = useMemo(() => (myTickets.data ?? []).filter(ticket => ticket.id !== recalled?.id && (ticket.state === "parked" || ticket.state === "queued")), [myTickets.data, recalled?.id]);
  const parkedTickets = myOpenTickets.filter(ticket => ticket.state === "parked");
  const queuedTickets = myOpenTickets.filter(ticket => ticket.state === "queued");
  // Payés en caisse, articles pas encore remis au client.
  const toHandOver = useMemo(() => (myTickets.data ?? []).filter(ticket => ticket.state === "paid" && ticket.queueNumber && !ticket.handedOverAt), [myTickets.data]);
  const markHandedOver = trpc.posTickets.markHandedOver.useMutation({ onSuccess: () => { void utils.posTickets.mine.invalidate(); toast.success("Articles remis au client."); }, onError: error => toast.error(error.message) });
  const printStub = (ticket: NonNullable<typeof sentTicket>) => {
    const popup = window.open("", "kasocaisse-ticket-stub", "width=420,height=640");
    if (!popup) return toast.error("Autorisez les fenêtres contextuelles pour imprimer le bon.");
    void printTicketStub({ ...ticket, sellerName: user?.name ?? null, companyName: settings?.companyName ?? null, widthMm: settings?.ticketWidthMm ?? "80" }, popup);
  };
  // Notification au vendeur quand la caisse a encaissé, renvoyé ou annulé un de ses tickets.
  const previousStates = useRef<Map<number, string> | null>(null);
  useEffect(() => {
    const rows = myTickets.data;
    if (!rows) return;
    const before = previousStates.current;
    previousStates.current = new Map(rows.map(ticket => [ticket.id, `${ticket.state}|${ticket.returnedReason ?? ""}`]));
    if (!before) return;
    for (const ticket of rows) {
      const old = before.get(ticket.id);
      if (!old || !old.startsWith("queued")) continue;
      const name = `Ticket n° ${formatQueueNumber(ticket.queueNumber)}${ticket.holdLabel ? ` (${ticket.holdLabel})` : ""}`;
      if (ticket.state === "paid") { playAlert("success"); notifyDevice(`${name} payé en caisse`, "Remettez les articles au client.", `ticket-${ticket.id}`); toast.success(`${name} payé en caisse.`, { description: "Vous pouvez remettre les articles au client.", duration: 10_000 }); }
      else if (ticket.state === "parked" && ticket.returnedReason) { playAlert("warning"); notifyDevice(`${name} renvoyé par la caisse`, ticket.returnedReason, `ticket-${ticket.id}`); toast.warning(`${name} renvoyé par la caisse.`, { description: ticket.returnedReason, duration: 15_000 }); }
      else if (ticket.state === "cancelled") { playAlert("warning"); notifyDevice(`${name} annulé en caisse`, ticket.voidReason ?? undefined, `ticket-${ticket.id}`); toast.error(`${name} annulé en caisse.`, { description: ticket.voidReason ?? undefined, duration: 15_000 }); }
    }
  }, [myTickets.data]);

  const isLowStock = useCallback(
    (product: (typeof products)[number]) =>
      stockAfterCartSelection(product.quantity, 0, product.minimumQuantity)
        .isLowStock,
    []
  );
  const available = useMemo(
    () =>
      products.filter(product => {
        const matchesQuery = matchesSearch(query, product.name, product.reference, product.category, product.description, product.barcode ?? "", ...product.packagings.map(packaging => packaging.barcode ?? ""));
        return (
          product.quantity - (pendingProductQuantities[product.id] ?? 0) > 0 &&
          matchesQuery &&
          (!lowStockOnly || isLowStock(product))
        );
      }),
    [isLowStock, lowStockOnly, pendingProductQuantities, products, query]
  );
  // Recherche : une variante trouvée seule s'affiche telle quelle (« rouge M ») ; plusieurs variantes du même modèle ouvrent sa grille.
  const posEntries = useMemo(() => lowStockOnly ? available.map(product => ({ kind: "product" as const, key: `p${product.id}`, product })) : query.trim() ? groupSearchResults(available) : groupCatalog(available), [available, lowStockOnly, query]);
  const pickerEntry = pickerModelId === null ? null : groupCatalog(products).find(entry => entry.kind === "model" && entry.modelId === pickerModelId) as Extract<CatalogEntry<(typeof products)[number]>, { kind: "model" }> | undefined;
  const purchaseItems = useMemo<PurchaseItem[]>(() => {
    if (!lowStockOnly) return [];
    return available.filter(isLowStock).map(product => {
      const quantityToOrder = recommendedRestockQuantity(
        product.quantity,
        product.minimumQuantity
      );
      return {
        id: product.id,
        name: product.name,
        reference: product.reference,
        unit: product.unit,
        quantity: product.quantity,
        minimumQuantity: product.minimumQuantity,
        quantityToOrder,
        supplierId: product.supplierId,
        supplierName:
          suppliers.find(supplier => supplier.id === product.supplierId)
            ?.name ?? "Fournisseur non assigné",
        estimateCents: restockEstimateCents(
          quantityToOrder,
          product.purchasePriceCents
        ),
      };
    });
  }, [available, lowStockOnly, suppliers, isLowStock]);
  const purchaseGroups = useMemo(() => {
    return purchaseItems.reduce<
      Array<{ supplierName: string; items: PurchaseItem[] }>
    >((groups, item) => {
      const group = groups.find(
        candidate => candidate.supplierName === item.supplierName
      );
      if (group) group.items.push(item);
      else groups.push({ supplierName: item.supplierName, items: [item] });
      return groups;
    }, []);
  }, [purchaseItems]);
  const purchaseTotalCents = purchaseItems.reduce(
    (sum, item) => sum + item.estimateCents,
    0
  );
  /** Unités de base d'un produit déjà au panier (pièces + cartons), hors la ligne `exceptPackagingId` si donnée. */
  const unitsInCart = (items: CartItem[], productId: number, exceptPackagingId?: number | null) => items.reduce((sum, item) => {
    if (item.productId !== productId || (exceptPackagingId !== undefined && (item.packagingId ?? null) === exceptPackagingId)) return sum;
    const units = item.packagingId ? products.find(value => value.id === productId)?.packagings.find(value => value.id === item.packagingId)?.unitsPerPackage ?? 1 : 1;
    return roundQty(sum + item.quantity * units);
  }, 0);
  /** Quantité vendable sur une ligne : cartons entiers, ou unités (décimales au poids). */
  const fit = (available: number, units: number) => units > 1 ? Math.floor(roundQty(Math.max(0, available) / units)) : roundQty(Math.max(0, available));
  const sameLine = (item: CartItem, productId: number, packagingId?: number | null) => item.productId === productId && (item.packagingId ?? null) === (packagingId ?? null);
  /** Ligne envoyée au serveur : quantité toujours en unités de base. */
  const payloadItem = (item: CartItem) => {
    const units = item.packagingId ? products.find(value => value.id === item.productId)?.packagings.find(value => value.id === item.packagingId)?.unitsPerPackage ?? 1 : 1;
    return { productId: item.productId, quantity: roundQty(item.quantity * units), discount: discountPayload(item.discount), ...(item.packagingId ? { packagingId: item.packagingId } : {}), ...(item.serialNumbers?.length ? { serialNumbers: item.serialNumbers } : {}) };
  };
  const lines = cart
    .map(item => {
      const product = products.find(value => value.id === item.productId);
      if (!product) return null;
      const packaging = item.packagingId ? product.packagings.find(value => value.id === item.packagingId) ?? null : null;
      if (item.packagingId && !packaging) return null;
      const pricing = packaging
        ? { unitPriceCents: packagingPrices(packaging, product).retailPriceCents, tierMinQuantity: null }
        : priceForQuantityTier(
            product.retailPriceCents,
            item.quantity,
            product.retailPriceTiers ?? product.priceTiers
          );
      const subtotalCents = Math.round(pricing.unitPriceCents * item.quantity);
      // Promotion en cours : appliquée par le serveur aux lignes sans remise saisie (même calcul ici).
      const promoLine = { productId: product.id, category: product.category ?? "", quantity: roundQty(item.quantity * (packaging ? packaging.unitsPerPackage : 1)), lineSubtotalCents: subtotalCents, channel: "pos" as const, customerType: "ordinary" as const, today: new Date().toISOString().slice(0, 10) };
      const promotion = item.discount.type === "none" && promoRules.length ? bestPromotion(promoRules, promoLine) : null;
      const promotionTip = item.discount.type === "none" && promoRules.length && !promotion ? promotionHint(promoRules, promoLine) : null;
      const discountCents = promotion ? promotion.discountCents : calculateDiscount(subtotalCents, item.discount);
      const { remainingAfterSale, isLowStock: lineIsLowStock } =
        stockAfterCartSelection(
          product.quantity,
          unitsInCart(cart, product.id),
          product.minimumQuantity
        );
      return {
        ...item,
        product,
        packaging,
        unitsPerLine: packaging ? packaging.unitsPerPackage : 1,
        maxQuantity: fit(product.quantity - (pendingProductQuantities[product.id] ?? 0) - unitsInCart(cart, product.id, item.packagingId ?? null), packaging ? packaging.unitsPerPackage : 1),
        unitPriceCents: pricing.unitPriceCents,
        tierMinQuantity: pricing.tierMinQuantity,
        subtotalCents,
        discountCents,
        promotion,
        promotionTip,
        totalCents: subtotalCents - discountCents,
        remainingAfterSale,
        isLowStock: lineIsLowStock,
      };
    })
    .filter(Boolean) as Array<
    CartItem & {
      product: (typeof products)[number];
      packaging: (typeof products)[number]["packagings"][number] | null;
      unitsPerLine: number;
      maxQuantity: number;
      unitPriceCents: number;
      tierMinQuantity: number | null;
      subtotalCents: number;
      discountCents: number;
      promotion: { label: string; discountCents: number } | null;
      promotionTip: string | null;
      totalCents: number;
      remainingAfterSale: number;
      isLowStock: boolean;
    }
  >;
  const subtotalCents = lines.reduce(
    (sum, line) => sum + line.subtotalCents,
    0
  );
  const lineNetCents = lines.reduce((sum, line) => sum + line.totalCents, 0);
  const invoiceDiscountCents = calculateDiscount(lineNetCents, invoiceDiscount);
  const taxableSubtotalCents = lineNetCents - invoiceDiscountCents;
  const sellerCanToggleVat = user?.role !== "seller" || Boolean(settings?.sellerCanToggleVat);
  const applyVat = Boolean(settings?.vatEnabled) && (sellerCanToggleVat ? posApplyVat : true);
  const vatRateBasisPoints = applyVat
    ? (settings.vatRateBasisPoints ?? 0)
    : 0;
  const vatBreakdown = computeVatBreakdown(
    lines.map(line => ({
      netCents: line.totalCents,
      vatRateBasisPoints: applyVat
        ? (line.product.vatRateBasisPoints ?? vatRateBasisPoints)
        : 0,
    })),
    invoiceDiscountCents
  );
  const vatCents = vatBreakdown.vatCents;
  const totalCents = taxableSubtotalCents + vatCents;

  // Produit à numéros de série : on choisit l'unité remise au client (en ligne ; hors connexion, attribution à l'envoi).
  const [serialPick, setSerialPick] = useState<number | null>(null);
  const setLineSerials = (productId: number, serials: string[]) => setCart(current => {
    const existing = current.find(item => item.productId === productId);
    if (!serials.length) return existing ? current.map(item => item.productId === productId ? { ...item, serialNumbers: [] } : item) : current;
    return existing ? current.map(item => item.productId === productId ? { ...item, serialNumbers: serials, quantity: Math.max(item.quantity, serials.length) } : item) : [...current, { productId, quantity: serials.length, discount: noDiscount, serialNumbers: serials }];
  });
  const add = (productId: number, options?: { skipSerialPick?: boolean; packagingId?: number | null }) => {
    const packagingId = options?.packagingId ?? null;
    if (Date.now() < tapGuardUntil.current) return;
    if (!options?.skipSerialPick && isOnline && selectedWarehouseId && products.find(item => item.id === productId)?.productType === "serial") { setSerialPick(productId); return; }
    if (!cart.length && typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches) tapGuardUntil.current = Date.now() + 450;
    setCart(current => {
      const product = products.find(item => item.id === productId);
      const item = current.find(value => sameLine(value, productId, packagingId));
      if (!product) return current;
      const units = packagingId ? product.packagings.find(value => value.id === packagingId)?.unitsPerPackage ?? 1 : 1;
      const availableQuantity = fit(product.quantity - (pendingProductQuantities[productId] ?? 0) - unitsInCart(current, productId, packagingId), units);
      return item
        ? current.map(value =>
            sameLine(value, productId, packagingId)
              ? {
                  ...value,
                  quantity: roundQty(Math.min(value.quantity + 1, availableQuantity)),
                }
              : value
          )
        : availableQuantity > 0
          ? [...current, { productId, quantity: Math.min(1, availableQuantity), discount: noDiscount, ...(packagingId ? { packagingId } : {}) }]
          : current;
    });
  };
  const quantity = (productId: number, next: number, packagingId: number | null = null) =>
    setCart(current => {
      if (next <= 0) return current.filter(item => !sameLine(item, productId, packagingId));
      const product = products.find(value => value.id === productId);
      const units = packagingId ? product?.packagings.find(value => value.id === packagingId)?.unitsPerPackage ?? 1 : 1;
      const max = fit((product?.quantity ?? next * units) - (pendingProductQuantities[productId] ?? 0) - unitsInCart(current, productId, packagingId), units);
      return current.map(item =>
        sameLine(item, productId, packagingId)
          ? { ...item, serialNumbers: item.serialNumbers?.slice(0, Math.max(0, next)), quantity: roundQty(Math.min(next, max)) }
          : item
      );
    });
  const setLineDiscount = (productId: number, discount: DiscountForm, packagingId: number | null = null) =>
    setCart(current =>
      current.map(item =>
        sameLine(item, productId, packagingId) ? { ...item, discount } : item
      )
    );
  /** Passe une ligne de la pièce au carton (ou l'inverse) : la quantité repart à 1, fusion si la ligne existe déjà. */
  const switchPackaging = (productId: number, from: number | null, to: number | null) =>
    setCart(current => {
      const source = current.find(item => sameLine(item, productId, from));
      if (!source || from === to) return current;
      const rest = current.filter(item => !sameLine(item, productId, from));
      const product = products.find(value => value.id === productId);
      const units = to ? product?.packagings.find(value => value.id === to)?.unitsPerPackage ?? 1 : 1;
      if (Math.max(0, (product?.quantity ?? 0) - (pendingProductQuantities[productId] ?? 0) - unitsInCart(rest, productId)) < units) { toast.error("Stock insuffisant pour ce conditionnement."); return current; }
      const target = rest.find(item => sameLine(item, productId, to));
      if (target) return rest.map(item => item === target ? { ...item, quantity: item.quantity + 1 } : item);
      return [...rest, { productId, quantity: 1, discount: source.discount, ...(to ? { packagingId: to } : {}) }];
    });
  const clearCart = () => {
    setCart([]);
    setRegulatedCustomerId("");
    setInvoiceDiscount(noDiscount);
    setCartCollapsed(true);
    setRecalled(null);
    setHoldLabel("");
  };
  // Vente numérotée créée par « Encaisser » : annulée (et tracée) si l'encaissement est abandonné.
  // Un ticket mis en attente puis repris n'est jamais annulé automatiquement.
  const freshDraftId = useRef<number | null>(null);
  const abandonDraft = trpc.transactions.removeDraft.useMutation({ onSuccess: () => utils.transactions.list.invalidate(), onError: () => undefined });
  // Brouillon hors connexion préparé à chaque encaissement : utilisé si le serveur ne répond pas.
  const offlineDraftRef = useRef<{ draft: OfflinePosDraft; totalCents: number } | null>(null);
  // Produits réglementés : document du client demandé puis vente relancée.
  const authorizationPrompt = useAuthorizationPrompt();
  const draft = trpc.transactions.createDraft.useMutation({
    onSuccess: result => {
      utils.transactions.list.invalidate();
      // Un ticket rappelé reste en attente si l'encaissement est abandonné : il n'est jamais supprimé automatiquement.
      if (recalled) setRecalled({ id: result.id, invoiceNumber: result.invoiceNumber });
      else freshDraftId.current = result.id;
      setCheckoutSale({ ...result, channel: "pos" });
    },
    onError: (error, variables) => {
      if (authorizationPrompt.handle(error, documents => draft.mutate({ ...variables, authorizationDocuments: documents }))) return;
      const fallback = offlineDraftRef.current;
      // Un produit réglementé exige la vérification du serveur : pas de vente hors connexion.
      const regulated = variables.items.some(item => catalogProducts.find(product => product.id === item.productId)?.regulationProfileId);
      if (isNetworkFailure(error) && regulated) { toast.error("Ce panier contient un produit réglementé : la vente exige une connexion pour vérifier l’autorisation du client."); return; }
      if (isNetworkFailure(error) && fallback && !recalled) {
        void confirmServerUnreachable();
        toast.warning("Serveur injoignable : la vente est enregistrée hors connexion et sera envoyée au retour du réseau.");
        setCheckoutSale({ id: null, totalCents: fallback.totalCents, invoiceNumber: "Vente hors connexion", channel: "pos", offlineDraft: fallback.draft });
        return;
      }
      toast.error(error.message);
    },
  });
  const savePendingTicket = trpc.transactions.createDraft.useMutation({
    onSuccess: result => {
      utils.transactions.list.invalidate();
      void utils.posTickets.mine.invalidate();
      toast.success(`Panier${holdLabel.trim() ? ` « ${holdLabel.trim()} »` : ""} mis de côté.`, { description: "Il n’est pas visible en caisse. Reprenez-le quand le client revient." });
      clearCart();
    },
    onError: (error, variables) => { if (!authorizationPrompt.handle(error, documents => savePendingTicket.mutate({ ...variables, authorizationDocuments: documents }))) toast.error(error.message); },
  });
  const openCheckout = useCallback(() => {
    if (!cart.length)
      return toast.error("Ajoutez au moins un produit au panier.");
    const offlineDraft: OfflinePosDraft = {
      channel: "pos",
      warehouseId: selectedWarehouseId ?? 0,
      customerId: null,
      salesAgentId: null,
      cashierId: null,
      salesAgentSelectionMade: false,
      cashierSelectionMade: false,
      note: null,
      deliveryAddress: null,
      invoiceDiscount: discountPayload(invoiceDiscount),
      applyVat,
      vatRateBasisPoints: applyVat ? vatRateBasisPoints : undefined,
      items: lines.map(line => ({
        productId: line.productId,
        productName: line.product.name,
        productReference: line.product.reference,
        vatRateBasisPoints: applyVat ? (line.product.vatRateBasisPoints ?? vatRateBasisPoints) : 0,
        unitPriceCents: line.packaging ? Math.round(line.unitPriceCents / line.unitsPerLine) : line.unitPriceCents,
        lineTotalCents: line.totalCents,
        quantity: roundQty(line.quantity * line.unitsPerLine),
        discount: discountPayload(line.discount),
        ...(line.packaging ? { packagingId: line.packaging.id } : {}),
        ...(line.serialNumbers?.length ? { serialNumbers: line.serialNumbers } : {}),
      })),
    };
    offlineDraftRef.current = { draft: offlineDraft, totalCents };
    if (!isOnline && recalled) return toast.error("Connectez-vous pour encaisser un ticket mis en attente.");
    if (!isOnline) {
      setCheckoutSale({
        id: null,
        totalCents,
        invoiceNumber: "Vente hors connexion",
        channel: "pos",
        offlineDraft,
      });
      return;
    }
    draft.mutate({
      channel: "pos",
      posStage: "parked",
      holdLabel: holdLabel.trim() || null,
      replacesSaleId: recalled?.id,
      warehouseId: selectedWarehouseId ?? undefined,
      customerId: regulatedCart && regulatedCustomerId ? Number(regulatedCustomerId) : null,
      salesAgentId: null,
      cashierId: null,
      note: null,
      invoiceDiscount: discountPayload(invoiceDiscount),
      applyVat,
      vatRateBasisPoints: applyVat ? vatRateBasisPoints : undefined,
      items: cart.map(payloadItem),
    });
  }, [cart, draft, holdLabel, invoiceDiscount, isOnline, lines, recalled, selectedWarehouseId, totalCents]);
  const cancelTicket = trpc.transactions.removeDraft.useMutation({
    onSuccess: () => { toast.success(`Ticket ${recalled?.invoiceNumber ?? ""} annulé et supprimé.`); void utils.transactions.list.invalidate(); clearCart(); },
    onError: error => toast.error(error.message),
  });
  const confirmCancelTicket = () => {
    if (!recalled) return;
    if (window.confirm(`Annuler le ticket ${recalled.invoiceNumber} ? Il n’a pas été encaissé : il sera supprimé (une trace reste dans le journal d’audit).`)) cancelTicket.mutate({ saleId: recalled.id });
  };
  /** Rappelle un ticket en attente dans le panier ; un ticket déjà partiellement réglé s'encaisse directement. */
  const recallTicket = async (ticket: { id: number; invoiceNumber: string }) => {
    if (cart.length && !window.confirm(recalled ? `Laisser ${recalled.invoiceNumber} de côté sans enregistrer vos changements et ouvrir ce ticket ?` : "Le panier en cours sera remplacé par ce ticket. Mettez-le d’abord de côté si vous voulez le garder. Continuer ?")) return;
    try {
      const detail = await utils.posTickets.detail.fetch({ saleId: ticket.id });
      // Un ticket déjà partiellement réglé s’encaisse directement.
      if (detail.amountPaidCents > 0 || detail.status !== "draft") { freshDraftId.current = null; setCheckoutSale({ id: detail.id, totalCents: detail.totalCents, invoiceNumber: detail.invoiceNumber, channel: "pos" }); return; }
      const toForm = (type: string | null | undefined, value: number | null | undefined): DiscountForm => type === "percent" || type === "fixed" ? { type, value: String((value ?? 0) / 100) } : noDiscount;
      const items = detail.items.filter(item => products.some(product => product.id === item.productId));
      if (items.length < detail.items.length) toast.warning("Certains produits du ticket ne sont plus disponibles dans cet entrepôt.");
      setCart(items.map(item => { const packaging = item.packagingId ? products.find(product => product.id === item.productId)?.packagings.find(value => value.id === item.packagingId) : undefined; const units = packaging?.unitsPerPackage ?? 1; return { productId: item.productId, quantity: packaging && item.quantity % units === 0 ? item.quantity / units : item.quantity, ...(packaging && item.quantity % units === 0 ? { packagingId: packaging.id } : {}), discount: toForm(item.discountType, item.discountValue), serialNumbers: parseSerialsJson(item.serialsJson) }; }));
      setInvoiceDiscount(toForm(detail.invoiceDiscountType, detail.invoiceDiscountValue));
      if (settings?.vatEnabled) setPosApplyVat(detail.vatCents > 0);
      setRegulatedCustomerId(detail.customerId ? String(detail.customerId) : "");
      setRecalled({ id: detail.id, invoiceNumber: detail.invoiceNumber });
      setHoldLabel(detail.holdLabel ?? "");
      setCartCollapsed(false);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Ticket introuvable."); }
  };
  const handleCode = (code: string) => {
    // Code d'un carton, code-barres ou référence du produit, sinon numéro de série.
    const match = resolveCatalogCode(products, code);
    const product = match?.product;
    if (match?.packaging) {
      if (!match.packaging.sellable) return toast.error(`« ${match.packaging.name} » n’est pas vendable en caisse.`);
      add(match.product.id, { packagingId: match.packaging.id });
      setQuery("");
      return toast.success(`${match.product.name} · ${match.packaging.name} ajouté au panier.`);
    }
    if (!product) {
      // Code inconnu : c'est peut-être le numéro de série (IMEI) d'une unité en stock.
      if (!isOnline || !selectedWarehouseId) return toast.error("Aucun produit ne correspond à ce code.");
      void utils.serials.scan.fetch({ code: code.trim(), warehouseId: selectedWarehouseId }).then(found => {
        const owner = found && products.find(item => item.id === found.productId);
        if (!found || !owner) return toast.error("Aucun produit ni numéro de série ne correspond à ce code.");
        if (!found.available) return toast.error(`Le numéro ${found.serialNumber} n’est pas en stock dans cet entrepôt (${found.status === "sold" ? "déjà vendu" : found.status === "in_transit" ? "en transfert" : found.status === "removed" ? "retiré du stock" : "autre entrepôt"}).`);
        const line = cart.find(item => sameLine(item, owner.id));
        if (line?.serialNumbers?.some(serial => serial.toUpperCase() === found.serialNumber.toUpperCase())) return toast.info(`${found.serialNumber} est déjà dans le panier.`);
        setLineSerials(owner.id, [...(line?.serialNumbers ?? []), found.serialNumber]);
        setQuery("");
        toast.success(`${owner.name} · ${found.serialNumber} ajouté au panier.`);
      }).catch(error => toast.error(error instanceof Error ? error.message : "Recherche impossible."));
      return;
    }
    add(product.id);
    setQuery("");
    toast.success(`${product.name} ajouté au panier.`);
  };
  const sendToCashierMutation = trpc.transactions.createDraft.useMutation({
    onSuccess: result => {
      utils.transactions.list.invalidate();
      void utils.posTickets.mine.invalidate();
      setSentTicket({ saleId: result.id, queueNumber: result.queueNumber ?? null, invoiceNumber: result.invoiceNumber, label: holdLabel.trim(), totalCents: result.totalCents, items: lines.map(line => ({ name: line.product.name, quantity: line.quantity })) });
      clearCart();
    },
    onError: (error, variables) => { if (!authorizationPrompt.handle(error, documents => sendToCashierMutation.mutate({ ...variables, authorizationDocuments: documents }))) toast.error(error.message); },
  });
  /** Envoie le panier terminé en caisse : il reçoit un numéro du jour et apparaît dans la file du caissier. */
  const sendToCashier = () => {
    if (!cart.length) return toast.error("Ajoutez au moins un produit au panier.");
    if (!isOnline) return toast.error("Connectez-vous pour envoyer un ticket en caisse.");
    sendToCashierMutation.mutate({
      channel: "pos",
      posStage: "queued",
      holdLabel: holdLabel.trim() || null,
      replacesSaleId: recalled?.id,
      warehouseId: selectedWarehouseId ?? undefined,
      customerId: regulatedCart && regulatedCustomerId ? Number(regulatedCustomerId) : null,
      salesAgentId: null,
      cashierId: null,
      note: null,
      invoiceDiscount: discountPayload(invoiceDiscount),
      applyVat,
      vatRateBasisPoints: applyVat ? vatRateBasisPoints : undefined,
      items: cart.map(payloadItem),
    });
  };
  const recallFromCashier = trpc.posTickets.recall.useMutation({ onError: error => toast.error(error.message) });
  /** Reprend un ticket déjà envoyé en caisse (client revenu avec un autre article). */
  const recallQueuedTicket = async (ticket: { id: number; invoiceNumber: string }) => {
    try { await recallFromCashier.mutateAsync({ saleId: ticket.id }); void utils.posTickets.mine.invalidate(); await recallTicket(ticket); }
    catch { /* message déjà affiché */ }
  };
  const holdTicket = () => {
    if (!cart.length) return toast.error("Ajoutez au moins un produit au panier.");
    if (!isOnline) return toast.error("Connectez-vous pour mettre un panier de côté.");
    savePendingTicket.mutate({
      channel: "pos",
      posStage: "parked",
      holdLabel: holdLabel.trim() || null,
      replacesSaleId: recalled?.id,
      warehouseId: selectedWarehouseId ?? undefined,
      customerId: regulatedCart && regulatedCustomerId ? Number(regulatedCustomerId) : null,
      salesAgentId: null,
      cashierId: null,
      note: null,
      invoiceDiscount: discountPayload(invoiceDiscount),
      applyVat,
      vatRateBasisPoints: applyVat ? vatRateBasisPoints : undefined,
      items: cart.map(payloadItem),
    });
  };

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        !isCheckoutShortcut({
          key: event.key,
          targetTag: target?.tagName,
          isContentEditable: target?.isContentEditable,
          altKey: event.altKey,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
        })
      )
        return;
      if (!cart.length || draft.isPending || sendToCashierMutation.isPending) return;
      event.preventDefault();
      if (canCheckoutHere) openCheckout(); else sendToCashier();
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [cart.length, draft.isPending, openCheckout, canCheckoutHere, sendToCashier, sendToCashierMutation.isPending]);

  // Une ligne au poids (2,75 kg) compte pour un article.
  const cartUnits = cart.reduce((sum, item) => sum + (Number.isInteger(item.quantity) ? item.quantity : 1), 0);
  // Le panneau n’apparaît que s’il contient quelque chose (ou un ticket rappelé, même vidé).
  const showCart = cart.length > 0 || recalled !== null;
  const closeCheckout = (abandoned: boolean) => {
    const id = freshDraftId.current;
    freshDraftId.current = null;
    setCheckoutSale(null);
    // Encaissement abandonné : la vente numérotée créée à l'instant est annulée, le panier reste intact.
    if (abandoned && id && isOnline) abandonDraft.mutate({ saleId: id });
  };
  const cartLines = (
    <div className="divide-y divide-border">
      {lines.map(line => (
        <div key={`${line.productId}:${line.packagingId ?? 0}`} className="animate-slide-in flex gap-3 px-4 py-3">
          <ProductImage product={line.product} className="h-12 w-12 text-base" rounded="rounded-lg" />
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 truncate text-sm font-medium text-foreground">{line.product.name}</p>
              <p className="shrink-0 text-sm font-semibold text-foreground">{formatCurrency(line.totalCents)}</p>
            </div>
            <p className="text-xs text-muted-foreground">{formatCurrency(line.unitPriceCents)} {line.packaging ? `le ${line.packaging.name.toLowerCase()}` : line.product.decimalQuantities ? `le ${line.product.unit}` : "l’unité"}{line.tierMinQuantity ? <span className="font-medium text-primary"> · palier {line.tierMinQuantity}+</span> : null}{line.packaging ? <span> · {line.quantity * line.unitsPerLine} {plural(line.product.unit, line.quantity * line.unitsPerLine)}</span> : null}</p>
            {line.product.packagings.some(item => item.sellable) && <select aria-label={`Vendre ${line.product.name} en`} value={line.packagingId ?? ""} onChange={event => switchPackaging(line.productId, line.packagingId ?? null, event.target.value ? Number(event.target.value) : null)} className="mt-1 max-w-full rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"><option value="">À l’unité ({line.product.unit})</option>{line.product.packagings.filter(item => item.sellable).map(item => <option key={item.id} value={item.id}>{packagingLabel(item, line.product.unit)}</option>)}</select>}
            {line.promotion && <p className="mt-1 inline-flex items-center gap-1 rounded-md bg-success-soft px-1.5 py-0.5 text-xs font-medium text-success"><Tag className="h-3 w-3" />{line.promotion.label} · −{formatCurrency(line.promotion.discountCents)}</p>}
            {line.promotionTip && <p className="mt-1 flex items-center gap-1 text-xs text-primary"><Tag className="h-3 w-3 shrink-0" />{line.promotionTip}</p>}
            {line.product.productType === "serial" && <CartSerials serials={line.serialNumbers} onEdit={isOnline && selectedWarehouseId ? () => setSerialPick(line.productId) : undefined} />}
            {line.isLowStock && <p className="mt-1 inline-flex items-center gap-1 rounded-md bg-warning-soft px-1.5 py-0.5 text-xs font-medium text-warning"><AlertTriangle className="h-3 w-3" />Stock faible · {formatQuantity(line.remainingAfterSale)} restant · seuil {formatQuantity(line.product.minimumQuantity)}</p>}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center overflow-hidden rounded-lg border border-border bg-background">
                <Button aria-label={`Retirer une unité de ${line.product.name}`} size="icon" variant="ghost" className="h-8 w-8 rounded-none" onClick={() => quantity(line.productId, line.quantity - 1, line.packagingId ?? null)}><Minus className="h-3.5 w-3.5" /></Button>
                <CartQuantityInput label={`Quantité de ${line.product.name}`} decimal={Boolean(line.product.decimalQuantities) && !line.packaging} value={line.quantity} max={line.maxQuantity} onChange={next => quantity(line.productId, next, line.packagingId ?? null)} />
                <Button aria-label={`Ajouter une unité de ${line.product.name}`} size="icon" variant="ghost" className="h-8 w-8 rounded-none" onClick={() => quantity(line.productId, line.quantity + 1, line.packagingId ?? null)}><Plus className="h-3.5 w-3.5" /></Button>
              </div>
              <Button aria-label={`Retirer ${line.product.name} du panier`} size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:bg-destructive-soft hover:text-destructive" onClick={() => quantity(line.productId, 0, line.packagingId ?? null)}><Trash2 className="h-4 w-4" /></Button>
            </div>
            {canLineDiscount && <div className="mt-2"><DiscountEditor compact label="Remise" value={line.discount} onChange={discount => setLineDiscount(line.productId, discount, line.packagingId ?? null)} /></div>}
          </div>
        </div>
      ))}
    </div>
  );
  const cartFooter = (
    <div className="space-y-3 border-t border-border bg-muted/40 px-4 py-4">
      {canCartDiscount && <DiscountEditor compact label="Remise sur le panier" value={invoiceDiscount} onChange={setInvoiceDiscount} />}
      {settings?.vatEnabled && <div className="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2 text-sm"><div className="flex items-center gap-2 font-medium">{sellerCanToggleVat ? <Checkbox id="pos-vat" checked={posApplyVat} onCheckedChange={value => setPosApplyVat(value === true)} /> : null}<label htmlFor={sellerCanToggleVat ? "pos-vat" : undefined}>TVA appliquée</label></div>{!sellerCanToggleVat && <span className="text-xs text-muted-foreground">Configuration de l’entreprise</span>}</div>}
      <div className="space-y-1 text-sm text-muted-foreground">
        <div className="flex items-center justify-between"><span>Sous-total net</span><span>{formatCurrency(taxableSubtotalCents)}</span></div>
        {vatCents > 0 && <div className="flex items-center justify-between"><span>TVA ({vatRatesLabel(vatBreakdown.byRate.filter(rate => rate.vatCents > 0).map(rate => rate.vatRateBasisPoints)) || `${(vatRateBasisPoints / 100).toFixed(2)} %`})</span><span>{formatCurrency(vatCents)}</span></div>}
      </div>
      <div className="flex items-baseline justify-between"><span className="text-sm font-medium text-foreground">Total TTC</span><span className="text-2xl font-bold tracking-tight text-foreground">{formatCurrency(totalCents)}</span></div>
      {regulatedCart && <div className="space-y-1"><SearchableSelect ariaLabel="Client du produit réglementé" value={regulatedCustomerId} onValueChange={setRegulatedCustomerId} placeholder="Client * (produit réglementé)" searchPlaceholder="Nom ou téléphone du client" options={regulatedCustomers.map(item => ({ value: String(item.id), label: item.name, hint: item.phone ?? null, keywords: [item.phone, item.taxNumber, item.email] }))} /><p className="flex items-center gap-1 text-xs text-warning"><ShieldCheck className="h-3 w-3 shrink-0" />Produit réglementé : client identifié et autorisation exigés.</p></div>}
      <Input aria-label="Repère du client" value={holdLabel} onChange={event => setHoldLabel(event.target.value)} maxLength={80} placeholder="Repère du client (facultatif) : Awa, monsieur en bleu…" className="h-9 bg-card text-sm" />
      {canCheckoutHere ? <>
        <Button onClick={openCheckout} disabled={!cart.length || draft.isPending} className="h-12 w-full text-base">{draft.isPending ? "Préparation…" : <><Keyboard className="h-4 w-4" />{isOnline ? "Encaisser" : "Encaisser hors connexion"}<span className="ml-1 rounded bg-primary-foreground/15 px-1.5 py-0.5 text-xs">F9</span></>}</Button>
        {hasSeparateCashier && <Button variant="outline" onClick={sendToCashier} disabled={!cart.length || sendToCashierMutation.isPending || !isOnline} className="h-10 w-full"><Send className="h-4 w-4" />{sendToCashierMutation.isPending ? "Envoi…" : "Envoyer en caisse"}</Button>}
      </> : <Button onClick={sendToCashier} disabled={!cart.length || sendToCashierMutation.isPending || !isOnline} className="h-12 w-full text-base">{sendToCashierMutation.isPending ? "Envoi…" : <><Send className="h-4 w-4" />Envoyer en caisse<span className="ml-1 rounded bg-primary-foreground/15 px-1.5 py-0.5 text-xs">F9</span></>}</Button>}
      <Button variant="outline" onClick={holdTicket} disabled={!cart.length || savePendingTicket.isPending || !isOnline} className="h-10 w-full"><PauseCircle className="h-4 w-4" />{savePendingTicket.isPending ? "Enregistrement…" : "Mettre de côté · client suivant"}</Button>
      {recalled && <Button variant="ghost" onClick={confirmCancelTicket} disabled={cancelTicket.isPending || !isOnline} className="h-10 w-full text-destructive hover:bg-destructive-soft hover:text-destructive"><XCircle className="h-4 w-4" />{cancelTicket.isPending ? "Annulation…" : "Annuler le ticket"}</Button>}
    </div>
  );
  const cartHeader = (onClose?: () => void) => (
    <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
      <div className="flex items-center gap-2.5">
        <span className="relative grid h-9 w-9 place-items-center rounded-lg bg-primary-soft text-primary"><ShoppingCart className="h-[18px] w-[18px]" />{cartUnits > 0 && <span key={cartUnits} className="animate-pop absolute -right-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[11px] font-bold text-primary-foreground">{cartUnits}</span>}</span>
        <div className="min-w-0"><h2 className="truncate text-base font-semibold text-foreground">{recalled ? (holdLabel ? `Panier « ${holdLabel} »` : "Panier repris") : "Panier"}</h2><p className="text-xs text-muted-foreground">{recalled ? "Repris · " : ""}{cart.length ? `${cart.length} article${cart.length > 1 ? "s" : ""}` : "Vide"}</p></div>
      </div>
      <div className="flex items-center gap-1">
        {!recalled && cart.length > 0 && <Button variant="ghost" size="sm" onClick={clearCart} className="text-destructive hover:bg-destructive-soft hover:text-destructive"><Trash2 className="h-4 w-4" />Vider</Button>}
        {onClose && <Button variant="outline" size="sm" onClick={onClose}><ChevronDown className="h-4 w-4" />Continuer</Button>}
      </div>
    </div>
  );
  return (
    <div className="mx-auto max-w-[1600px] pb-24 md:pb-0">
      {authorizationPrompt.dialog}
      <div className={`grid items-start gap-5 ${showCart ? "md:grid-cols-[minmax(0,1fr)_320px] lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]" : ""}`}>
        <div className="min-w-0 space-y-4">
          <header className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-[22px] font-bold tracking-tight text-foreground">Vente rapide</h1>
              <p className="mt-0.5 text-[13px] text-muted-foreground">Touchez un produit pour l’ajouter au panier.{!showCart && <span className="ml-2 hidden items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground md:inline-flex"><ShoppingCart className="h-3 w-3" />Panier vide</span>}</p>
            </div>
            {/* Un seul entrepôt disponible : pas de choix à faire, le sélecteur est masqué. */}
            {warehouses.filter(warehouse => warehouse.active).length > 1 &&             <label className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">Entrepôt<select value={selectedWarehouseId ? String(selectedWarehouseId) : ""} onChange={event => { const nextId = Number(event.target.value); if (nextId && nextId !== selectedWarehouseId && cart.length && !window.confirm("Changer d’entrepôt videra le panier en cours. Continuer ?")) return; if (nextId !== selectedWarehouseId) clearCart(); if (isAdmin && nextId) setActiveWarehouseId(nextId); setSelectedWarehouseId(nextId || null); }} className="min-w-0 rounded-lg border border-border bg-card px-2.5 py-1.5 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary" disabled={!warehouses.length}>{warehouses.filter(warehouse => warehouse.active).map(warehouse => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}{warehouse.isDefault ? " · Principal" : ""}</option>)}</select></label>}
          </header>
          {(parkedTickets.length > 0 || queuedTickets.length > 0 || toHandOver.length > 0) && (
            <section aria-label="Mes paniers et tickets" className="surface space-y-3 rounded-xl border border-border bg-card px-4 py-3">
              {parkedTickets.length > 0 && <div><p className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground"><PauseCircle className="h-4 w-4 text-primary" />Paniers mis de côté <span className="text-xs font-normal text-muted-foreground">· invisibles en caisse</span></p>
                <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">{parkedTickets.map(ticket => { const ageMinutes = Math.round((Date.now() - new Date(ticket.createdAt).getTime()) / 60_000); const forgotten = ageMinutes >= 120; return <button key={ticket.id} type="button" onClick={() => void recallTicket(ticket)} className={`lift shrink-0 rounded-lg border px-3 py-2 text-left hover:border-primary/40 ${ticket.returnedReason ? "border-warning/50 bg-warning-soft/40" : forgotten ? "border-warning/40 bg-background" : "border-border bg-background"}`}><span className="block text-sm font-semibold text-foreground">{ticket.holdLabel || "Client sans repère"}</span><span className="block text-xs text-muted-foreground">{ticket.itemsCount} article(s) · {formatCurrency(ticket.totalCents)}</span>{ticket.returnedReason ? <span className="mt-0.5 block max-w-52 truncate text-xs font-medium text-warning">Renvoyé : {ticket.returnedReason}</span> : <span className={`mt-0.5 block text-xs ${forgotten ? "font-medium text-warning" : "text-faint"}`}>{forgotten ? `Oublié ? depuis ${Math.floor(ageMinutes / 60)} h` : `depuis ${ageMinutes} min`}</span>}</button>; })}</div></div>}
              {toHandOver.length > 0 && <div><p className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground"><PackageCheck className="h-4 w-4 text-success" />Payés · articles à remettre</p>
                <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">{toHandOver.map(ticket => <div key={ticket.id} className="shrink-0 rounded-lg border border-success/40 bg-success-soft/40 px-3 py-2"><span className="block text-sm font-semibold text-foreground">N° {formatQueueNumber(ticket.queueNumber)}{ticket.holdLabel ? ` · ${ticket.holdLabel}` : ""}</span><span className="block max-w-56 truncate text-xs text-muted-foreground">{ticket.summary || `${ticket.itemsCount} article(s)`}</span><Button type="button" size="sm" disabled={markHandedOver.isPending} onClick={() => markHandedOver.mutate({ saleId: ticket.id })} className="mt-1.5 h-8 w-full">Articles remis</Button></div>)}</div></div>}
              {queuedTickets.length > 0 && <div><p className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground"><Send className="h-4 w-4 text-warning" />Envoyés en caisse</p>
                <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">{queuedTickets.map(ticket => <div key={ticket.id} className="shrink-0 rounded-lg border border-border bg-background px-3 py-2"><span className="block text-sm font-semibold text-foreground">N° {formatQueueNumber(ticket.queueNumber)}{ticket.holdLabel ? ` · ${ticket.holdLabel}` : ""}</span><span className="block text-xs text-muted-foreground">{formatCurrency(ticket.totalCents)} · {ticket.beingCollected ? "en cours d’encaissement" : "en attente"}</span><button type="button" disabled={ticket.beingCollected || recallFromCashier.isPending} onClick={() => void recallQueuedTicket(ticket)} className="mt-1 text-xs font-medium text-primary hover:underline disabled:text-faint disabled:no-underline">Reprendre pour modifier</button></div>)}</div></div>}
            </section>
          )}
          <section className="surface rounded-xl border border-border bg-card p-4">
            <div className="flex flex-col gap-2 xl:flex-row xl:items-center">
              <div className="relative min-w-0 flex-1 xl:min-w-[260px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key !== "Enter" || !query.trim()) return; event.preventDefault(); /* Douchette : le code arrive suivi d'Entrée. */ if (!resolveCatalogCode(products, query) && available.length === 1) { add(available[0]!.id); setQuery(""); return; } handleCode(query); }} placeholder="Rechercher, scanner une référence ou un n° de série" aria-label="Rechercher un produit" className="pl-9" />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" aria-pressed={showPhotos} onClick={() => setShowPhotos(value => !value)}>{showPhotos ? "Masquer les photos" : "Afficher les photos"}</Button>
                <Button aria-label="Scanner un code-barres" variant="outline" size="icon" onClick={() => setCameraOpen(true)}><Camera className="h-4 w-4" /></Button>
                <Button type="button" variant="outline" aria-pressed={lowStockOnly} onClick={() => setLowStockOnly(value => !value)} className={lowStockOnly ? "border-warning bg-warning-soft text-warning hover:bg-warning-soft" : ""}><AlertTriangle className="h-4 w-4" />Stock faible</Button>
                <Button type="button" variant="outline" disabled={!lowStockOnly || !purchaseItems.length} onClick={() => setPurchaseListOpen(true)}><ClipboardList className="h-4 w-4" />Liste d’achats</Button>
              </div>
            </div>
            {lowStockOnly && <p className="mt-3 text-xs text-muted-foreground">La liste d’achats regroupe les produits filtrés et propose une quantité suffisante pour dépasser le seuil de sécurité.</p>}
            <div className="stagger mt-4 grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(168px,1fr))]">
              {posEntries.map(entry => entry.kind === "model" ? <ModelCard key={entry.key} entry={entry} inCart={entry.variants.reduce((sum, variant) => sum + (cart.find(item => item.productId === variant.id)?.quantity ?? 0), 0)} showPhotos={showPhotos} onOpen={() => setPickerModelId(entry.modelId)} /> : (product => {
                const productIsLowStock = isLowStock(product);
                const pendingQuantity = pendingProductQuantities[product.id] ?? 0;
                const estimatedQuantity = product.quantity - pendingQuantity;
                const inCart = cart.find(item => item.productId === product.id)?.quantity ?? 0;
                return (
                  <button key={product.id} type="button" onClick={() => add(product.id)} className={`lift relative flex flex-col overflow-hidden rounded-xl border bg-card text-left ${inCart ? "border-primary ring-1 ring-primary" : productIsLowStock ? "border-warning/40" : "border-border hover:border-primary/40"}`}>
                    {inCart > 0 && <span key={inCart} className="animate-pop absolute right-2 top-2 z-10 grid h-6 min-w-6 place-items-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground shadow">{inCart}</span>}
                    {showPhotos && <ProductImage product={product} full className="aspect-square w-full border-b border-border text-3xl" rounded="rounded-none" />}
                    <div className="flex flex-1 flex-col p-3">
                      <p className="line-clamp-2 text-sm font-medium leading-snug text-foreground">{product.name}</p>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">{product.reference} · {stockLabel(product)}</p>
                      {!isOnline && product.productType !== "service" && <p className="mt-1 text-xs font-medium text-warning">Stock estimé : {estimatedQuantity} {product.unit}{pendingQuantity ? ` · ${pendingQuantity} en attente` : ""}</p>}
                      {product.priceTiers?.length ? <p className="mt-1 text-xs font-medium text-primary">Paliers dès {product.priceTiers[0].minQuantity} {product.unit}</p> : null}
                      <ExpiryBadge product={product} className="mt-1" /><AuthorizationBadge type={product.regulationProfileName} className="mt-1" />
                      {productIsLowStock && <p className="mt-1 inline-flex w-fit items-center gap-1 rounded-md bg-warning-soft px-1.5 py-0.5 text-xs font-medium text-warning"><AlertTriangle className="h-3 w-3" />Seuil {formatQuantity(product.minimumQuantity)}</p>}
                      {showWholesale && <WholesalePriceLine product={product} className="mt-1" />}<div className="mt-auto flex items-center justify-between pt-2"><span className="font-semibold text-primary">{formatCurrency(product.retailPriceCents)}</span><span className="grid h-7 w-7 place-items-center rounded-full bg-primary-soft text-primary"><Plus className="h-4 w-4" /></span></div>
                    </div>
                  </button>
                );
              })(entry.product))}
            </div>
            {!isOnline && <p className="mt-3 text-xs text-warning">Les quantités affichées sont une estimation locale{lastLocalSnapshotAt ? ` enregistrée le ${new Date(lastLocalSnapshotAt).toLocaleString("fr-FR")}` : ""}. La validation finale du stock est effectuée lors de la synchronisation.</p>}
            {!available.length && <p className="py-14 text-center text-sm text-muted-foreground">{lowStockOnly ? "Aucun produit en stock faible ne correspond à votre recherche." : "Aucun produit disponible."}</p>}
          </section>
        </div>
        {/* Tablette et ordinateur : panier toujours visible à droite, les produits restent accessibles. */}
        {showCart && <aside aria-label="Panier de vente" className="animate-slide-in surface sticky top-20 hidden max-h-[calc(100dvh-7rem)] flex-col overflow-hidden rounded-xl border border-border bg-card md:flex">
          {cartHeader()}
          <div className="min-h-0 flex-1 overflow-y-auto">{cart.length ? cartLines : <p className="px-6 py-12 text-center text-sm text-muted-foreground">Le ticket ne contient plus d’article.</p>}</div>
          {cartFooter}
        </aside>}
      </div>
      {/* Téléphone : barre de total en bas, panier plein écran à la demande. */}
      {showCart && cartCollapsed && !checkoutSale && (
        <div role="region" aria-label="Total du panier" className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 px-4 py-3 backdrop-blur md:hidden" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setCartCollapsed(false)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
              <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary"><ShoppingCart className="h-5 w-5" /><span key={cartUnits} className="animate-pop absolute -right-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[11px] font-bold text-primary-foreground">{cartUnits}</span></span>
              <span className="min-w-0"><span className="block text-xs text-muted-foreground">{recalled ? `Ticket ${recalled.invoiceNumber}` : "Voir le panier"} <ChevronUp className="inline h-3 w-3" /></span><span className="block truncate text-lg font-bold text-foreground">{formatCurrency(totalCents)}</span></span>
            </button>
            {canCheckoutHere ? <Button onClick={openCheckout} disabled={draft.isPending} className="h-11 px-5">{draft.isPending ? "Préparation…" : "Encaisser"}</Button> : <Button onClick={sendToCashier} disabled={sendToCashierMutation.isPending || !isOnline} className="h-11 px-4"><Send className="h-4 w-4" />{sendToCashierMutation.isPending ? "Envoi…" : "En caisse"}</Button>}
          </div>
        </div>
      )}
      {showCart && !cartCollapsed && !checkoutSale && (
        <div role="dialog" aria-modal="true" aria-label="Panier de vente" className="animate-enter fixed inset-0 z-40 flex flex-col bg-card md:hidden">
          {cartHeader(() => setCartCollapsed(true))}
          <div className="min-h-0 flex-1 overflow-y-auto">{cart.length ? cartLines : <p className="px-6 py-12 text-center text-sm text-muted-foreground">Le ticket ne contient plus d’article.</p>}</div>
          {cartFooter}
        </div>
      )}
      <BarcodeCameraDialog open={cameraOpen} onOpenChange={setCameraOpen} onDetected={handleCode} />
      {serialPick && selectedWarehouseId && (() => { const product = products.find(item => item.id === serialPick); const line = cart.find(item => item.productId === serialPick); return product ? <SerialPickDialog productId={product.id} productName={product.name} warehouseId={selectedWarehouseId} initial={line?.serialNumbers ?? []} onClose={() => setSerialPick(null)} onConfirm={serials => { setLineSerials(product.id, serials); setSerialPick(null); }} onAddWithout={() => { setSerialPick(null); add(product.id, { skipSerialPick: true }); }} /> : null; })()}
      {pickerEntry && <VariantPicker open name={pickerEntry.name} axes={pickerEntry.axes} variants={pickerEntry.variants.map(variant => ({ ...variant, quantity: variant.quantity - (pendingProductQuantities[variant.id] ?? 0) }))} inCart={Object.fromEntries(cart.map(item => [item.productId, item.quantity]))} onPick={add} onClose={() => setPickerModelId(null)} />}
      <Dialog open={Boolean(sentTicket)} onOpenChange={open => !open && setSentTicket(null)}><DialogContent className="border-border bg-popover text-center text-foreground sm:max-w-sm"><DialogHeader><DialogTitle className="text-center">Envoyé en caisse</DialogTitle></DialogHeader><p className="text-sm text-muted-foreground">Ticket à présenter à la caisse{sentTicket?.label ? ` · ${sentTicket.label}` : ""}</p><p className="font-mono text-6xl font-bold tracking-wider text-primary">N° {formatQueueNumber(sentTicket?.queueNumber)}</p><p className="text-lg font-semibold">{formatCurrency(sentTicket?.totalCents ?? 0)}</p><p className="text-xs text-faint">Vous serez prévenu quand le client aura payé.</p><DialogFooter className="flex-col gap-2 sm:flex-col sm:justify-center"><Button variant="outline" onClick={() => sentTicket && printStub(sentTicket)} className="h-11 w-full"><Printer className="h-4 w-4" />Imprimer le bon (avec QR code)</Button><Button onClick={() => setSentTicket(null)} className="h-11 w-full">Client suivant</Button></DialogFooter></DialogContent></Dialog>
      <CheckoutSheet
        open={Boolean(checkoutSale)}
        onOpenChange={open => !open && closeCheckout(false)}
        onAbandon={() => closeCheckout(true)}
        sale={checkoutSale}
        agents={agents}
        settings={settings}
        onComplete={() => {
          if (checkoutSale?.id) setContainerSaleId(checkoutSale.id);
          freshDraftId.current = null;
          clearCart();
          setCheckoutSale(null);
          utils.products.invalidate();
        }}
      />
      <SaleContainersPrompt saleId={containerSaleId} onClose={() => setContainerSaleId(null)} />
      <Dialog open={purchaseListOpen} onOpenChange={setPurchaseListOpen}>
        <DialogContent className="max-h-[88dvh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Liste d’achats fournisseur</DialogTitle>
          </DialogHeader>
          <div className="space-y-5">
            {purchaseGroups.map(group => (
              <section
                key={group.supplierName}
                className="rounded-xl border border-border"
              >
                <div className="flex items-center gap-2 border-b border-border bg-muted/30 px-4 py-3 font-medium">
                  <PackagePlus className="h-4 w-4 text-primary" />
                  {group.supplierName}
                </div>
                <div className="divide-y divide-border">
                  {group.items.map(item => (
                    <div
                      key={item.id}
                      className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 px-4 py-3"
                    >
                      <div>
                        <p className="font-medium">{item.name}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {item.reference} · Stock actuel {formatQuantity(item.quantity)}{" "}
                          {item.unit} · Seuil {formatQuantity(item.minimumQuantity)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-semibold text-primary">
                          + {item.quantityToOrder} {item.unit}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {item.estimateCents > 0
                            ? formatCurrency(item.estimateCents)
                            : "Coût d’achat non renseigné"}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
          <div className="flex items-center justify-between rounded-xl bg-primary/[0.06] px-4 py-3">
            <span className="text-sm text-muted-foreground">
              Estimation des achats
            </span>
            <span className="text-lg font-semibold text-primary">
              {formatCurrency(purchaseTotalCents)}
            </span>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setPurchaseListOpen(false)}
            >
              Fermer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Quantité du panier : le champ peut être vidé pendant la saisie ; une valeur vide ou nulle revient à l’ancienne quantité en quittant le champ. */
function CartQuantityInput({ label, value, max, decimal = false, onChange }: { label: string; value: number; max?: number; decimal?: boolean; onChange: (next: number) => void }) {
  return <QuantityInput label={label} value={value} decimal={decimal} positive max={max != null ? Math.max(decimal ? 0.001 : 1, max) : undefined} onChange={onChange} className={`h-8 rounded-none border-y-0 px-1 text-center text-sm font-semibold ${decimal ? "w-20" : "w-14"}`} />;
}

/** Carte d'un modèle à variantes : stock total, fourchette de prix, ouverture de la grille. */
function ModelCard({ entry, inCart, showPhotos, onOpen }: { entry: Extract<CatalogEntry<any>, { kind: "model" }>; inCart: number; showPhotos: boolean; onOpen: () => void }) {
  const range = priceRange(entry.variants);
  const pictured = entry.variants.find(variant => variant.imageThumbUrl || variant.imageUrl) ?? entry.variants[0];
  return <button type="button" onClick={onOpen} className={`lift relative flex flex-col overflow-hidden rounded-xl border bg-card text-left ${inCart ? "border-primary ring-1 ring-primary" : "border-border hover:border-primary/50"}`}>
    {inCart > 0 && <span className="absolute right-2 top-2 z-10 grid h-6 min-w-6 place-items-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground shadow">{inCart}</span>}
    {showPhotos && <ProductImage product={{ ...pictured, name: entry.name }} full className="aspect-square w-full border-b border-border text-3xl" rounded="rounded-none" />}
    <div className="flex flex-1 flex-col p-3">
      <p className="line-clamp-2 text-sm font-medium leading-snug text-foreground">{entry.name}</p>
      <p className="mt-0.5 truncate text-xs text-muted-foreground">{entry.variants.length} variante{entry.variants.length > 1 ? "s" : ""} dispo. · {totalQuantity(entry.variants)} en stock</p>
      <p className="mt-1 truncate text-xs font-medium text-primary">{entry.axes.map(axis => axis.name).join(" × ")}</p>
      <div className="mt-auto flex items-center justify-between pt-2"><span className="font-semibold text-primary">{range.min === range.max ? formatCurrency(range.min) : `dès ${formatCurrency(range.min)}`}</span><span className="rounded-md bg-primary-soft px-1.5 py-0.5 text-xs font-medium text-primary">Choisir</span></div>
    </div>
  </button>;
}
