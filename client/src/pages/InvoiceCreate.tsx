import { CartSerials, SerialPickDialog } from "@/components/SerialFields";
import { AuthorizationBadge, useAuthorizationPrompt } from "@/components/AuthorizationPrompt";
import { QuantityInput } from "@/components/QuantityInput";
import { formatQuantity, roundQty } from "@shared/quantity";
import { ExpiryBadge } from "@/components/ExpiryBadge";
import { SERVICE_SELLABLE_QUANTITY, withSellableStock } from "@shared/productTypes";
import { DraftNumberInput } from "@/components/DraftNumberInput";
import { SearchableSelect } from "@/components/SearchableSelect";
import { WholesalePriceLine, useWholesaleVisibility } from "@/components/WholesalePrice";
import { ProductImage } from "@/components/ProductImage";
import { BarcodeCameraDialog } from "@/components/BarcodeCameraDialog";
import { matchesSearch } from "@/lib/search";
import { computeVatBreakdown, vatRatesLabel } from "@shared/pricing";
import { DocumentVatRateSelector } from "@/components/DocumentVatRateSelector";
import {
  calculateDiscount,
  DiscountEditor,
  discountPayload,
  noDiscount,
  type DiscountForm,
} from "@/components/DiscountEditor";
import { useAuth } from "@/_core/hooks/useAuth";
import { CheckoutSheet } from "@/components/CheckoutSheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { formatCurrency, currencyLabel } from "@/lib/format";
import { salesAgentField } from "@/lib/assignmentRules";
import { priceForQuantityTier } from "@/lib/priceTiers";
import { invoiceCustomerPrefill } from "@/lib/invoicePrefill";
import { parseTicketInvoicePrefill } from "@/lib/ticketInvoicePrefill";
import { packagingLabel, packagingPrices, plural, resolveCatalogCode } from "@shared/packaging";
import {
  isMaximumInvoiceQuantity,
  nextInvoiceQuantity,
} from "@/lib/invoiceQuantity";
import { trpc } from "@/lib/trpc";
import { bestPromotion, promotionHint, redeemablePoints } from "@shared/promotions";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import {
  useOffline,
  type OfflineInvoiceDraft,
} from "@/contexts/OfflineContext";
import {
  Barcode,
  Camera,
  FileText,
  MapPin,
  Minus,
  Plus,
  Printer,
  Search,
  ShoppingBag,
  Sparkles,
  Gift,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import { groupCatalog, priceRange, totalQuantity, type CatalogEntry } from "@/lib/variantGroups";
import { VariantPicker } from "@/components/VariantPicker";

type CartItem = {
  productId: number;
  quantity: number;
  manualUnitPriceCents?: number | null;
  discount: DiscountForm;
  /** Produit à numéros de série : unités facturées (IMEI…). */
  serialNumbers?: string[];
  /** Vente au conditionnement (carton…) : quantity compte des cartons et le prix manuel est celui du carton. */
  packagingId?: number | null;
};
type CommercialDocumentType = "invoice" | "quote";
export default function InvoiceCreate({
  documentType = "invoice",
}: {
  documentType?: CommercialDocumentType;
}) {
  const { user } = useAuth();
  const { activeWarehouseId, setActiveWarehouseId } = useActiveWarehouse();
  const isAdmin = user?.role === "admin";
  const { isOnline, queueInvoiceDraft } = useOffline();
  const [, setLocation] = useLocation();
  const utils = trpc.useUtils();
  const { data: warehouses = [] } = trpc.warehouses.list.useQuery();
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<number | null>(null);
  useEffect(() => { if (selectedWarehouseId === null && warehouses.length) setSelectedWarehouseId(warehouses.find(warehouse => warehouse.isDefault)?.id ?? warehouses.find(warehouse => warehouse.active)?.id ?? null); }, [selectedWarehouseId, warehouses]);
  useEffect(() => { if (isAdmin && activeWarehouseId && activeWarehouseId !== selectedWarehouseId) { setCart([]); setSelectedWarehouseId(activeWarehouseId); } }, [activeWarehouseId, isAdmin, selectedWarehouseId]);
  const { data: catalogProducts = [] } = trpc.products.list.useQuery(selectedWarehouseId ? { warehouseId: selectedWarehouseId } : undefined);
  // Un service se vend sans stock : disponibilité illimitée côté panier.
  const products = useMemo(() => catalogProducts.map(withSellableStock), [catalogProducts]);
  const { data: customers = [] } = trpc.commerce.customers.list.useQuery();
  const { data: promoRules = [] } = trpc.promotions.running.useQuery(undefined, { staleTime: 5 * 60_000 });
  const { data: promoSettings } = trpc.promotions.settings.useQuery(undefined, { staleTime: 5 * 60_000 });
  const [pointsInput, setPointsInput] = useState("");
  const { data: agentList } = trpc.commerce.agents.list.useQuery(selectedWarehouseId ? { warehouseId: selectedWarehouseId } : undefined, { enabled: isAdmin, retry: false });
  // Les postes de vente non administrateurs lisent la liste réduite des agents actifs.
  const { data: agentOptions } = trpc.commerce.agents.options.useQuery(undefined, { enabled: !isAdmin });
  const agents = useMemo(() => (agentList ?? agentOptions ?? []) as Array<{ id: number; name: string; type: "sales_agent" | "cashier" | "staff"; active: boolean }>, [agentList, agentOptions]);
  const { data: settings } = trpc.commerce.settings.get.useQuery();
  const { data: sellerDiscountPermissions } = trpc.sellerDiscountPermissions.get.useQuery(undefined, { enabled: user?.role === "seller" });
  const { data: vatRatePresets = [] } = trpc.vatRates.list.useQuery();
  const documentPath = documentType === "quote" ? "/devis" : "/factures";
  const prefilledCustomerId = invoiceCustomerPrefill(window.location.search);
  const prefillApplied = useRef(false);
  const ticketConversionApplied = useRef(false);
  const [customerId, setCustomerId] = useState("");
  const [salesAgentId, setSalesAgentId] = useState("");
  const [cashierId, setCashierId] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [deliveryFeeInput, setDeliveryFeeInput] = useState("");
  const [deliveryEnabled, setDeliveryEnabled] = useState(false);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [variantModelId, setVariantModelId] = useState<number | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [scan, setScan] = useState("");
  const [invoiceDiscount, setInvoiceDiscount] =
    useState<DiscountForm>(noDiscount);
  const [vatChoiceRevision, setVatChoiceRevision] = useState(0);
  const [checkoutSale, setCheckoutSale] = useState<{
    id: number | null;
    totalCents: number;
    invoiceNumber: string;
    salesAgentId?: number | null;
    cashierId?: number | null;
    offlineDraft?: OfflineInvoiceDraft;
  } | null>(null);
  const deliveryPrefillKey = useRef("");
  useEffect(() => {
    if (
      prefillApplied.current ||
      !prefilledCustomerId ||
      !customers.some(item => item.id === Number(prefilledCustomerId))
    )
      return;
    setCustomerId(prefilledCustomerId);
    prefillApplied.current = true;
  }, [customers, prefilledCustomerId]);
  useEffect(() => {
    if (documentType !== "invoice" || ticketConversionApplied.current || !products.length) return;
    const raw = sessionStorage.getItem("stockpilot-ticket-to-invoice");
    if (!raw) return;
    try {
      const prefill = parseTicketInvoicePrefill(raw);
      if (!prefill) throw new Error("Brouillon ticket invalide");
      const hydratedItems = prefill.items.filter(item => products.some(product => product.id === item.productId)).map(item => {
        // Ligne vendue au carton : reprise au carton, au prix du carton.
        const packaging = item.packagingId ? products.find(product => product.id === item.productId)?.packagings.find(value => value.id === item.packagingId && value.sellable) : undefined;
        if (packaging && item.quantity % packaging.unitsPerPackage === 0 && item.packagePriceCents != null) return { productId: item.productId, quantity: item.quantity / packaging.unitsPerPackage, packagingId: packaging.id, manualUnitPriceCents: item.packagePriceCents, discount: noDiscount };
        return { productId: item.productId, quantity: item.quantity, manualUnitPriceCents: item.unitPriceCents ?? null, discount: noDiscount };
      });
      if (hydratedItems.length) setCart(hydratedItems);
      if (prefill.customerId && customers.some(customer => customer.id === prefill.customerId)) setCustomerId(String(prefill.customerId));
      if (prefill.salesAgentId) setSalesAgentId(String(prefill.salesAgentId));
      if (prefill.cashierId) setCashierId(String(prefill.cashierId));
      sessionStorage.removeItem("stockpilot-ticket-to-invoice");
      ticketConversionApplied.current = true;
      toast.success("Ticket converti en brouillon de facture.");
    } catch {
      sessionStorage.removeItem("stockpilot-ticket-to-invoice");
    }
  }, [customers, documentType, products]);
  const customer = customers.find(item => item.id === Number(customerId));
  const selectedWarehouse = warehouses.find(warehouse => warehouse.id === selectedWarehouseId);
  // Le tarif grossiste ne s’applique que si l’entrepôt de la vente pratique la vente en gros.
  const isWholesaleCustomer = customer?.type === "wholesale" && selectedWarehouse?.wholesaleEnabled !== false;
  // Prix grossiste non défini (0) : le prix détail s’applique.
  const showWholesale = useWholesaleVisibility(selectedWarehouse ?? null);
  const basePrice = (product: { retailPriceCents: number; wholesalePriceCents: number }) =>
    isWholesaleCustomer && product.wholesalePriceCents > 0 ? product.wholesalePriceCents : product.retailPriceCents;
  // Agent commercial : masqué sans agent ou en mode « aucun », prérempli en mode « par défaut », obligatoire en mode « à chaque vente ».
  // Le caissier est choisi à l’encaissement (caisse partagée uniquement), pas à la création du document.
  const { data: checkoutSettings } = trpc.commerce.settings.checkout.useQuery();
  const agentRule = salesAgentField(checkoutSettings, agents.filter(agent => agent.type === "sales_agent" && agent.active).length);
  const showSalesAgentSelect = agentRule.show;
  const defaultSalesAgent = agents.find(agent => agent.id === checkoutSettings?.defaultSalesAgentId && agent.active && agent.type === "sales_agent");
  useEffect(() => {
    if (agentRule.mode === "default" && defaultSalesAgent) setSalesAgentId(current => current || String(defaultSalesAgent.id));
  }, [agentRule.mode, defaultSalesAgent?.id]);
  const { data: customerContext } =
    trpc.commerce.customers.invoiceContext.useQuery(
      { id: Number(customerId) },
      { enabled: Number(customerId) > 0 }
    );
  useEffect(() => {
    const address = customerContext?.deliveryAddress || customer?.address || "";
    const key = `${customerId}:${address}`;
    if (!customerId || deliveryPrefillKey.current === key) return;
    setDeliveryAddress(address);
    deliveryPrefillKey.current = key;
  }, [customer?.address, customerContext?.deliveryAddress, customerId]);
  useEffect(() => {
    const refreshVatChoice = () => setVatChoiceRevision(current => current + 1);
    window.addEventListener("stockpilot-vat-choice-change", refreshVatChoice);
    return () =>
      window.removeEventListener(
        "stockpilot-vat-choice-change",
        refreshVatChoice
      );
  }, []);
  // Tarifs négociés du client (comptes clients activés) : ils remplacent son prix et les paliers, comme au serveur.
  const { data: creditSettings } = trpc.customerCredit.settings.useQuery();
  const { data: negotiatedRows = [] } = trpc.customerCredit.prices.useQuery({ customerId: Number(customerId) }, { enabled: Boolean(creditSettings?.enabled) && Number(customerId) > 0 });
  const { data: customerAccount } = trpc.customerCredit.account.useQuery({ customerId: Number(customerId) }, { enabled: Boolean(creditSettings?.enabled) && Number(customerId) > 0 && documentType !== "quote" });
  const negotiatedPrices = new Map(Number(customerId) > 0 ? negotiatedRows.map(row => [row.productId, row.priceCents]) : []);
  const lines = cart
    .map(line => {
      const product = products.find(item => item.id === line.productId);
      if (!product) return null;
      const packaging = line.packagingId ? product.packagings.find(item => item.id === line.packagingId) ?? null : null;
      if (line.packagingId && !packaging) return null;
      const negotiated = negotiatedPrices.get(product.id);
      const pricing = packaging
        ? { unitPriceCents: basePrice(packagingPrices(packaging, product)), tierMinQuantity: null }
        : negotiated !== undefined
          ? { unitPriceCents: negotiated, tierMinQuantity: null }
          : priceForQuantityTier(
            basePrice(product),
            line.quantity,
            isWholesaleCustomer
              ? product.wholesalePriceTiers
              : (product.retailPriceTiers ?? product.priceTiers)
          );
      const unitPriceCents =
        line.manualUnitPriceCents ?? pricing.unitPriceCents;
      const subtotalCents = Math.round(unitPriceCents * line.quantity);
      // Promotion en cours : appliquée par le serveur aux lignes au tarif normal sans remise saisie (même calcul ici).
      const promoLine = { productId: product.id, category: product.category ?? "", quantity: roundQty(line.quantity * (packaging ? packaging.unitsPerPackage : 1)), lineSubtotalCents: subtotalCents, channel: documentType, customerType: isWholesaleCustomer ? "wholesale" as const : "ordinary" as const, today: new Date().toISOString().slice(0, 10) };
      const promoEligible = promoRules.length > 0 && line.discount.type === "none" && line.manualUnitPriceCents == null && negotiated === undefined;
      const promotion = promoEligible ? bestPromotion(promoRules, promoLine) : null;
      const promotionTip = promoEligible && !promotion ? promotionHint(promoRules, promoLine) : null;
      const discountCents = promotion ? promotion.discountCents : calculateDiscount(subtotalCents, line.discount);
      return {
        ...line,
        product,
        packaging,
        unitsPerLine: packaging ? packaging.unitsPerPackage : 1,
        maxQuantity: packaging ? Math.floor(roundQty(product.quantity / packaging.unitsPerPackage)) : roundQty(product.quantity),
        tariffCents: pricing.unitPriceCents,
        unitPriceCents,
        tierMinQuantity: pricing.tierMinQuantity,
        subtotalCents,
        discountCents,
        promotion,
        promotionTip,
        totalCents: subtotalCents - discountCents,
      };
    })
    .filter(Boolean) as Array<
    CartItem & {
      product: (typeof products)[number];
      packaging: (typeof products)[number]["packagings"][number] | null;
      unitsPerLine: number;
      maxQuantity: number;
      tariffCents: number;
      unitPriceCents: number;
      tierMinQuantity: number | null;
      subtotalCents: number;
      discountCents: number;
      promotion: { label: string; discountCents: number } | null;
      promotionTip: string | null;
      totalCents: number;
    }
  >;
  const subtotalCents = lines.reduce(
    (sum, line) => sum + line.subtotalCents,
    0
  );
  const lineNetCents = lines.reduce((sum, line) => sum + line.totalCents, 0);
  const manualInvoiceDiscountCents = calculateDiscount(lineNetCents, invoiceDiscount);
  // Points de fidélité utilisés en remise (facture d'un client enregistré).
  const loyalty = promoSettings?.loyalty;
  const customerPoints = customer?.loyaltyPoints ?? 0;
  const maxPoints = documentType === "invoice" && customer && loyalty ? redeemablePoints(loyalty, customerPoints, lineNetCents - manualInvoiceDiscountCents) : 0;
  const pointsUsed = Math.min(maxPoints, Math.max(0, Math.floor(Number(pointsInput) || 0)));
  const loyaltyDiscountCents = loyalty ? pointsUsed * loyalty.pointValueCents : 0;
  const invoiceDiscountCents = manualInvoiceDiscountCents + loyaltyDiscountCents;
  const taxableSubtotalCents = lineNetCents - invoiceDiscountCents;
  const sellerCanToggleVat = user?.role !== "seller" || Boolean(settings?.sellerCanToggleVat);
  const applyVat = settings?.vatEnabled && (sellerCanToggleVat ? sessionStorage.getItem("stockpilot-vat-choice") !== "false" : true);
  const storedVatRate = Number(sessionStorage.getItem("stockpilot-vat-rate"));
  const selectedPresetRate = vatRatePresets.find(
    rate => rate.rateBasisPoints === storedVatRate
  )?.rateBasisPoints;
  const vatRateBasisPoints = applyVat
    ? (selectedPresetRate ?? settings?.vatRateBasisPoints ?? 0)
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
  const deliveryFeeCents = Math.max(
    0,
    deliveryEnabled ? Math.round((Number(deliveryFeeInput) || 0) * 100) : 0
  );
  const totalCents = taxableSubtotalCents + vatCents + deliveryFeeCents;
  const maximumStockNotified = useRef<Set<number>>(new Set());
  void vatChoiceRevision;
  useEffect(() => {
    lines.forEach(line => {
      const atMaximum = isMaximumInvoiceQuantity(
        line.quantity,
        line.product.quantity
      );
      if (atMaximum && !maximumStockNotified.current.has(line.productId)) {
        maximumStockNotified.current.add(line.productId);
        toast.info(
          `${line.product.name} : stock maximum disponible atteint (${line.product.quantity}).`,
          {
            action: {
              label: "Voir le produit",
              onClick: () => setLocation(`/produits/${line.productId}`),
            },
          }
        );
      }
      if (!atMaximum) maximumStockNotified.current.delete(line.productId);
    });
  }, [lines, setLocation]);
  const filtered = useMemo(
    () =>
      products.filter(
        product =>
          product.quantity > 0 &&
          matchesSearch(query, product.name, product.reference, product.category, product.description, product.barcode ?? "", ...product.packagings.map(packaging => packaging.barcode ?? ""))
      ),
    [products, query]
  );
  const invoiceEntries = useMemo(() => query.trim() ? filtered.map(product => ({ kind: "product" as const, key: `p${product.id}`, product })) : groupCatalog(filtered), [filtered, query]);
  const variantEntry = variantModelId === null ? null : groupCatalog(products).find(entry => entry.kind === "model" && entry.modelId === variantModelId) as Extract<CatalogEntry<(typeof products)[number]>, { kind: "model" }> | undefined;
  // Facture d'un produit à numéros de série : choix de l'unité livrée (le devis ne réserve rien).
  const [serialPick, setSerialPick] = useState<number | null>(null);
  const setLineSerials = (productId: number, serials: string[]) => setCart(current => {
    const existing = current.find(item => item.productId === productId);
    if (!serials.length) return existing ? current.map(item => item.productId === productId ? { ...item, serialNumbers: [] } : item) : current;
    return existing ? current.map(item => item.productId === productId ? { ...item, serialNumbers: serials, quantity: Math.max(item.quantity, serials.length) } : item) : [...current, { productId, quantity: serials.length, discount: noDiscount, serialNumbers: serials }];
  });
  const add = (productId: number, options?: { skipSerialPick?: boolean }) => {
    if (!options?.skipSerialPick && documentType === "invoice" && isOnline && selectedWarehouseId && products.find(item => item.id === productId)?.productType === "serial") { setSerialPick(productId); return; }
    addUnit(productId);
  };
  /** Nombre d'unités de base d'une ligne (1 pour la pièce, 24 pour un carton de 24). */
  const unitsOf = (item: CartItem) => item.packagingId ? products.find(product => product.id === item.productId)?.packagings.find(value => value.id === item.packagingId)?.unitsPerPackage ?? 1 : 1;
  const maxFor = (item: CartItem, stock: number) => unitsOf(item) > 1 ? Math.floor(roundQty(stock / unitsOf(item))) : roundQty(stock);
  const addUnit = (productId: number, packagingId: number | null = null) =>
    setCart(current => {
      const product = products.find(item => item.id === productId);
      const currentItem = current.find(item => item.productId === productId);
      if (!product) return current;
      if (currentItem && (currentItem.packagingId ?? null) !== packagingId) {
        const name = packagingId ? product.packagings.find(value => value.id === packagingId)?.name.toLowerCase() : product.unit;
        toast.info(`${product.name} est déjà sur le document : changez « Vendre en » sur sa ligne pour passer au ${name ?? "conditionnement"}.`);
        return current;
      }
      return currentItem
        ? current.map(item =>
            item.productId === productId
              ? {
                  ...item,
                  quantity: Math.min(item.quantity + 1, maxFor(item, product.quantity)),
                }
              : item
          )
        : [...current, { productId, quantity: 1, discount: noDiscount, ...(packagingId ? { packagingId } : {}) }];
    });
  /** Change l'unité de vente d'une ligne (pièce ↔ carton) : quantité 1 et prix du tarif. */
  const setLinePackaging = (productId: number, packagingId: number | null) =>
    setCart(current => current.map(item => item.productId === productId ? { ...item, packagingId, quantity: 1, manualUnitPriceCents: null } : item));
  const remove = (productId: number) =>
    setCart(current => current.filter(item => item.productId !== productId));
  const adjustQuantity = (productId: number, delta: number) =>
    setCart(current =>
      current.map(item => {
        if (item.productId !== productId) return item;
        const product = products.find(candidate => candidate.id === productId);
        return product
          ? {
              ...item,
              quantity: nextInvoiceQuantity(
                item.quantity,
                delta,
                maxFor(item, product.quantity)
              ),
              serialNumbers: item.serialNumbers?.slice(0, nextInvoiceQuantity(item.quantity, delta, maxFor(item, product.quantity))),
            }
          : item;
      })
    );
  const setQuantity = (productId: number, requested: number) => {
    if (!Number.isFinite(requested) || requested <= 0) return;
    setCart(current =>
      current.map(item => {
        if (item.productId !== productId) return item;
        const product = products.find(candidate => candidate.id === productId);
        return product
          ? {
              ...item,
              quantity: nextInvoiceQuantity(
                item.quantity,
                requested - item.quantity,
                maxFor(item, product.quantity),
                product.decimalQuantities && !item.packagingId ? 0.001 : 1
              ),
            }
          : item;
      })
    );
  };
  const setLineDiscount = (productId: number, discount: DiscountForm) =>
    setCart(current =>
      current.map(item =>
        item.productId === productId ? { ...item, discount } : item
      )
    );
  const setManualUnitPrice = (productId: number, value: string) => {
    if (value === "")
      return setCart(current =>
        current.map(item =>
          item.productId === productId
            ? { ...item, manualUnitPriceCents: null }
            : item
        )
      );
    const proposedCents = Math.max(0, Math.round(Number(value) * 100));
    const line = lines.find(item => item.productId === productId);
    const isLowerPrice = Boolean(line && proposedCents < line.tariffCents);
    if (
      user?.role === "seller" &&
      isLowerPrice &&
      !settings?.sellerCanSellBelowPrice
    )
      return toast.error(
        "Un prix inférieur au tarif n’est pas autorisé pour les vendeurs."
      );
    if (
      user?.role === "seller" &&
      !isLowerPrice &&
      proposedCents !== line?.tariffCents &&
      !settings?.sellerCanOverridePrice
    )
      return toast.error(
        "La modification du prix de vente n’est pas autorisée pour les vendeurs."
      );
    setCart(current =>
      current.map(item =>
        item.productId === productId
          ? { ...item, manualUnitPriceCents: proposedCents }
          : item
      )
    );
  };
  // Produits réglementés : document du client demandé puis document relancé.
  const authorizationPrompt = useAuthorizationPrompt();
  const draft = trpc.transactions.createDraft.useMutation({
    onSuccess: result => {
      utils.transactions.list.invalidate();
      utils.dashboard.get.invalidate();
      toast.success(
        `${documentType === "quote" ? "Devis" : "Facture"} ${result.invoiceNumber} enregistré.`,
        {
          description:
            documentType === "quote"
              ? "Vous pouvez l’imprimer ou le partager."
              : "Vous pouvez l’imprimer ou procéder à son encaissement.",
        }
      );
    },
    onError: (error, variables) => { if (!authorizationPrompt.handle(error, documents => draft.mutate({ ...variables, authorizationDocuments: documents }))) toast.error(error.message); },
  });
  const payload = () => ({
    channel: documentType,
    warehouseId: selectedWarehouseId ?? undefined,
    customerId: customerId ? Number(customerId) : null,
    salesAgentId:
      salesAgentId && salesAgentId !== "none"
        ? Number(salesAgentId)
        : null,
    cashierId: cashierId && cashierId !== "none" ? Number(cashierId) : null,
    salesAgentSelectionMade: !agentRule.required || Boolean(salesAgentId),
    cashierSelectionMade: true,
    note: null,
    deliveryAddress: deliveryEnabled ? deliveryAddress.trim() || null : null,
    deliveryFeeCents,
    applyVat,
    vatRateBasisPoints: applyVat ? vatRateBasisPoints : undefined,
    invoiceDiscount: discountPayload(invoiceDiscount),
    ...(pointsUsed > 0 ? { loyaltyPoints: pointsUsed } : {}),
    items: cart.map(item => ({
      productId: item.productId,
      quantity: roundQty(item.quantity * unitsOf(item)),
      ...(item.packagingId ? { packagingId: item.packagingId } : {}),
      manualUnitPriceCents: item.manualUnitPriceCents ?? null,
      discount: discountPayload(item.discount),
      ...(documentType === "invoice" && item.serialNumbers?.length ? { serialNumbers: item.serialNumbers } : {}),
      vatRateBasisPoints: applyVat
        ? (products.find(product => product.id === item.productId)?.vatRateBasisPoints ?? vatRateBasisPoints)
        : 0,
    })),
  });
  const ensure = () => {
    if (!selectedWarehouseId) {
      toast.error("Sélectionnez un entrepôt opérationnel.");
      return false;
    }
    if (!customerId) {
      toast.error(
        `Sélectionnez un client pour créer le ${documentType === "quote" ? "devis" : "facture"}.`
      );
      return false;
    }
    if (agentRule.required && !salesAgentId) {
      toast.error("Sélectionnez un agent commercial ou l’option Aucun.");
      return false;
    }
    if (!cart.length) {
      toast.error(
        `Ajoutez au moins un produit au ${documentType === "quote" ? "devis" : "à la facture"}.`
      );
      return false;
    }
    return true;
  };
  const save = () => {
    if (!ensure()) return;
    const next = payload();
    if (!isOnline) {
      if (!next.customerId) return;
      queueInvoiceDraft({
        ...next,
        warehouseId: next.warehouseId ?? 0,
        customerId: next.customerId,
      } as OfflineInvoiceDraft);
      toast.success(
        `${documentType === "quote" ? "Devis" : "Facture"} enregistré hors connexion. Il sera synchronisé au retour d’Internet.`
      );
      setLocation(documentPath);
      return;
    }
    draft.mutate(next, { onSuccess: () => setLocation(documentPath) });
  };
  const print = () => {
    if (!isOnline)
      return toast.error(
        "L’impression est disponible après la synchronisation de la facture."
      );
    if (!ensure()) return;
    draft.mutate(payload(), {
      onSuccess: result =>
        setLocation(
          `${documentPath}?${documentType === "quote" ? "devis" : "facture"}=${result.id}&print=a4`
        ),
    });
  };
  const abandonInvoice = trpc.transactions.removeDraft.useMutation({ onSuccess: () => { void utils.transactions.list.invalidate(); toast.info("Encaissement annulé : la facture n’a pas été enregistrée. Vos produits sont conservés."); }, onError: error => toast.error(error.message) });
  const collect = () => {
    if (documentType === "quote") return;
    if (!ensure()) return;
    const next = payload();
    if (!isOnline) {
      if (!next.customerId) return;
      setCheckoutSale({
        id: null,
        totalCents,
        invoiceNumber: "Facture hors connexion",
        salesAgentId: next.salesAgentId,
        cashierId: next.cashierId,
        offlineDraft: {
          ...next,
          warehouseId: next.warehouseId ?? 0,
          customerId: next.customerId,
        } as OfflineInvoiceDraft,
      });
      return;
    }
    draft.mutate(next, { onSuccess: result => setCheckoutSale(result) });
  };
  const scanProduct = (code = scan) => {
    // Code d'un carton, code-barres ou référence du produit, sinon numéro de série.
    const match = resolveCatalogCode(products, code);
    const product = match?.product;
    if (match?.packaging) {
      if (!match.packaging.sellable) return toast.error(`« ${match.packaging.name} » n’est pas vendable.`);
      addUnit(match.product.id, match.packaging.id);
      setScan("");
      setPickerOpen(false);
      return;
    }
    if (!product) {
      // Code inconnu : numéro de série (IMEI) d'une unité en stock ?
      if (documentType !== "invoice" || !isOnline || !selectedWarehouseId) return toast.error("Aucun produit ne correspond à ce code.");
      void utils.serials.scan.fetch({ code: code.trim(), warehouseId: selectedWarehouseId }).then(found => {
        const owner = found && products.find(item => item.id === found.productId);
        if (!found || !owner) return toast.error("Aucun produit ni numéro de série ne correspond à ce code.");
        if (!found.available) return toast.error(`Le numéro ${found.serialNumber} n’est pas en stock dans cet entrepôt.`);
        const line = cart.find(item => item.productId === owner.id);
        if (line?.serialNumbers?.some(serial => serial.toUpperCase() === found.serialNumber.toUpperCase())) return toast.info(`${found.serialNumber} est déjà sur la facture.`);
        setLineSerials(owner.id, [...(line?.serialNumbers ?? []), found.serialNumber]);
        setScan(""); setPickerOpen(false);
        toast.success(`${owner.name} · ${found.serialNumber} ajouté.`);
      }).catch(error => toast.error(error instanceof Error ? error.message : "Recherche impossible."));
      return;
    }
    add(product.id);
    setScan("");
    setPickerOpen(false);
    toast.success(`${product.name} ajouté.`);
  };
  const salesAgents = agents.filter(
    agent => agent.type === "sales_agent" && agent.active
  );
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {authorizationPrompt.dialog}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-[22px] font-bold tracking-tight text-foreground">
            {documentType === "quote" ? "Créer un devis" : "Créer une facture"}
          </h1>
        </div>
        <Button variant="outline" onClick={() => setLocation(documentPath)}>
          Retour aux {documentType === "quote" ? "devis" : "factures"}
        </Button>
      </header>
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="space-y-4 rounded-xl border border-border bg-card p-5">
          <h2 className="font-semibold">Client et intervenants</h2>
          {/* Un seul dépôt : le choix est implicite, la case n’est pas affichée. */}
          {warehouses.filter(warehouse => warehouse.active).length > 1 && <div className="space-y-2"><Label>Entrepôt opérationnel</Label><Select value={selectedWarehouseId ? String(selectedWarehouseId) : "unselected"} onValueChange={value => { const nextId = value === "unselected" ? null : Number(value); if (nextId !== selectedWarehouseId && cart.length && !window.confirm("Changer d’entrepôt videra les produits ajoutés. Continuer ?")) return; if (nextId !== selectedWarehouseId) setCart([]); if (isAdmin && nextId) setActiveWarehouseId(nextId); setSelectedWarehouseId(nextId); }}><SelectTrigger><SelectValue placeholder="Sélectionner un entrepôt" /></SelectTrigger><SelectContent><SelectItem value="unselected">Sélectionner un entrepôt</SelectItem>{warehouses.filter(warehouse => warehouse.active).map(warehouse => <SelectItem key={warehouse.id} value={String(warehouse.id)}>{warehouse.name}{warehouse.isDefault ? " · Principal" : ""}</SelectItem>)}</SelectContent></Select><p className="text-xs text-faint">Les disponibilités et le mouvement de sortie seront enregistrés pour ce dépôt.</p></div>}
          <div className="space-y-2">
            <Label>
              Client <span className="text-destructive">*</span>
            </Label>
            <SearchableSelect
              ariaLabel="Client"
              value={customerId}
              onValueChange={setCustomerId}
              placeholder="Sélectionner un client"
              searchPlaceholder="Nom, téléphone ou n° fiscal du client"
              options={customers.map(item => ({ value: String(item.id), label: item.name, hint: [item.type === "wholesale" ? "Grossiste" : "Ordinaire", item.phone].filter(Boolean).join(" · "), keywords: [item.phone, item.taxNumber, item.email] }))}
            />
            {customer && (
              <div className="flex flex-wrap items-center gap-2">
                <Badge className="border-0 bg-primary/10 text-primary">
                  Tarif {isWholesaleCustomer ? "grossiste" : "détail"}{" "}
                  appliqué
                </Badge>
                {prefilledCustomerId && (
                  <Badge className="border-0 bg-success-soft text-success ">
                    Client prérempli depuis sa fiche
                  </Badge>
                )}
                {negotiatedRows.length > 0 && <Badge className="border-0 bg-primary/10 text-primary">{negotiatedRows.length} tarif(s) négocié(s)</Badge>}
              </div>
            )}
            {customerAccount && (customerAccount.outstandingCents > 0 || customerAccount.customer.creditBlocked) && (
              <p className={`rounded-lg px-3 py-2 text-xs ${customerAccount.customer.creditBlocked || customerAccount.overdueCents > 0 || (customerAccount.availableCents !== null && customerAccount.availableCents <= 0) ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground"}`}>
                {customerAccount.customer.creditBlocked ? "Crédit suspendu : vente au comptant uniquement. " : ""}
                Encours {formatCurrency(customerAccount.outstandingCents)}
                {customerAccount.overdueCents > 0 ? ` · ${formatCurrency(customerAccount.overdueCents)} échu (${customerAccount.maxOverdueDays} j)` : ""}
                {customerAccount.availableCents !== null ? ` · crédit encore possible ${formatCurrency(customerAccount.availableCents)}` : ""}
              </p>
            )}
          </div>
          {settings?.customerSuggestionsEnabled !== false && customerContext?.suggestions.length ? (
            <div className="rounded-xl border border-primary/20 bg-primary/[0.045] p-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" />
                <p className="text-sm font-semibold">
                  Produits habituellement achetés
                </p>
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {customerContext.suggestions.slice(0, settings?.customerSuggestionsLimit ?? 4).map(item => (
                  <button
                    type="button"
                    key={item.productId}
                    onClick={() => add(item.productId)}
                    className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-left transition hover:border-primary/40 hover:bg-primary/[0.05]"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {item.name}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {item.purchaseCount} achat
                        {item.purchaseCount > 1 ? "s" : ""} ·{" "}
                        {item.availableQuantity >= SERVICE_SELLABLE_QUANTITY ? "Service" : `Stock ${item.availableQuantity}`}
                      </span>
                    </span>
                    <Plus className="h-4 w-4 shrink-0 text-primary" />
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {showSalesAgentSelect && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>
                  Agent commercial {agentRule.required && <span className="text-destructive">*</span>}
                </Label>
                <SearchableSelect
                  ariaLabel="Agent commercial"
                  value={salesAgentId}
                  onValueChange={setSalesAgentId}
                  placeholder="Sélectionner un agent ou Aucun"
                  searchPlaceholder="Nom de l’agent"
                  options={[{ value: "none", label: "Aucun" }, ...salesAgents.map(agent => ({ value: String(agent.id), label: agent.name }))]}
                />
              </div>
            </div>
          )}
        </div>
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">Produits</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Ajoutez les articles à facturer.
              </p>
            </div>
            <Button
              onClick={() => setPickerOpen(true)}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="mr-2 h-4 w-4" />
              Ajouter un produit
            </Button>
          </div>
          <div className="mt-5 space-y-3">
            {lines.length ? (
              lines.map(line => (
                <div
                  key={line.productId}
                  className="space-y-3 rounded-xl border border-border p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {line.product.name}
                      </p>
                      {documentType === "invoice" && line.product.productType === "serial" && <CartSerials serials={line.serialNumbers} onEdit={isOnline && selectedWarehouseId ? () => setSerialPick(line.productId) : undefined} />}
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <div className="inline-flex items-center rounded-md border border-border bg-background">
                          <Button
                            type="button"
                            aria-label={`Diminuer la quantité de ${line.product.name}`}
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 rounded-r-none"
                            disabled={line.quantity <= 1}
                            onClick={() => adjustQuantity(line.productId, -1)}
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </Button>
                          <QuantityInput
                            label={`Quantité de ${line.product.name}`}
                            value={line.quantity}
                            decimal={Boolean(line.product.decimalQuantities) && !line.packaging}
                            positive
                            onChange={next => setQuantity(line.productId, next)}
                            className={`h-7 rounded-none border-y-0 px-1 text-center text-xs font-semibold ${line.product.decimalQuantities && !line.packaging ? "w-16" : "w-12"}`}
                          />
                          <Button
                            type="button"
                            aria-label={`Augmenter la quantité de ${line.product.name}`}
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 rounded-l-none"
                            disabled={line.quantity >= line.maxQuantity}
                            onClick={() => adjustQuantity(line.productId, 1)}
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                        <span>×</span>
                        <DraftNumberInput
                          label={line.packaging ? `Prix du ${line.packaging.name.toLowerCase()} de ${line.product.name}` : `Prix unitaire de ${line.product.name}`}
                          min={0}
                          commitOnBlur
                          value={Math.round(line.unitPriceCents / 100)}
                          onCommit={next => setManualUnitPrice(line.productId, String(next))}
                          className="h-7 w-28 bg-background text-xs font-medium text-foreground"
                          disabled={
                            user?.role === "seller" &&
                            !settings?.sellerCanOverridePrice &&
                            !settings?.sellerCanSellBelowPrice
                          }
                        />
                        <span>{currencyLabel()}{line.packaging ? ` le ${line.packaging.name.toLowerCase()}` : line.product.decimalQuantities ? ` le ${line.product.unit}` : ""}</span>
                      </div>
                      {line.product.packagings.some(item => item.sellable) && <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><label className="flex items-center gap-1.5">Vendre en<select aria-label={`Vendre ${line.product.name} en`} value={line.packagingId ?? ""} onChange={event => setLinePackaging(line.productId, event.target.value ? Number(event.target.value) : null)} className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"><option value="">{line.product.unit}</option>{line.product.packagings.filter(item => item.sellable).map(item => <option key={item.id} value={item.id}>{packagingLabel(item, line.product.unit)}</option>)}</select></label>{line.packaging && <span>= {line.quantity * line.unitsPerLine} {plural(line.product.unit, line.quantity * line.unitsPerLine)}</span>}</div>}
                    </div>
                    <div className="flex items-center gap-3">
                      <p className="font-semibold">
                        {formatCurrency(line.totalCents)}
                      </p>
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => remove(line.productId)}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </div>
                  {line.tierMinQuantity && <div className="text-xs text-muted-foreground">Palier dès {line.tierMinQuantity} {line.product.unit}</div>}
                  {line.promotion && <div className="inline-flex items-center gap-1 rounded-md bg-success-soft px-1.5 py-0.5 text-xs font-medium text-success"><Tag className="h-3 w-3" />{line.promotion.label} · −{formatCurrency(line.promotion.discountCents)}</div>}
                  {line.promotionTip && <div className="flex items-center gap-1 text-xs text-primary"><Tag className="h-3 w-3 shrink-0" />{line.promotionTip}</div>}
                  {(user?.role !== "seller" || sellerDiscountPermissions?.sellerCanLineDiscount) && <DiscountEditor
                    compact
                    label="Remise ligne"
                    value={line.discount}
                    onChange={discount =>
                      setLineDiscount(line.productId, discount)
                    }
                  />}
                </div>
              ))
            ) : (
              <div className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
                <ShoppingBag className="mx-auto h-5 w-5" />
                <p className="mt-2">Aucun produit ajouté.</p>
              </div>
            )}
          </div>
          <div className="mt-5 space-y-3 border-t border-border pt-4">
            <div className="rounded-xl border border-border bg-muted/20 p-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-primary" />
                  <div>
                    <p className="text-sm font-semibold">Livraison</p>
                    <p className="text-xs text-muted-foreground">Ajoutez une adresse et des frais uniquement si nécessaire.</p>
                  </div>
                </div>
                <div className="flex items-center gap-2"><Label htmlFor="delivery-enabled" className="text-sm font-medium">{deliveryEnabled ? "Activée" : "Désactivée"}</Label><Switch id="delivery-enabled" checked={deliveryEnabled} onCheckedChange={setDeliveryEnabled} /></div>
              </div>
              {deliveryEnabled && <div className="mt-4 grid gap-3 md:grid-cols-[1fr_220px]">
                <div className="space-y-2">
                  <Label htmlFor="delivery-address">Adresse de livraison</Label>
                  <Textarea id="delivery-address" value={deliveryAddress} onChange={event => setDeliveryAddress(event.target.value)} placeholder={customer ? "Adresse de livraison" : "Sélectionnez d’abord un client"} disabled={!customer} className="min-h-20" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="delivery-fee">Frais de livraison</Label>
                  <div className="flex items-center gap-2"><Input id="delivery-fee" type="number" min="0" step="1" inputMode="decimal" value={deliveryFeeInput} onChange={event => setDeliveryFeeInput(event.target.value)} placeholder="0" /><span className="text-sm text-muted-foreground">{settings?.currency ?? "XOF"}</span></div>
                </div>
              </div>}
            </div>
            {(user?.role !== "seller" || sellerDiscountPermissions?.sellerCanInvoiceDiscount) && <DiscountEditor label="Remise facture" value={invoiceDiscount} onChange={setInvoiceDiscount} />}
            {documentType === "invoice" && customer && loyalty?.enabled && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/20 p-3">
              <div className="flex items-center gap-2"><Gift className="h-4 w-4 text-primary" /><div><p className="text-sm font-semibold">Points de fidélité : {customerPoints.toLocaleString("fr-FR")}</p><p className="text-xs text-muted-foreground">{maxPoints > 0 ? `Jusqu’à ${maxPoints.toLocaleString("fr-FR")} points utilisables, soit ${formatCurrency(maxPoints * loyalty.pointValueCents)}.` : customerPoints < loyalty.minRedeemPoints ? `Utilisables à partir de ${loyalty.minRedeemPoints} points.` : "Aucun point utilisable sur ce montant."}</p></div></div>
              {maxPoints > 0 && <div className="flex items-center gap-2"><Input aria-label="Points à utiliser" type="number" min="0" max={maxPoints} step="1" inputMode="numeric" value={pointsInput} onChange={event => setPointsInput(event.target.value)} placeholder="0" className="h-9 w-28" /><Button type="button" variant="outline" size="sm" onClick={() => setPointsInput(String(maxPoints))}>Tout utiliser</Button></div>}
            </div>}
            {settings?.vatEnabled ? <DocumentVatRateSelector rates={vatRatePresets} defaultRateBasisPoints={settings.vatRateBasisPoints} canToggle={sellerCanToggleVat} /> : null}
            <div className="space-y-1 text-sm text-muted-foreground">
              <div className="flex justify-between">
                <span>Sous-total</span>
                <span>{formatCurrency(subtotalCents)}</span>
              </div>
              {lineNetCents !== subtotalCents && (
                <div className="flex justify-between text-success">
                  <span>Remises lignes</span>
                  <span>-{formatCurrency(subtotalCents - lineNetCents)}</span>
                </div>
              )}
              {manualInvoiceDiscountCents > 0 && (
                <div className="flex justify-between text-success">
                  <span>Remise facture</span>
                  <span>-{formatCurrency(manualInvoiceDiscountCents)}</span>
                </div>
              )}
              {loyaltyDiscountCents > 0 && (
                <div className="flex justify-between text-success">
                  <span>{pointsUsed.toLocaleString("fr-FR")} points de fidélité</span>
                  <span>-{formatCurrency(loyaltyDiscountCents)}</span>
                </div>
              )}
              {deliveryFeeCents > 0 && (
                <div className="flex justify-between">
                  <span>Frais de livraison</span>
                  <span>{formatCurrency(deliveryFeeCents)}</span>
                </div>
              )}
              {vatCents > 0 && (
                <div className="flex justify-between">
                  <span>TVA ({vatRatesLabel(vatBreakdown.byRate.filter(rate => rate.vatCents > 0).map(rate => rate.vatRateBasisPoints)) || `${(vatRateBasisPoints / 100).toFixed(2)} %`})</span>
                  <span>{formatCurrency(vatCents)}</span>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs text-muted-foreground">
                  Total de la facture
                </p>
                <p className="text-2xl font-semibold">
                  {formatCurrency(totalCents)}
                </p>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    // Annuler abandonne la création : rien n’est enregistré, on revient à la page précédente.
                    if ((cart.length || customerId) && !window.confirm(`Abandonner ${documentType === "quote" ? "ce devis" : "cette facture"} ? Rien ne sera enregistré.`)) return;
                    setCart([]);
                    setCustomerId("");
                    if (window.history.length > 1) window.history.back();
                    else setLocation(documentPath);
                  }}
                >
                  <X className="mr-2 h-4 w-4" />
                  Annuler
                </Button>
                <Button
                  variant="outline"
                  onClick={save}
                  disabled={draft.isPending}
                  loading={draft.isPending}
                  loadingLabel="Enregistrement du document…"
                >
                  <FileText className="mr-2 h-4 w-4" />
                  Enregistrer
                </Button>
                <Button
                  variant="outline"
                  onClick={print}
                  disabled={draft.isPending}
                  loading={draft.isPending}
                  loadingLabel="Préparation de l’impression…"
                >
                  <Printer className="mr-2 h-4 w-4" />
                  Imprimer
                </Button>
                {documentType === "invoice" && (
                  <Button
                    onClick={collect}
                    disabled={draft.isPending}
                    loading={draft.isPending}
                    loadingLabel="Préparation de l’encaissement…"
                    className="bg-primary text-primary-foreground hover:bg-primary/90"
                  >
                    Encaisser
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="max-h-[85dvh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Ajouter un produit</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <div className="relative">
              <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input
                value={query}
                onChange={event => setQuery(event.target.value)}
                className="pl-9"
                placeholder="Rechercher par nom ou référence"
              />
            </div>
            <div className="flex gap-2">
              <Input
                value={scan}
                onChange={event => setScan(event.target.value)}
                onKeyDown={event => event.key === "Enter" && scanProduct()}
                placeholder="Code scanné"
                className="w-36"
              />
              <Button variant="outline" onClick={() => scanProduct()}>
                <Barcode className="mr-2 h-4 w-4" />
                Scan
              </Button>
              <Button
                aria-label="Scanner par caméra"
                size="icon"
                variant="outline"
                onClick={() => setCameraOpen(true)}
              >
                <Camera className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {invoiceEntries.map(entry => entry.kind === "model" ? (() => {
              const count = entry.variants.reduce((sum, variant) => sum + (cart.find(item => item.productId === variant.id)?.quantity ?? 0), 0);
              const range = priceRange(entry.variants.map(variant => ({ retailPriceCents: basePrice(variant) })));
              return <button key={entry.key} type="button" onClick={() => setVariantModelId(entry.modelId)} className={`relative flex items-center gap-3 rounded-xl border p-3 text-left transition ${count ? "border-primary bg-primary/10 ring-1 ring-primary/40" : "border-border hover:border-primary/50 hover:bg-primary/5"}`}>
                <ProductImage product={{ ...(entry.variants.find(variant => variant.imageThumbUrl || variant.imageUrl) ?? entry.variants[0]!), name: entry.name }} className="h-14 w-14 text-lg" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{entry.name}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{entry.variants.length} variante(s) disponible(s) · Stock {totalQuantity(entry.variants)}</span>
                  <span className="mt-1 block font-semibold text-primary">{range.min === range.max ? formatCurrency(range.min) : `dès ${formatCurrency(range.min)}`}</span>
                </span>
                {count > 0 && <span className="absolute right-2 top-2 grid h-6 min-w-6 place-items-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground">{count}</span>}
              </button>;
            })() : (product => {
              // Comme en vente rapide : le produit déjà ajouté est mis en évidence avec sa quantité.
              const inCart = cart.find(item => item.productId === product.id);
              return (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => add(product.id)}
                  aria-pressed={Boolean(inCart)}
                  className={`relative flex items-center gap-3 rounded-xl border p-3 text-left transition ${inCart ? "border-primary bg-primary/10 ring-1 ring-primary/40" : "border-border hover:border-primary/50 hover:bg-primary/5"}`}
                >
                  <ProductImage product={product} className="h-14 w-14 text-lg" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{product.name}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{product.reference} · {product.productType === "service" ? "Service" : `Stock ${formatQuantity(product.quantity)}`}</span><ExpiryBadge product={product} className="mt-1" /><AuthorizationBadge type={product.regulationProfileName} className="ml-1 mt-0.5" />
                    <span className="mt-1 block font-semibold text-primary">{formatCurrency(basePrice(product))}</span>
                    {showWholesale && !isWholesaleCustomer && <WholesalePriceLine product={product} className="mt-0.5" />}
                    {isWholesaleCustomer && product.wholesalePriceCents > 0 && <span className="mt-0.5 block text-xs text-muted-foreground">Prix de gros · détail {formatCurrency(product.retailPriceCents)}</span>}
                  </span>
                  {inCart && <span className="absolute right-2 top-2 grid h-6 min-w-6 place-items-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground">{formatQuantity(inCart.quantity)}</span>}
                </button>
              );
            })(entry.product))}
          </div>
          <div className="sticky bottom-0 -mx-6 -mb-6 mt-4 flex items-center justify-between gap-3 border-t border-border bg-background/95 px-6 py-3 backdrop-blur">
            <span className="text-sm text-muted-foreground">{cart.length} produit(s) · {cart.reduce((sum, item) => sum + item.quantity, 0)} unité(s)</span>
            <Button type="button" onClick={() => setPickerOpen(false)} className="bg-primary text-primary-foreground hover:bg-primary/90">Terminer</Button>
          </div>
        </DialogContent>
      </Dialog>
      {variantEntry && <VariantPicker open name={variantEntry.name} axes={variantEntry.axes} variants={variantEntry.variants} priceOf={variant => basePrice(variant as any)} inCart={Object.fromEntries(cart.map(item => [item.productId, item.quantity]))} onPick={add} onClose={() => setVariantModelId(null)} />}
      <BarcodeCameraDialog
        open={cameraOpen}
        onOpenChange={setCameraOpen}
        onDetected={code => scanProduct(code)}
      />
      {serialPick && selectedWarehouseId && (() => { const product = products.find(item => item.id === serialPick); const line = cart.find(item => item.productId === serialPick); return product ? <SerialPickDialog productId={product.id} productName={product.name} warehouseId={selectedWarehouseId} initial={line?.serialNumbers ?? []} onClose={() => setSerialPick(null)} onConfirm={serials => { setLineSerials(product.id, serials); setSerialPick(null); }} onAddWithout={() => { setSerialPick(null); addUnit(product.id); }} /> : null; })()}
      <CheckoutSheet
        open={documentType === "invoice" && Boolean(checkoutSale)}
        onOpenChange={open => !open && setCheckoutSale(null)}
        onAbandon={() => {
          // Encaissement abandonné : la facture créée par « Encaisser » est supprimée, le formulaire reste rempli.
          const abandoned = checkoutSale;
          setCheckoutSale(null);
          if (abandoned?.id) abandonInvoice.mutate({ saleId: abandoned.id, abandonedCheckout: true });
        }}
        sale={checkoutSale ? { ...checkoutSale, channel: "invoice" } : null}
        agents={agents}
        settings={settings}
        onComplete={() => {
          setCart([]);
          setDeliveryFeeInput("");
          setInvoiceDiscount(noDiscount);
          setCheckoutSale(null);
          setLocation(documentPath);
        }}
      />
    </div>
  );
}
function DefaultAssignment({ label, name }: { label: string; name: string }) {
  return (
    <div className="rounded-xl border border-primary/20 bg-primary/[0.06] p-3">
      <p className="text-xs font-semibold text-primary">
        {label}
      </p>
      <p className="mt-1 font-medium text-foreground">{name}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Rattachement automatique
      </p>
    </div>
  );
}
