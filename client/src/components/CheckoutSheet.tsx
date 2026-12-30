import { soldLotsLabel } from "@shared/productTypes";
import { formatQuantity } from "@shared/quantity";
import { soldSerialsLabel } from "@shared/serials";
import { displayLine } from "@shared/packaging";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "@/components/SearchableSelect";
import { companyLegalLine } from "@shared/companyLegal";
import { isTouchDevice } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { blankCheckoutAmounts, checkoutAmountToCents, distributeIntegralPayment, isExactIntegralPayment, isPosCheckout, updateIntegralPayment, type CheckoutPaymentMethod } from "@/lib/checkoutRules";
import { formatCurrency, currencyLabel } from "@/lib/format";
import { cashierField, salesAgentField } from "@/lib/assignmentRules";
import { trpc } from "@/lib/trpc";
import { whatsappLink } from "@/lib/quoteShare";
import { useLocation } from "wouter";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/_core/hooks/useAuth";
import { useOffline, type OfflineInvoiceDraft, type OfflinePosDraft } from "@/contexts/OfflineContext";
import { Banknote, CreditCard, Landmark, Loader2, Smartphone, Ticket, X } from "lucide-react";
import { changeSplit, normalizeVoucherCode } from "@shared/changeVouchers";
import { formatDate } from "@/lib/format";
import { voucherBlockHtml } from "@/lib/voucherPrint";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

type Method = CheckoutPaymentMethod;
const NO_AGENTS: never[] = [];
type Agent = { id: number; name: string; type: "sales_agent" | "cashier" | "staff"; active: boolean };
type PaymentSettings = { receiptPrintMode?: "ask" | "auto" | "never" | null; defaultSalesAgentId?: number | null; defaultCashierId?: number | null; requireSalesAgent?: boolean | null; requireCashier?: boolean | null; paymentCashEnabled?: boolean; paymentCardEnabled?: boolean; paymentMobileMoneyEnabled?: boolean; changeVouchersEnabled?: boolean | null; changeVoucherOnReturns?: boolean | null; paymentBankTransferEnabled?: boolean; paymentCreditEnabled?: boolean; companyName?: string | null; companyLogoUrl?: string | null; companyAddress?: string | null; companyPhone?: string | null; companyEmail?: string | null; companyFooter?: string | null; ticketHeader?: string | null; ticketFooter?: string | null; ticketWidthMm?: "58" | "80" | null };
const paymentMethods: Array<{ id: Method; label: string; icon: typeof Banknote; setting: keyof PaymentSettings }> = [
  { id: "cash", label: "Espèces", icon: Banknote, setting: "paymentCashEnabled" },
  { id: "mobile_money", label: "Mobile money", icon: Smartphone, setting: "paymentMobileMoneyEnabled" },
  { id: "card", label: "Carte", icon: CreditCard, setting: "paymentCardEnabled" },
  { id: "bank_transfer", label: "Virement", icon: Landmark, setting: "paymentBankTransferEnabled" },
  { id: "credit", label: "Crédit", icon: Landmark, setting: "paymentCreditEnabled" },
  { id: "voucher", label: "Avoir", icon: Ticket, setting: "changeVouchersEnabled" },
];

const receiptMethodLabel: Record<Method, string> = { cash: "Espèces", mobile_money: "Mobile money", card: "Carte", bank_transfer: "Virement", credit: "Crédit", voucher: "Avoir" };
const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character] || character);
export function printPosReceipt(detail: any, identity: PaymentSettings | undefined, receiptWindow: Window | null) {
  const popup = receiptWindow && !receiptWindow.closed ? receiptWindow : window.open("", "kasocaisse-pos-receipt", "width=460,height=760");
  if (!popup) return false;
  const sale = detail.sale; const payments = detail.payments?.length ? detail.payments : [{ method: sale.paymentMethod, amountCents: sale.amountPaidCents }]; const width = identity?.ticketWidthMm || "80";
  const items = detail.items.map((item: any) => `<div class="item"><div><strong>${escapeHtml(item.productName)}</strong>${item.productDetails ? `<small>${escapeHtml(item.productDetails)}</small>` : ""}${soldLotsLabel(item.lotsJson) ? `<small>${escapeHtml(soldLotsLabel(item.lotsJson)!)}</small>` : ""}${soldSerialsLabel(item.serialsJson, item.warrantyEndsAt) ? `<small>${escapeHtml(soldSerialsLabel(item.serialsJson, item.warrantyEndsAt)!)}</small>` : ""}${displayLine(item).packagingNote ? `<small>${escapeHtml(displayLine(item).packagingNote!)}</small>` : ""}<small>${escapeHtml(displayLine(item).quantityLabel)} × ${formatCurrency(displayLine(item).unitPriceCents)}${item.discountCents > 0 ? ` · ${item.promotionLabel ? escapeHtml(item.promotionLabel) : "Remise"} -${formatCurrency(item.discountCents)}` : ""}</small></div><b>${formatCurrency(item.lineTotalCents)}</b></div>`).join("");
  const paymentLines = payments.map((payment: any) => `<div class="row"><span>${escapeHtml(receiptMethodLabel[payment.method as Method] || payment.method)}</span><b>${formatCurrency(payment.amountCents)}</b></div>`).join("");
  popup.document.write(`<!doctype html><html><head><title>Reçu ${escapeHtml(sale.invoiceNumber)}</title><style>@page{size:${width}mm auto;margin:0}*{box-sizing:border-box}body{width:${width}mm;margin:0 auto;padding:7mm 5mm;font-family:Arial,sans-serif;color:#14213d;font-size:11px}.center{text-align:center}.logo{max-width:42mm;max-height:18mm;object-fit:contain;margin:0 auto 3mm}.muted{color:#5f6b7a;font-size:9px}.divider{border-top:1px dashed #94a3b8;margin:4mm 0}.item,.row{display:flex;justify-content:space-between;gap:3mm;align-items:flex-start;margin:2.5mm 0}.item strong{display:block;font-size:11px}.item small{display:block;color:#5f6b7a;margin-top:1mm}.total{display:flex;justify-content:space-between;font-size:15px;font-weight:700;margin-top:3mm}.badge{display:inline-block;background:#007B8B;color:#fff;border-radius:99px;padding:1mm 3mm;font-size:9px;font-weight:bold;letter-spacing:.06em}.footer{margin-top:6mm;text-align:center;font-size:9px;color:#5f6b7a}</style></head><body><header class="center">${identity?.companyLogoUrl ? `<img class="logo" src="${escapeHtml(identity.companyLogoUrl)}" alt="Logo" />` : ""}<strong>${escapeHtml(identity?.companyName || "KasoCaisse")}</strong>${identity?.companyAddress ? `<div class="muted">${escapeHtml(identity.companyAddress)}</div>` : ""}${companyLegalLine(identity as any) ? `<div class="muted" style="font-size:10px">${escapeHtml(companyLegalLine(identity as any))}</div>` : ""}${identity?.companyPhone ? `<div class="muted">${escapeHtml(identity.companyPhone)}</div>` : ""}<div class="divider"></div><span class="badge">REÇU POS</span><h3>${escapeHtml(sale.invoiceNumber)}</h3><div class="muted">${new Date(sale.createdAt).toLocaleString("fr-FR")}</div>${identity?.ticketHeader ? `<p>${escapeHtml(identity.ticketHeader)}</p>` : ""}</header><div class="divider"></div>${items}<div class="divider"></div>${sale.invoiceDiscountCents > 0 ? `<div class="row"><span>Remise facture</span><b>-${formatCurrency(sale.invoiceDiscountCents)}</b></div>` : ""}<div class="total"><span>TOTAL</span><span>${formatCurrency(sale.totalCents)}</span></div><div class="divider"></div><strong>Règlement</strong>${paymentLines}<div class="divider"></div><div class="row"><span>Vendeur</span><span>${escapeHtml(detail.participants?.seller?.name || "—")}</span></div>${detail.participants?.cashier ? `<div class="row"><span>Caissier</span><span>${escapeHtml(detail.participants.cashier.name)}</span></div>` : ""}${detail.participants?.salesAgent ? `<div class="row"><span>Agent commercial</span><span>${escapeHtml(detail.participants.salesAgent.name)}</span></div>` : ""}${(detail.changeVouchers ?? []).map((voucher: any) => voucherBlockHtml({ ...voucher, customerName: voucher.customerId ? detail.customer?.name : null })).join("")}<footer class="footer">${escapeHtml(identity?.ticketFooter || identity?.companyFooter || "Merci de votre achat")}</footer></body></html>`);
  popup.document.close(); popup.focus(); window.setTimeout(() => { popup.print(); popup.close(); }, 280); return true;
}

export function printOfflinePosReceipt(draft: OfflinePosDraft, checkout: { payments: Array<{ method: Method; amountCents: number }> }, totalCents: number, identity: PaymentSettings | undefined, receiptWindow: Window | null, operationId: string) {
  const popup = receiptWindow && !receiptWindow.closed ? receiptWindow : window.open("", "kasocaisse-offline-pos-receipt", "width=460,height=760");
  if (!popup) return false;
  const width = identity?.ticketWidthMm || "80";
  const paidCents = checkout.payments.reduce((sum, payment) => sum + payment.amountCents, 0);
  const items = draft.items.map(item => `<div class="item"><div><strong>${escapeHtml(item.productName)}</strong><small>${formatQuantity(item.quantity)} × ${formatCurrency(item.unitPriceCents)}</small></div><b>${formatCurrency(item.lineTotalCents)}</b></div>`).join("");
  const payments = checkout.payments.map(payment => `<div class="row"><span>${escapeHtml(receiptMethodLabel[payment.method])}</span><b>${formatCurrency(payment.amountCents)}</b></div>`).join("");
  popup.document.write(`<!doctype html><html><head><title>Reçu provisoire</title><style>@page{size:${width}mm auto;margin:0}*{box-sizing:border-box}body{width:${width}mm;margin:0 auto;padding:7mm 5mm;font-family:Arial,sans-serif;color:#14213d;font-size:11px}.center{text-align:center}.muted{color:#5f6b7a;font-size:9px}.divider{border-top:1px dashed #94a3b8;margin:4mm 0}.item,.row{display:flex;justify-content:space-between;gap:3mm;align-items:flex-start;margin:2.5mm 0}.item strong{display:block;font-size:11px}.item small{display:block;color:#5f6b7a;margin-top:1mm}.total{display:flex;justify-content:space-between;font-size:15px;font-weight:700;margin-top:3mm}.badge{display:inline-block;background:#b45309;color:#fff;border-radius:99px;padding:1mm 3mm;font-size:9px;font-weight:bold;letter-spacing:.06em}.notice{margin:3mm 0;padding:2mm;border:1px solid #f59e0b;background:#fffbeb;color:#92400e;font-size:9px;text-align:center}.footer{margin-top:6mm;text-align:center;font-size:9px;color:#5f6b7a}</style></head><body><header class="center"><strong>${escapeHtml(identity?.companyName || "KasoCaisse")}</strong>${identity?.companyAddress ? `<div class="muted">${escapeHtml(identity.companyAddress)}</div>` : ""}${companyLegalLine(identity as any) ? `<div class="muted" style="font-size:10px">${escapeHtml(companyLegalLine(identity as any))}</div>` : ""}${identity?.companyPhone ? `<div class="muted">${escapeHtml(identity.companyPhone)}</div>` : ""}<div class="divider"></div><span class="badge">REÇU PROVISOIRE</span><h3>PROV-${escapeHtml(operationId.slice(-8).toUpperCase())}</h3><div class="muted">${new Date().toLocaleString("fr-FR")}</div></header><div class="notice">Vente enregistrée hors connexion. Ce reçu sera confirmé après synchronisation.</div><div class="divider"></div>${items}<div class="divider"></div><div class="total"><span>TOTAL</span><span>${formatCurrency(totalCents)}</span></div><div class="divider"></div><strong>Règlement</strong>${payments}<div class="divider"></div><div class="row"><span>Montant encaissé</span><b>${formatCurrency(paidCents)}</b></div><footer class="footer">${escapeHtml(identity?.ticketFooter || identity?.companyFooter || "Merci de votre achat")}</footer></body></html>`);
  popup.document.close(); popup.focus(); window.setTimeout(() => { popup.print(); popup.close(); }, 280); return true;
}

export function CheckoutSheet({ open, onOpenChange, onAbandon, sale, agents: agentsProp, settings: settingsProp, onComplete, handoverOption = false, deliveryRunId }: { /** Encaissement fait par le livreur pendant une tournée. */ deliveryRunId?: number; /** Ticket envoyé en caisse : case « articles remis au client » (sinon le vendeur les remet). */ handoverOption?: boolean; open: boolean; onOpenChange: (open: boolean) => void; /** Fermeture par l’utilisateur sans encaisser (Annuler, croix, Échap). */ onAbandon?: () => void; sale: { id: number | null; totalCents: number; customerId?: number | null; amountPaidCents?: number; invoiceNumber?: string; channel?: "pos" | "invoice"; salesAgentId?: number | null; cashierId?: number | null; offlineDraft?: OfflinePosDraft | OfflineInvoiceDraft } | null; agents: Agent[]; settings?: PaymentSettings; onComplete: (saleId: number | null, receiptWindow?: Window | null) => void }) {
  const utils = trpc.useUtils();
  const { user } = useAuth();
  // Liste des agents : celle de la page si elle est lisible (administrateur), sinon la liste réduite accessible à tout poste de vente.
  const { data: agentOptions } = trpc.commerce.agents.options.useQuery(undefined, { enabled: open && !agentsProp.length, staleTime: 60_000 });
  const agents = agentsProp.length ? agentsProp : (agentOptions ?? NO_AGENTS);
  // Les réglages complets ne sont lisibles que par l’administrateur : chaque poste lit ceux de l’encaissement.
  const { data: checkoutSettings } = trpc.commerce.settings.checkout.useQuery(undefined, { enabled: open, staleTime: 60_000 });
  const settings = useMemo<PaymentSettings | undefined>(() => checkoutSettings || settingsProp ? { ...(checkoutSettings ?? {}), ...Object.fromEntries(Object.entries(settingsProp ?? {}).filter(([, value]) => value !== undefined)) } as PaymentSettings : undefined, [checkoutSettings, settingsProp]);
  const { isOnline, queuePosSale, queueInvoiceSale } = useOffline();
  const receiptWindowRef = useRef<Window | null>(null);
  const receiptPopupBlockedRef = useRef(false);
  const isPos = isPosCheckout(sale);
  const [mode, setMode] = useState<"full" | "partial">("full");
  const [checked, setChecked] = useState<Method[]>([]);
  const [amounts, setAmounts] = useState<Record<Method, string>>(blankCheckoutAmounts);
  const [salesAgentId, setSalesAgentId] = useState("");
  const [cashierId, setCashierId] = useState("");
  const [handedOver, setHandedOver] = useState(false);
  const total = sale?.totalCents ?? 0;
  const previouslyPaid = sale?.amountPaidCents ?? 0;
  const remaining = Math.max(0, total - previouslyPaid);
  // L'avoir n'apparaît que si le module est activé (et en ligne : le solde est vérifié au serveur).
  const vouchersOn = settings?.changeVouchersEnabled === true && isOnline;
  const enabledMethods = paymentMethods.filter(method => method.id === "voucher" ? vouchersOn : settings?.[method.setting] !== false);
  // Avoir présenté (code vérifié) et monnaie rendue en avoir.
  const [voucherCode, setVoucherCode] = useState("");
  const voucherLookup = trpc.changeVouchers.lookup.useQuery({ code: voucherCode, saleCustomerId: sale?.customerId }, { enabled: open && vouchersOn && checked.includes("voucher") && Boolean(normalizeVoucherCode(voucherCode)), retry: false });
  const voucherInfo = voucherLookup.data;
  const [tendered, setTendered] = useState("");
  const [changeAsVoucher, setChangeAsVoucher] = useState("");

  // Remise à zéro du règlement seulement à l’ouverture (ou si le ticket change) : un rafraîchissement de la page ne doit pas effacer la saisie.
  useEffect(() => {
    if (!open || !sale) return;
    setMode("full"); setChecked([]); setAmounts(blankCheckoutAmounts); setHandedOver(false); setVoucherCode(""); setTendered(""); setChangeAsVoucher("");
  }, [open, sale?.id]);
  const agentsKey = agents.map(agent => `${agent.id}:${agent.type}:${agent.active}`).join(",");
  useEffect(() => {
    if (!open || !sale) return;
    // L’agent déjà porté par le ticket (choisi par le vendeur ou l’agent) est toujours repris ; sinon l’agent par défaut.
    const isActive = (id: number | null | undefined, type: Agent["type"]) => Boolean(id && agents.some(agent => agent.id === id && agent.active && agent.type === type));
    const agentRule = salesAgentField(settings, agents.filter(agent => agent.active && agent.type === "sales_agent").length);
    setSalesAgentId(isActive(sale.salesAgentId, "sales_agent") ? String(sale.salesAgentId) : agentRule.mode === "default" && isActive(settings?.defaultSalesAgentId, "sales_agent") ? String(settings!.defaultSalesAgentId) : agentRule.required ? "" : "none");
    setCashierId(isActive(sale.cashierId, "cashier") ? String(sale.cashierId) : isActive(settings?.defaultCashierId, "cashier") ? String(settings!.defaultCashierId) : "");
  }, [agentsKey, open, sale?.id, sale?.salesAgentId, sale?.cashierId, settings?.defaultSalesAgentId, settings?.defaultCashierId, settings?.requireSalesAgent]);

  const paidCents = useMemo(() => checked.reduce((sum, method) => sum + checkoutAmountToCents(amounts[method]), 0), [amounts, checked]);
  const toggle = (method: Method) => setChecked(current => {
    const next = current.includes(method) ? current.filter(value => value !== method) : [...current, method];
    setAmounts(amounts => mode === "full" ? distributeIntegralPayment(next, amounts, remaining) : { ...amounts, ...(next.includes(method) ? {} : { [method]: "" }) });
    return next;
  });
  const updateAmount = (method: Method, value: string) => setAmounts(current => {
    return mode === "full" ? updateIntegralPayment(checked, current, method, value, remaining) : { ...current, [method]: value };
  });
  const changeMode = (next: "full" | "partial") => { if (isPos) return; setMode(next); if (next === "full") setAmounts(current => distributeIntegralPayment(checked, current, remaining)); };
  const validFull = isExactIntegralPayment(checked, amounts, remaining);
  const validPartial = checked.length > 0 && paidCents > 0 && paidCents < remaining;
  const salesAgents = agents.filter(agent => agent.active && agent.type === "sales_agent"); const cashiers = agents.filter(agent => agent.active && agent.type === "cashier");
  const agentRule = salesAgentField(settings, salesAgents.length);
  const cashierRule = cashierField(settings, cashiers.length, user?.role === "cashier");
  const showSalesAgentSelect = agentRule.show; const showCashierSelect = cashierRule.show;
  const agentSelectionValid = (!agentRule.required || salesAgentId !== "") && (!cashierRule.required || (cashierId !== "" && cashierId !== "none"));
  const voucherAmount = checked.includes("voucher") ? checkoutAmountToCents(amounts.voucher) : 0;
  const voucherValid = !checked.includes("voucher") || Boolean(voucherInfo?.found && !voucherInfo.error && voucherAmount > 0 && voucherAmount <= voucherInfo.balanceCents);
  const cashDue = checked.includes("cash") ? checkoutAmountToCents(amounts.cash) : 0;
  const tenderedCents = checkoutAmountToCents(tendered);
  const split = changeSplit(tenderedCents, cashDue, checkoutAmountToCents(changeAsVoucher));
  const tenderedValid = !tendered || tenderedCents >= cashDue;
  const canSubmit = Boolean(sale) && agentSelectionValid && voucherValid && tenderedValid && (mode === "full" ? validFull : validPartial);
  // Reçu après encaissement : « ask » (par défaut) propose d’imprimer, « auto » imprime aussitôt, « never » n’imprime pas.
  const printMode = settings?.receiptPrintMode ?? "ask";
  const [done, setDone] = useState<{ saleId: number; channel: "pos" | "invoice"; paidCents: number; creditCents?: number; status: string; balanceCents: number; finish: () => void; voucher?: { code: string; amountCents: number; expiresAt: Date | string | null } | null; cashBackCents?: number } | null>(null);
  const checkout = trpc.transactions.checkout.useMutation({ onSuccess: (result, variables) => { const creditCents = variables.payments.filter(payment => payment.method === "credit").reduce((sum, payment) => sum + payment.amountCents, 0); toast.success(creditCents > 0 ? `Vente validée · ${formatCurrency(creditCents)} à crédit` : result.status === "paid" ? "Règlement intégral validé." : `Règlement partiel validé · solde ${formatCurrency(result.balanceCents)}`); utils.transactions.list.invalidate(); utils.products.invalidate(); utils.dashboard.get.invalidate(); const completedSale = sale; const receiptWindow = receiptWindowRef.current; const popupBlocked = receiptPopupBlockedRef.current; onOpenChange(false); const autoPrint = isPos && printMode === "auto" && completedSale && typeof completedSale.id === "number" && result.status === "paid"; if (autoPrint) { if (popupBlocked) toast.error("Autorisez les fenêtres contextuelles pour imprimer le reçu POS."); else void utils.commerce.sales.detail.fetch({ id: completedSale!.id! }).then(detail => { if (!printPosReceipt(detail, settings, receiptWindow)) toast.error("Autorisez les fenêtres contextuelles pour imprimer le reçu POS."); }).catch(() => { receiptWindow?.close(); toast.error("Le reçu POS n’a pas pu être généré."); }); } else receiptWindow?.close(); receiptWindowRef.current = null; receiptPopupBlockedRef.current = false; if (!completedSale) return; const finish = () => onComplete(completedSale.id, autoPrint ? receiptWindow : undefined); if (printMode === "ask" && typeof completedSale.id === "number") { setDone({ saleId: completedSale.id, channel: isPos ? "pos" : "invoice", paidCents: variables.payments.reduce((sum, payment) => sum + payment.amountCents, 0) - creditCents, creditCents, status: result.status, balanceCents: result.balanceCents, finish, voucher: result.changeVoucher ?? null, cashBackCents: variables.changeVoucher ? variables.changeVoucher.cashTenderedCents - (variables.payments.find(payment => payment.method === "cash")?.amountCents ?? 0) - variables.changeVoucher.amountCents : undefined }); return; } if (result.changeVoucher) toast.info(`Avoir ${result.changeVoucher.code} de ${formatCurrency(result.changeVoucher.amountCents)} remis au client.`, { duration: 12000 }); finish(); }, onError: error => { receiptWindowRef.current?.close(); receiptWindowRef.current = null; receiptPopupBlockedRef.current = false; toast.error(error.message); } });
  const [, navigate] = useLocation();
  const closeDone = () => { const current = done; setDone(null); current?.finish(); };
  const printDone = () => {
    if (!done) return;
    if (done.channel === "invoice") { const current = done; setDone(null); current.finish(); navigate(`/factures?facture=${current.saleId}&print=a4`); return; }
    // Fenêtre ouverte pendant le clic (sinon bloquée par le navigateur), remplie une fois le reçu chargé.
    const popup = window.open("", "kasocaisse-pos-receipt", "width=460,height=760");
    if (!popup) return toast.error("Autorisez les fenêtres contextuelles pour imprimer le reçu.");
    void utils.commerce.sales.detail.fetch({ id: done.saleId }).then(detail => { if (!printPosReceipt(detail, settings, popup)) toast.error("Le reçu n’a pas pu être imprimé."); }).catch(() => { popup.close(); toast.error("Le reçu n’a pas pu être généré."); });
    closeDone();
  };
  const shareDone = () => {
    if (!done) return;
    const popup = window.open("", "_blank");
    void utils.commerce.sales.detail.fetch({ id: done.saleId }).then(detail => {
      const lines = (detail.items ?? []).map((item: any) => `• ${item.productName} × ${formatQuantity(item.quantity)} : ${formatCurrency(item.lineTotalCents)}`).join("\n");
      const text = `${settings?.companyName ?? "Reçu"}\n${done.channel === "pos" ? "Reçu" : "Facture"} ${detail.sale.invoiceNumber}\n${lines}\nTotal : ${formatCurrency(detail.sale.totalCents)}\nPayé : ${formatCurrency(detail.sale.amountPaidCents)}${detail.sale.totalCents > detail.sale.amountPaidCents ? `\nReste à payer : ${formatCurrency(detail.sale.totalCents - detail.sale.amountPaidCents)}` : ""}\nMerci de votre confiance.`;
      const url = whatsappLink(detail.customer?.phone ?? null, text);
      if (popup) popup.location.href = url; else window.location.href = url;
    }).catch(() => { popup?.close(); toast.error("Le reçu n’a pas pu être préparé."); });
    closeDone();
  };
  const submit = () => { if (!sale || !canSubmit) return; const payments = checked.map(method => ({ method, amountCents: checkoutAmountToCents(amounts[method]), ...(method === "voucher" ? { voucherCode: normalizeVoucherCode(voucherCode) ?? voucherCode } : {}) })).filter(payment => payment.amountCents > 0); const assignment = { salesAgentId: salesAgentId === "none" || salesAgentId === "" ? null : Number(salesAgentId), cashierId: cashierId === "none" || cashierId === "" ? null : Number(cashierId), note: null }; if (!isOnline && sale.offlineDraft) { if (sale.offlineDraft.channel === "pos") { const operationId = globalThis.crypto?.randomUUID?.() ?? `offline-${Date.now()}`; const offlineCheckout = { settlementMode: "full" as const, payments, ...assignment }; const receiptWindow = printMode === "auto" ? window.open("", "kasocaisse-offline-pos-receipt", "width=460,height=760") : null; queuePosSale(sale.offlineDraft, offlineCheckout); if (printMode === "auto" && !printOfflinePosReceipt(sale.offlineDraft, offlineCheckout, sale.totalCents, settings, receiptWindow, operationId)) toast.error("Autorisez les fenêtres contextuelles pour imprimer le reçu provisoire."); toast.success(printMode === "auto" ? "Vente enregistrée hors connexion et reçu provisoire imprimé." : "Vente enregistrée hors connexion ; elle sera synchronisée au retour du réseau."); onOpenChange(false); onComplete(null, receiptWindow); return; } queueInvoiceSale(sale.offlineDraft, { settlementMode: mode, payments, ...assignment }); toast.success(mode === "partial" ? "Encaissement partiel enregistré hors connexion." : "Facture enregistrée hors connexion."); onOpenChange(false); onComplete(null); return; } if (sale.id === null) return; if (isPos && printMode === "auto") { receiptWindowRef.current = window.open("", "kasocaisse-pos-receipt", "width=460,height=760"); receiptPopupBlockedRef.current = !receiptWindowRef.current; if (receiptWindowRef.current) { receiptWindowRef.current.document.write("<title>Préparation du reçu…</title><p style='font-family:Arial;padding:24px'>Préparation du reçu…</p>"); receiptWindowRef.current.document.close(); } } checkout.mutate({ saleId: sale.id, ...(deliveryRunId ? { deliveryRunId } : {}), settlementMode: isPos ? "full" : mode, payments, ...assignment, salesAgentSelectionMade: showSalesAgentSelect, ...(handoverOption ? { handedOver } : {}), ...(vouchersOn && split.voucherCents > 0 ? { changeVoucher: { amountCents: split.voucherCents, cashTenderedCents: tenderedCents } } : {}) }); };
  const difference = remaining - paidCents;

  const abandon = () => { if (checkout.isPending) return; if (onAbandon) onAbandon(); else onOpenChange(false); };
  return <><Sheet open={open} onOpenChange={next => { if (!next) abandon(); else onOpenChange(next); }}><SheetContent side="right" className="w-full overflow-y-auto border-border bg-card p-0 text-foreground sm:!inset-y-auto sm:!left-1/2 sm:!right-auto sm:!top-1/2 sm:!h-auto sm:!max-h-[88dvh] sm:!w-[min(94vw,620px)] sm:!max-w-none sm:!-translate-x-1/2 sm:!-translate-y-1/2 sm:!rounded-xl"><SheetHeader className="border-b border-border px-5 py-4 text-left"><SheetTitle className="text-lg text-foreground">Encaissement</SheetTitle><p className="text-xs text-muted-foreground">{sale?.invoiceNumber || "Vente comptoir"}</p></SheetHeader><div className="space-y-4 p-5"><section className="rounded-xl border border-primary/30 bg-primary/10 p-4"><p className="text-xs font-semibold text-primary">Total à encaisser</p><p className="mt-1 text-2xl font-semibold text-foreground">{formatCurrency(remaining)}</p>{previouslyPaid > 0 && <p className="mt-1 text-xs text-muted-foreground">Déjà encaissé : {formatCurrency(previouslyPaid)}</p>}</section>{!isPos && <div className="flex rounded-xl bg-muted/50 p-1"><Button type="button" onClick={() => changeMode("full")} disabled={checkout.isPending} variant="ghost" className={`flex-1 ${mode === "full" ? "bg-primary text-primary-foreground hover:bg-primary/90" : "text-muted-foreground"}`}>Intégral</Button><Button type="button" onClick={() => changeMode("partial")} disabled={checkout.isPending} variant="ghost" className={`flex-1 ${mode === "partial" ? "bg-primary text-primary-foreground hover:bg-primary/90" : "text-muted-foreground"}`}>Partiel</Button></div>}<section><Label className="text-sm font-semibold text-foreground">Moyens de paiement</Label>{!enabledMethods.length ? <p className="mt-3 rounded-xl border border-warning/25 bg-warning-soft p-3 text-sm text-warning">Aucun moyen de paiement n’est activé dans les réglages POS.</p> : <div className="mt-2 space-y-2">{enabledMethods.map(({ id, label, icon: Icon }) => <div key={id} className={`rounded-xl border p-2.5 transition ${checked.includes(id) ? "border-primary/40 bg-primary/[0.08]" : "border-border bg-muted/50"}`}><div className="flex items-center gap-3"><Checkbox id={`payment-${id}`} checked={checked.includes(id)} disabled={checkout.isPending} onCheckedChange={() => toggle(id)} /><Label htmlFor={`payment-${id}`} className="flex flex-1 cursor-pointer items-center gap-2 text-sm text-foreground"><Icon className="h-4 w-4 text-primary" />{label}</Label>{checked.includes(id) && <div className="relative w-32"><Input aria-label={`Montant ${label}`} value={amounts[id]} disabled={checkout.isPending} onChange={event => updateAmount(id, event.target.value)} onFocus={event => event.target.select()} inputMode="decimal" className="h-9 border-primary/40 bg-background pr-11 text-right text-sm font-semibold text-foreground shadow-sm focus-visible:ring-2 focus-visible:ring-primary/40" /><span className="pointer-events-none absolute right-2 top-2.5 text-xs text-faint">{currencyLabel()}</span></div>}</div>{id === "voucher" && checked.includes("voucher") && <VoucherPanel code={voucherCode} onCode={setVoucherCode} info={voucherInfo} loading={voucherLookup.isFetching} onUseBalance={balance => updateAmount("voucher", String(Math.min(balance, remaining) / 100))} />}{id === "cash" && checked.includes("cash") && vouchersOn && <CashChangePanel tendered={tendered} onTendered={setTendered} split={split} cashDue={cashDue} valid={tenderedValid} changeAsVoucher={changeAsVoucher} onChangeAsVoucher={setChangeAsVoucher} />}</div>)}</div>}<div className="mt-3 space-y-1 text-sm"><div className="flex justify-between"><span className="text-muted-foreground">Montant saisi</span><span className={difference === 0 ? "font-semibold text-success" : "font-semibold text-warning"}>{formatCurrency(paidCents)}</span></div><div className="flex justify-between"><span className="text-muted-foreground">{mode === "full" ? "Écart à répartir" : "Solde restant"}</span><span className={difference === 0 ? "font-semibold text-success" : "font-semibold text-foreground"}>{formatCurrency(Math.abs(difference))}</span></div>{mode === "full" && checked.length > 0 && difference !== 0 && <p className="pt-1 text-xs text-warning">La répartition doit être égale au total pour valider.</p>}</div></section>{handoverOption && <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/40 p-3 text-sm"><Checkbox checked={handedOver} onCheckedChange={value => setHandedOver(value === true)} disabled={checkout.isPending} /><span><span className="font-medium text-foreground">Articles remis au client par la caisse</span><span className="block text-xs text-muted-foreground">Sinon, le vendeur est prévenu du paiement et remet les articles.</span></span></label>}<section className="grid gap-3 sm:grid-cols-2">{showSalesAgentSelect && <AgentSelect label="Agent commercial" required={agentRule.required} value={salesAgentId} onChange={setSalesAgentId} agents={salesAgents} />}{showCashierSelect && <AgentSelect label="Caissier" required allowNone={false} placeholder="Qui encaisse ?" value={cashierId} onChange={setCashierId} agents={cashiers} />}</section><div className="flex gap-3 border-t border-border pt-4"><Button variant="outline" disabled={checkout.isPending} onClick={abandon} className="flex-1 border-border text-foreground"><X className="mr-2 h-4 w-4" />Annuler</Button><Button onClick={submit} disabled={checkout.isPending || !canSubmit} className="flex-1 bg-primary text-primary-foreground hover:bg-primary/90">{checkout.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}{checkout.isPending ? "Encaissement…" : "Valider l’encaissement"}</Button></div></div></SheetContent></Sheet><Dialog open={Boolean(done)} onOpenChange={value => { if (!value) closeDone(); }}><DialogContent className="border-border bg-popover text-center text-foreground sm:max-w-sm"><DialogHeader><DialogTitle className="text-center">Encaissement validé</DialogTitle></DialogHeader><p className="text-3xl font-bold text-success">{formatCurrency(done?.paidCents ?? 0)}</p><p className="text-sm text-muted-foreground">{done?.creditCents ? `Encaissé maintenant. ${formatCurrency(done.creditCents)} à crédit sur le compte du client.` : done?.status === "paid" ? "Réglé intégralement." : `Reste à payer : ${formatCurrency(done?.balanceCents ?? 0)}`}</p>{done?.voucher && <div className="rounded-xl border border-primary/30 bg-primary/10 p-3 text-left text-sm"><p className="font-semibold text-primary">Avoir remis au client</p><p className="mt-1 font-mono text-lg font-bold tracking-wider text-foreground">{done.voucher.code}</p><p className="text-foreground">{formatCurrency(done.voucher.amountCents)}{done.voucher.expiresAt ? ` · valable jusqu’au ${formatDate(done.voucher.expiresAt)}` : ""}</p>{done.cashBackCents != null && <p className="mt-1 text-xs text-muted-foreground">Monnaie en espèces à rendre : {formatCurrency(Math.max(0, done.cashBackCents))}</p>}<p className="mt-1 text-xs text-muted-foreground">Le code est imprimé sur le reçu.</p></div>}<DialogFooter className="flex-col gap-2 sm:flex-col"><Button variant="outline" onClick={printDone} className="h-11 w-full">{done?.channel === "invoice" ? "Imprimer la facture" : "Imprimer le reçu"}</Button><Button variant="outline" onClick={shareDone} className="h-11 w-full">Envoyer par WhatsApp</Button><Button autoFocus={!isTouchDevice()} onClick={closeDone} className="h-11 w-full">Terminer</Button></DialogFooter></DialogContent></Dialog></>;
}

function AgentSelect({ label, value, onChange, agents, required = false, allowNone = true, placeholder = "Choisir un agent ou Aucun" }: { label: string; value: string; onChange: (value: string) => void; agents: Agent[]; required?: boolean; allowNone?: boolean; placeholder?: string }) { return <div className="space-y-1.5"><Label>{label} {required && <span className="text-destructive">*</span>}</Label><SearchableSelect ariaLabel={label} value={value} onValueChange={onChange} placeholder={placeholder} searchPlaceholder="Nom" options={[...(allowNone ? [{ value: "none", label: "Aucun" }] : []), ...agents.map(agent => ({ value: String(agent.id), label: agent.name }))]} /></div>; }

type VoucherLookup = { found: false; error: string } | { found: true; code: string; balanceCents: number; initialCents: number; expiresAt: Date | string | null; customerId: number | null; customerName: string | null; error: string | null } | undefined;

/** Paiement par avoir : code saisi ou scanné, solde vérifié avant validation. */
function VoucherPanel({ code, onCode, info, loading, onUseBalance }: { code: string; onCode: (value: string) => void; info: VoucherLookup; loading: boolean; onUseBalance: (balanceCents: number) => void }) {
  const valid = Boolean(normalizeVoucherCode(code));
  useEffect(() => { if (info?.found && !info.error) onUseBalance(info.balanceCents); }, [info?.found && info.code, info?.found && info.balanceCents]);
  return <div className="mt-2 space-y-1.5 pl-7">
    <Input aria-label="Code de l’avoir" value={code} onChange={event => onCode(event.target.value.toUpperCase())} placeholder="Code AV-XXXXXXXX (scannez ou saisissez)" className="h-9 font-mono uppercase" autoFocus />
    {!code ? null : !valid ? <p className="text-xs text-muted-foreground">Le code compte 8 caractères après « AV- ».</p> : loading ? <p className="text-xs text-muted-foreground">Vérification…</p> : info && !info.found ? <p className="text-xs text-destructive">{info.error}</p> : info?.found ? <p className={`text-xs ${info.error ? "text-destructive" : "text-success"}`}>{info.error ?? `Solde disponible : ${formatCurrency(info.balanceCents)}${info.customerName ? ` · au nom de ${info.customerName}` : ""}${info.expiresAt ? ` · jusqu’au ${formatDate(info.expiresAt)}` : ""}`}</p> : null}
  </div>;
}

/** Espèces reçues, monnaie à rendre, et part de la monnaie remise en avoir quand la caisse n'a pas la monnaie. */
function CashChangePanel({ tendered, onTendered, split, cashDue, valid, changeAsVoucher, onChangeAsVoucher }: { tendered: string; onTendered: (value: string) => void; split: { changeCents: number; voucherCents: number; cashBackCents: number }; cashDue: number; valid: boolean; changeAsVoucher: string; onChangeAsVoucher: (value: string) => void }) {
  return <div className="mt-2 space-y-2 pl-7 text-sm">
    <div className="flex items-center gap-2"><Label htmlFor="cash-tendered" className="w-32 shrink-0 text-xs text-muted-foreground">Espèces reçues</Label><Input id="cash-tendered" value={tendered} onChange={event => onTendered(event.target.value.replace(/[^\d,.]/g, ""))} inputMode="decimal" placeholder={String(cashDue / 100)} className="h-9 w-32 text-right" /></div>
    {tendered && !valid && <p className="text-xs text-warning">Le montant reçu est inférieur aux espèces dues.</p>}
    {split.changeCents > 0 && <div className="rounded-lg border border-border bg-background p-2.5">
      <p className="flex justify-between"><span className="text-muted-foreground">Monnaie à rendre</span><b>{formatCurrency(split.changeCents)}</b></p>
      <div className="mt-2 flex items-center gap-2"><Label htmlFor="change-voucher" className="w-32 shrink-0 text-xs text-muted-foreground">Rendre en avoir</Label><Input id="change-voucher" value={changeAsVoucher} onChange={event => onChangeAsVoucher(event.target.value.replace(/[^\d,.]/g, ""))} inputMode="decimal" placeholder="0" className="h-9 w-28 text-right" /><Button type="button" size="sm" variant="ghost" className="text-primary" onClick={() => onChangeAsVoucher(String(split.changeCents / 100))}>Tout</Button></div>
      {split.voucherCents > 0 && <p className="mt-1.5 text-xs text-primary">Rendre {formatCurrency(split.cashBackCents)} en espèces et un avoir de {formatCurrency(split.voucherCents)}.</p>}
    </div>}
  </div>;
}

