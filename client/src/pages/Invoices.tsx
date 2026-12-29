import { soldLotsLabel } from "@shared/productTypes";
import { soldSerialsLabel } from "@shared/serials";
import { displayLine } from "@shared/packaging";
import { storedFileUrl } from "@/lib/storedFileUrl";
import { EmptyState, ListSkeleton, Panel, table } from "@/components/page";
import { withPdfSafeText } from "@/lib/pdfText";
import { companyContactLine, companyLegalLine, missingLegalMentions } from "@shared/companyLegal";
import { matchesSearch } from "@/lib/search";
import { can } from "@shared/permissions";
import { useAuth } from "@/_core/hooks/useAuth";
import { vatRatesLabel } from "@shared/pricing";
import { CheckoutSheet } from "@/components/CheckoutSheet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatCurrency, formatDate } from "@/lib/format";
import { documentParticipantNames, documentParticipantOptionLabel, matchesDocumentParticipant } from "@/lib/documentParticipants";
import { invoiceEmailMessage, invoiceEmailSubject } from "@/lib/invoiceShare";
import { downloadCommercialDocumentsCsv } from "@/lib/documentCsv";
import { trpc } from "@/lib/trpc";
import { DocumentSendMenu } from "@/components/DocumentSendMenu";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import {
  Download,
  Eye,
  Mail,
  Plus,
  Printer,
  ReceiptText,
  Search,
  Trash2,
  Undo2,
  WalletCards,
} from "lucide-react";
import { jsPDF } from "jspdf";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import { legalTerms } from "@/lib/country";

type Invoice = {
  id: number;
  invoiceNumber: string;
  totalCents: number;
  amountPaidCents: number;
  status: "draft" | "partial" | "paid" | "void";
  createdAt: Date | string;
  customerName?: string | null;
  salesAgentId?: number | null;
  cashierId?: number | null;
  sellerUserId?: number | null;
};

export default function Invoices() {
  const { user } = useAuth();
  const { activeWarehouseId } = useActiveWarehouse();
  const [, setLocation] = useLocation();
  const initial =
    Number(new URLSearchParams(window.location.search).get("facture")) || null;
  const [selectedId, setSelectedId] = useState<number | null>(initial);
  const [previewOpen, setPreviewOpen] = useState(Boolean(initial));
  const [checkoutSale, setCheckoutSale] = useState<Invoice | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Invoice | null>(null);
  const [refundTarget, setRefundTarget] = useState<Invoice | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | Invoice["status"] | "unpaid">("all");
  const [agentFilter, setAgentFilter] = useState("all");
  const [periodFilter, setPeriodFilter] = useState<"all" | "today" | "week" | "month">("all");
  const utils = trpc.useUtils();
  const { data: transactions = [], isLoading } =
    trpc.transactions.list.useQuery(activeWarehouseId ? { warehouseId: activeWarehouseId } : undefined);
  const { data: detail } = trpc.commerce.sales.detail.useQuery(
    { id: selectedId ?? 0 },
    { enabled: Boolean(selectedId) }
  );
  const { data: identity } = trpc.commerce.settings.get.useQuery();
  const { data: agents = [] } = trpc.commerce.agents.list.useQuery();
  const { data: documentParticipants = [] } = trpc.commerce.documentParticipants.useQuery();
  const removeDraft = trpc.transactions.removeDraft.useMutation({
    onSuccess: () => {
      utils.transactions.list.invalidate();
      setDeleteTarget(null);
      setPreviewOpen(false);
      setSelectedId(null);
      window.history.replaceState({}, "", "/factures");
      toast.success("Facture annulée.");
    },
    onError: error => toast.error(error.message),
  });
  const refund = trpc.transactions.refund.useMutation({
    onSuccess: result => {
      if (result.voucher) toast.info(`Bon d’avoir ${result.voucher.code} de ${formatCurrency(result.voucher.amountCents)} à remettre au client (page Avoirs pour l’imprimer).`, { duration: 20000 });
      utils.transactions.list.invalidate();
      utils.movements.list.invalidate();
      utils.products.invalidate();
      utils.dashboard.get.invalidate();
      setRefundTarget(null);
      setPreviewOpen(false);
      toast.success("Remboursement enregistré. Le stock a été réintégré.");
    },
    onError: error => toast.error(error.message),
  });
  const invoices = transactions.filter(
    item => item.channel === "invoice"
  ) as Invoice[];
  const filteredInvoices = useMemo(() => invoices.filter(invoice => {
    const matchesQuery = matchesSearch(search, invoice.invoiceNumber, invoice.customerName);
    const matchesStatus = statusFilter === "all" || (statusFilter === "unpaid" ? invoice.status === "draft" || invoice.status === "partial" : invoice.status === statusFilter);
    const matchesAgent = matchesDocumentParticipant(invoice, agentFilter);
    const created = new Date(invoice.createdAt).getTime(); const now = Date.now();
    const matchesPeriod = periodFilter === "all" || (periodFilter === "today" ? created >= new Date().setHours(0, 0, 0, 0) : periodFilter === "week" ? created >= now - 7 * 86_400_000 : created >= now - 31 * 86_400_000);
    return matchesQuery && matchesStatus && matchesAgent && matchesPeriod;
  }), [agentFilter, invoices, periodFilter, search, statusFilter]);
  const canRefund =
    can(user?.role, "sales.refund", user?.permissions) && (user?.role !== "seller" || Boolean(identity?.sellerCanRefund));
  const exportFilteredInvoices = () => { downloadCommercialDocumentsCsv("factures-filtrees.csv", filteredInvoices.map(invoice => ({ reference: invoice.invoiceNumber, date: invoice.createdAt, client: invoice.customerName || "Client comptoir", statut: invoiceStatusMeta[invoice.status][0], agent: documentParticipantNames(invoice, documentParticipants), totalCents: invoice.totalCents, encaisseCents: invoice.amountPaidCents }))); toast.success(`${filteredInvoices.length} facture(s) exportée(s) au format CSV.`); };

  useEffect(() => {
    if (initial) setPreviewOpen(true);
  }, [initial]);

  const select = (id: number, preview = false) => {
    setSelectedId(id);
    setPreviewOpen(preview);
    window.history.replaceState({}, "", `/factures?facture=${id}`);
  };
  const askRefund = (invoice: Invoice) => {
    if (!canRefund)
      return toast.error(
        "Le remboursement n’est pas autorisé pour les vendeurs."
      );
    setRefundTarget(invoice);
  };
  const print = (format: "a4" | "ticket") => {
    const node = document.getElementById("invoice-print");
    if (!node) return;
    const popup = window.open("", "stockpilot-invoice", "width=900,height=700");
    if (!popup) return;
    const copy = node.cloneNode(true) as HTMLElement;
    if (format === "ticket")
      copy.querySelectorAll(".a4-only").forEach(element => element.remove());
    popup.document.write(
      `<!doctype html><html><head><title>Facture</title><style>@page{size:${format === "ticket" ? "80mm auto" : "A4"};margin:${format === "ticket" ? "3mm" : "12mm"}}body{margin:0 auto;max-width:${format === "ticket" ? "74mm" : "100%"};-webkit-print-color-adjust:exact;print-color-adjust:exact}</style></head><body>${copy.innerHTML}</body></html>`
    );
    let printTriggered = false;
    const triggerPrint = () => {
      if (printTriggered) return;
      printTriggered = true;
      popup.focus();
      popup.print();
    };
    popup.addEventListener("afterprint", () => popup.close(), { once: true });
    popup.addEventListener("load", triggerPrint, { once: true });
    popup.document.close();
    window.setTimeout(triggerPrint, 350);
  };
  const downloadPdf = () => {
    if (!detail) return;
    const file = createInvoicePdf(detail, identity);
    downloadFile(file);
    toast.success("PDF de la facture généré.");
  };
  const emailPdf = async () => {
    if (!detail) return;
    const email = detail.customer?.email;
    if (!email)
      return toast.error("L’adresse e-mail de ce client n’est pas renseignée.");
    const file = createInvoicePdf(detail, identity);
    const subject = invoiceEmailSubject(detail.sale.invoiceNumber);
    const message = invoiceEmailMessage({
      customerName: detail.customer?.name,
      invoiceNumber: detail.sale.invoiceNumber,
      total: formatCurrency(detail.sale.totalCents),
    });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ title: subject, text: message, files: [file] });
        toast.success("La facture est prête à être envoyée par e-mail.");
      } catch {
        return;
      }
    } else {
      downloadFile(file);
      window.location.href = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`${message}\n\nLe PDF de la facture a été téléchargé : joignez-le à ce message.`)}`;
      toast.info(
        "Le PDF est téléchargé. Joignez-le au message e-mail qui s’ouvre."
      );
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-6">
      {identity && user?.role === "admin" && missingLegalMentions(identity as any).length > 0 && <div className="flex flex-col gap-2 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"><p className="text-foreground"><span className="font-semibold">Mentions obligatoires manquantes :</span> {missingLegalMentions(identity as any).join(" et ")}. Vos factures doivent indiquer le {legalTerms().registerName} et l’identifiant fiscal ({legalTerms().taxIdLabel}) de l’entreprise.</p><Button size="sm" variant="outline" onClick={() => setLocation("/parametres/identite")} className="shrink-0">Compléter l’identité</Button></div>}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-bold tracking-tight text-foreground">
            Factures
          </h1>
        </div>
        <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={exportFilteredInvoices}><Download className="mr-2 h-4 w-4" />Exporter CSV</Button><Button onClick={() => setLocation("/factures/nouvelle")} className="bg-primary text-primary-foreground hover:bg-primary/90"><Plus className="mr-2 h-4 w-4" />Créer une facture</Button></div>
      </header>

      <section className="rounded-xl border border-border bg-card p-4"><div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_repeat(3,minmax(150px,.45fr))]"><label className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-faint" /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Facture, client…" className="h-10 w-full rounded-xl border border-border bg-muted pl-9 pr-3 text-sm text-foreground outline-none focus:border-primary/70" /></label><select value={statusFilter} onChange={event => setStatusFilter(event.target.value as typeof statusFilter)} className="h-10 rounded-xl border border-border bg-muted px-3 text-sm text-foreground"><option value="all">Tous les statuts</option><option value="unpaid">Non encaissées</option><option value="paid">Réglées</option><option value="partial">Partielles</option><option value="void">Retournées</option></select><select value={agentFilter} onChange={event => setAgentFilter(event.target.value)} className="h-10 rounded-xl border border-border bg-muted px-3 text-sm text-foreground"><option value="all">Tous les intervenants</option>{documentParticipants.map(participant => <option key={participant.key} value={participant.key}>{documentParticipantOptionLabel(participant)}</option>)}</select><select value={periodFilter} onChange={event => setPeriodFilter(event.target.value as typeof periodFilter)} className="h-10 rounded-xl border border-border bg-muted px-3 text-sm text-foreground"><option value="all">Toutes les dates</option><option value="today">Aujourd’hui</option><option value="week">7 derniers jours</option><option value="month">30 derniers jours</option></select></div><p className="mt-3 text-xs text-faint">{filteredInvoices.length} facture{filteredInvoices.length > 1 ? "s" : ""} affichée{filteredInvoices.length > 1 ? "s" : ""}</p></section>

      <Panel>
        {isLoading ? (
          <ListSkeleton rows={6} />
        ) : filteredInvoices.length ? (
          <>
            <div className="divide-y divide-border sm:hidden">
              {filteredInvoices.map(invoice => {
                const remaining = Math.max(0, invoice.totalCents - invoice.amountPaidCents);
                return (
                  <button key={invoice.id} type="button" onClick={() => setLocation(`/factures/${invoice.id}`)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-accent/60">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-primary">{invoice.invoiceNumber}</span>
                      <span className="mt-0.5 block truncate text-xs text-faint">{invoice.customerName || "Client comptoir"} · {formatDate(invoice.createdAt)}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-sm font-semibold text-foreground">{formatCurrency(invoice.totalCents)}</span>
                      {remaining > 0 ? <span className="text-xs text-warning">Solde {formatCurrency(remaining)}</span> : <StatusBadge status={invoice.status} />}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className={`hidden sm:block ${table.wrapper}`}>
              <table className={`${table.table} min-w-[760px]`}>
                <thead className={table.head}>
                  <tr>
                    <th scope="col" className={table.th}>Numéro</th>
                    <th scope="col" className={table.th}>Client</th>
                    <th scope="col" className={table.th}>Date</th>
                    <th scope="col" className={table.th}>Statut</th>
                    <th scope="col" className={`${table.th} text-right`}>Montant TTC</th>
                    <th scope="col" className={`${table.th} text-right`}>Reste dû</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredInvoices.map(invoice => {
                    const remaining = Math.max(0, invoice.totalCents - invoice.amountPaidCents);
                    return (
                      <tr key={invoice.id} onClick={() => setLocation(`/factures/${invoice.id}`)} className={`${table.row} cursor-pointer`}>
                        <td className={`${table.td} font-semibold text-primary`}>{invoice.invoiceNumber}</td>
                        <td className={`${table.td} text-foreground`}>{invoice.customerName || "Client comptoir"}</td>
                        <td className={`${table.td} text-muted-foreground`}>{formatDate(invoice.createdAt, true)}</td>
                        <td className={table.td}><StatusBadge status={invoice.status} /></td>
                        <td className={`${table.td} text-right font-semibold text-foreground`}>{formatCurrency(invoice.totalCents)}</td>
                        <td className={`${table.td} text-right ${remaining > 0 ? "font-semibold text-warning" : "text-faint"}`}>{remaining > 0 ? formatCurrency(remaining) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <EmptyState icon={ReceiptText} title="Aucune facture ne correspond aux filtres" detail="Modifiez la recherche ou les filtres." />
        )}
      </Panel>

      <Card className="hidden gap-0 py-0">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th className="px-5 py-3">Facture</th>
                  <th className="px-4 py-3">Client</th>
                  <th className="px-4 py-3">Règlement</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {isLoading ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-5 py-12 text-center text-muted-foreground"
                    >
                      Chargement…
                    </td>
                  </tr>
                ) : invoices.length ? (
                  invoices.map(invoice => (
                    <tr key={invoice.id} className="hover:bg-muted/30">
                      <td className="px-5 py-4">
                        <p className="font-semibold">{invoice.invoiceNumber}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatDate(invoice.createdAt, true)}
                        </p>
                      </td>
                      <td className="px-4 py-4">
                        {invoice.customerName || "—"}
                      </td>
                      <td className="px-4 py-4">
                        <StatusBadge status={invoice.status} />
                      </td>
                      <td className="px-4 py-4 text-right font-semibold">
                        {formatCurrency(invoice.totalCents)}
                      </td>
                      <td className="px-4 py-4 text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => select(invoice.id, true)}
                          >
                            <Eye className="h-4 w-4 text-primary" />
                          </Button>
                          {(invoice.status === "draft" ||
                            invoice.status === "partial") && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setCheckoutSale(invoice);
                                setPreviewOpen(false);
                              }}
                            >
                              <WalletCards className="mr-2 h-4 w-4" />
                              Encaisser
                            </Button>
                          )}
                          {invoice.status === "draft" && (
                            <Button
                              size="icon"
                              variant="ghost"
                              onClick={() => setDeleteTarget(invoice)}
                              className="text-destructive"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                          {(invoice.status === "paid" ||
                            invoice.status === "partial") && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => askRefund(invoice)}
                              className="border-warning/25 text-warning"
                            >
                              <Undo2 className="mr-2 h-4 w-4" />
                              Rembourser
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-5 py-16 text-center text-muted-foreground"
                    >
                      Aucune facture créée.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-h-[92dvh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Aperçu de facture</DialogTitle>
          </DialogHeader>
          {detail ? (
            <>
              <div id="invoice-print" className="invoice-paper">
                <InvoiceDocument detail={detail} identity={identity} />
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <Button variant="outline" onClick={downloadPdf}>
                  <Download className="mr-2 h-4 w-4" />
                  Générer PDF
                </Button>
                <Button variant="outline" onClick={() => print("a4")}>
                  <Printer className="mr-2 h-4 w-4" />
                  Imprimer
                </Button>
                <DocumentSendMenu documentLabel="Facture" documentNumber={detail.sale.invoiceNumber} total={formatCurrency(detail.sale.totalCents)} customerName={detail.customer?.name} customerPhone={detail.customer?.phone} customerEmail={detail.customer?.email} documentId={detail.sale.id} documentKind="sale" getPdfFile={() => createInvoicePdf(detail, identity)} />
                <Button
                  variant="outline"
                  className="sm:col-span-3"
                  onClick={() => print("ticket")}
                >
                  <ReceiptText className="mr-2 h-4 w-4" />
                  Imprimer au format ticket
                </Button>
                {(detail.sale.status === "draft" ||
                  detail.sale.status === "partial") && (
                  <Button
                    className="sm:col-span-3 bg-primary text-primary-foreground hover:bg-primary/90"
                    onClick={() => {
                      setCheckoutSale(detail.sale);
                      setPreviewOpen(false);
                    }}
                  >
                    <WalletCards className="mr-2 h-4 w-4" />
                    Encaisser le solde
                  </Button>
                )}
                {detail.sale.status === "draft" && (
                  <Button
                    variant="outline"
                    className="sm:col-span-3 border-destructive/25 text-destructive"
                    onClick={() => setDeleteTarget(detail.sale)}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    Annuler la facture
                  </Button>
                )}
                {(detail.sale.status === "paid" ||
                  detail.sale.status === "partial") && (
                  <Button
                    variant="outline"
                    className="sm:col-span-3 border-warning/25 text-warning"
                    onClick={() => askRefund(detail.sale)}
                  >
                    <Undo2 className="mr-2 h-4 w-4" />
                    Rembourser la facture
                  </Button>
                )}
              </div>
            </>
          ) : (
            <p className="py-12 text-center text-muted-foreground">
              Chargement…
            </p>
          )}
        </DialogContent>
      </Dialog>

      <CheckoutSheet
        open={Boolean(checkoutSale)}
        onOpenChange={(open: boolean) => !open && setCheckoutSale(null)}
        sale={checkoutSale}
        agents={agents}
        settings={identity}
        onComplete={() => {
          setCheckoutSale(null);
          utils.transactions.list.invalidate();
        }}
      />

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={open => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Annuler cette facture ?</AlertDialogTitle>
            <AlertDialogDescription>
              La facture est conservée avec le statut « annulée », car elle a pu
              être remise au client. Aucun stock n’est modifié. Cette action est
              irréversible.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Retour</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                deleteTarget && removeDraft.mutate({ saleId: deleteTarget.id })
              }
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Annuler la facture
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(refundTarget)}
        onOpenChange={open => !open && setRefundTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rembourser cette facture ?</AlertDialogTitle>
            <AlertDialogDescription>
              Le règlement sera annulé, les articles seront réintégrés au stock
              et les commissions associées seront retirées. Cette action reste
              visible dans le journal d’activité.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                refundTarget && refund.mutate({ saleId: refundTarget.id })
              }
              className="bg-warning text-warning-foreground hover:bg-warning/90"
            >
              Confirmer le remboursement
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export const invoiceStatusMeta = {
  paid: ["Payée", "bg-success-soft text-success"],
  partial: ["Partielle", "bg-warning-soft text-warning"],
  draft: ["À encaisser", "bg-warning-soft text-warning"],
  void: ["Remboursée / annulée", "bg-destructive-soft text-destructive"],
} as const;

export function StatusBadge({ status }: { status: Invoice["status"] }) {
  return (
    <span className={`inline-flex h-6 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-semibold ${invoiceStatusMeta[status][1]}`}>
      {invoiceStatusMeta[status][0]}
    </span>
  );
}

/**
 * Mise en page du document (écran, impression A4 et ticket 80 mm). Les styles accompagnent le document,
 * pour que l’aperçu à l’écran et la fenêtre d’impression soient identiques. Sous 460 px de large
 * (téléphone, ticket), l’en-tête et les blocs s’empilent et le prix unitaire passe sous la désignation.
 */
export const INVOICE_DOCUMENT_CSS = `
.invoice-template{--inv-accent:#007b8b;--inv-ink:#172033;--inv-muted:#64748b;--inv-line:#e2e8f0;container-type:inline-size;color:var(--inv-ink);background:#fff;font-family:Inter,Arial,sans-serif;font-size:13px;line-height:1.45;color-scheme:light}
.invoice-template.modern{--inv-accent:#2563eb}.invoice-template.minimal{--inv-accent:#1e293b}
.invoice-template *{box-sizing:border-box}
.invoice-template p{margin:0}
.invoice-template .inv-head{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;padding-bottom:16px;border-bottom:2px solid var(--inv-accent)}
.invoice-template.minimal .inv-head{border-bottom-width:1px;border-bottom-color:var(--inv-line)}
.invoice-template.modern{border-top:5px solid var(--inv-accent)}
.invoice-template .inv-company{display:flex;gap:12px;align-items:flex-start;min-width:0}
.invoice-template .invoice-logo{width:56px;height:56px;object-fit:contain;flex:none;border-radius:8px}
.invoice-template .inv-company-name{font-size:17px;font-weight:700;line-height:1.25}
.invoice-template .inv-small{font-size:11px;color:var(--inv-muted);overflow-wrap:anywhere}
.invoice-template .inv-doc{text-align:right;flex:none}
.invoice-template .inv-doc-type{font-size:20px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--inv-accent);line-height:1.1}
.invoice-template .inv-doc-number{font-weight:600;margin-top:4px;overflow-wrap:anywhere}
.invoice-template .inv-doc .inv-status{margin-top:8px;display:flex;justify-content:flex-end}
.invoice-template .inv-label{font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--inv-muted);margin-bottom:4px}
.invoice-template .inv-parties{display:grid;grid-template-columns:1fr auto;gap:16px;margin-top:18px}
.invoice-template .inv-box{border:1px solid var(--inv-line);border-radius:10px;padding:10px 12px;min-width:0}
.invoice-template .inv-paid{text-align:right}
.invoice-template .inv-strong{font-weight:700}
.invoice-template table{width:100%;border-collapse:collapse;margin-top:18px}
.invoice-template th{font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--inv-muted);text-align:left;padding:8px 6px;border-bottom:1px solid var(--inv-line);background:#f8fafc}
.invoice-template td{padding:9px 6px;border-bottom:1px solid var(--inv-line);vertical-align:top}
.invoice-template .num{text-align:right;white-space:nowrap}
.invoice-template .inv-item-name{font-weight:600;overflow-wrap:anywhere}
.invoice-template .inv-item-detail{margin-top:1px;font-size:11px;color:#64748b;overflow-wrap:anywhere}
.invoice-template .inv-item-sub{display:none;font-size:11px;color:var(--inv-muted)}
.invoice-template .inv-totals{margin:14px 0 0 auto;width:min(100%,280px)}
.invoice-template .inv-total-row{display:flex;justify-content:space-between;gap:12px;padding:3px 0;color:var(--inv-muted)}
.invoice-template .inv-total-row span:last-child{white-space:nowrap;color:var(--inv-ink)}
.invoice-template .inv-grand{margin-top:6px;padding:9px 12px;border-radius:8px;background:var(--inv-accent);color:#fff;font-weight:700;font-size:15px}
.invoice-template .inv-grand span:last-child{color:#fff}
.invoice-template .signature{margin-top:28px;text-align:right}
.invoice-template .signature.center{text-align:center}.invoice-template .signature.left{text-align:left}
.invoice-template .signature img{max-width:180px;max-height:80px;object-fit:contain;margin-top:6px}
.invoice-template .inv-footer{margin-top:22px;padding-top:10px;border-top:1px solid var(--inv-line);text-align:center;font-size:10.5px;color:var(--inv-muted)}
@container (max-width:460px){
.invoice-template .inv-head{flex-direction:column;gap:12px}
.invoice-template .inv-doc{text-align:left}
.invoice-template .inv-doc .inv-status{justify-content:flex-start}
.invoice-template .inv-parties{grid-template-columns:1fr}
.invoice-template .inv-paid{text-align:left}
.invoice-template .col-unit,.invoice-template .col-qty{display:none}
.invoice-template .inv-item-sub{display:block}
.invoice-template .inv-totals{width:100%}
}
@media screen{.invoice-paper .invoice-template{padding:clamp(16px,4vw,36px);border-radius:12px;box-shadow:0 1px 2px rgba(15,23,42,.06),0 8px 24px rgba(15,23,42,.08)}}
`;

export function InvoiceDocument({
  detail,
  identity,
  documentLabel,
}: {
  detail: any;
  identity: any;
  documentLabel?: string;
}) {
  const customer = detail.customer;
  const lineDiscounts = detail.items.reduce(
    (sum: number, item: any) => sum + (item.discountCents || 0),
    0
  );
  const vatCents = detail.sale.vatCents || 0;
  const deliveryFeeCents = detail.sale.deliveryFeeCents || 0;
  const template = identity?.invoiceTemplate || "classic";
  const showLogo = identity?.invoiceShowLogo !== false;
  const showSignature = identity?.invoiceShowSignature !== false;
  const showPaymentDetails = identity?.invoiceShowPaymentDetails !== false;
  const showDelivery = identity?.invoiceShowDelivery !== false;
  const logoUrl = showLogo ? storedFileUrl(identity?.companyLogoUrl) : null;
  const docType = documentLabel || (detail.sale.channel === "quote" ? "Devis" : "Facture");
  return (
    <article className={`invoice-template ${template}`}>
      <style>{INVOICE_DOCUMENT_CSS}</style>
      <header className="inv-head">
        <div className="inv-company">
          {logoUrl && <img className="invoice-logo a4-only" src={logoUrl} alt="Logo de l’entreprise" />}
          <div style={{ minWidth: 0 }}>
            <p className="inv-company-name">{identity?.companyName || "StockPilot"}</p>
            {companyContactLine(identity) && <p className="inv-small">{companyContactLine(identity)}</p>}
            {companyLegalLine(identity) && <p className="inv-small">{companyLegalLine(identity)}</p>}
          </div>
        </div>
        <div className="inv-doc">
          <p className="inv-doc-type">{docType}</p>
          <p className="inv-doc-number">N° {detail.sale.invoiceNumber}</p>
          <p className="inv-small">{formatDate(detail.sale.createdAt, true)}</p>
          <div className="inv-status"><StatusBadge status={detail.sale.status} /></div>
        </div>
      </header>
      <section className="inv-parties">
        <div className="inv-box">
          <p className="inv-label">Facturé à</p>
          <p className="inv-strong">{customer?.name || "Client comptoir"}</p>
          {customer?.address && <p className="inv-small">{customer.address}</p>}
          {customer?.phone && <p className="inv-small">{customer.phone}</p>}
          {customer?.taxNumber && <p className="inv-small">{legalTerms().taxIdLabel} : {customer.taxNumber}</p>}
          {showDelivery && detail.sale.deliveryAddress && (
            <p className="inv-small">Livraison : {detail.sale.deliveryAddress}</p>
          )}
        </div>
        {showPaymentDetails && <div className="inv-box inv-paid">
          <p className="inv-label">Total encaissé</p>
          <p className="inv-strong">{formatCurrency(detail.sale.amountPaidCents || 0)}</p>
          <p className="inv-small">sur {formatCurrency(detail.sale.totalCents)}</p>
        </div>}
      </section>
      <table>
        <thead>
          <tr>
            <th>Désignation</th>
            <th className="num col-qty">Qté</th>
            <th className="num col-unit">Prix unitaire</th>
            <th className="num">Total</th>
          </tr>
        </thead>
        <tbody>
          {detail.items.map((item: any) => (
            <tr key={item.id}>
              <td>
                <p className="inv-item-name">{item.productName}</p>
                {item.productDetails && <p className="inv-item-detail">{item.productDetails}</p>}
                {item.promotionLabel && <p className="inv-item-detail">Promotion : {item.promotionLabel}</p>}
                {soldLotsLabel(item.lotsJson) && <p className="inv-item-detail">{soldLotsLabel(item.lotsJson)}</p>}
                {soldSerialsLabel(item.serialsJson, item.warrantyEndsAt) && <p className="inv-item-detail">{soldSerialsLabel(item.serialsJson, item.warrantyEndsAt)}</p>}
                {displayLine(item).packagingNote && <p className="inv-item-detail">{displayLine(item).packagingNote}</p>}
                <p className="inv-item-sub">{displayLine(item).quantityLabel} × {formatCurrency(displayLine(item).unitPriceCents)}</p>
              </td>
              <td className="num col-qty">{displayLine(item).quantityLabel}</td>
              <td className="num col-unit">{formatCurrency(displayLine(item).unitPriceCents)}</td>
              <td className="num inv-strong">{formatCurrency(item.lineTotalCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <section className="inv-totals">
        <div className="inv-total-row">
          <span>Sous-total</span>
          <span>{formatCurrency(detail.sale.subtotalCents || 0)}</span>
        </div>
        {lineDiscounts > 0 && (
          <div className="inv-total-row">
            <span>Remises lignes</span>
            <span>-{formatCurrency(lineDiscounts)}</span>
          </div>
        )}
        {detail.sale.invoiceDiscountCents - (detail.sale.loyaltyDiscountCents ?? 0) > 0 && (
          <div className="inv-total-row">
            <span>Remise facture</span>
            <span>-{formatCurrency(detail.sale.invoiceDiscountCents - (detail.sale.loyaltyDiscountCents ?? 0))}</span>
          </div>
        )}
        {(detail.sale.loyaltyDiscountCents ?? 0) > 0 && (
          <div className="inv-total-row">
            <span>{detail.sale.loyaltyPointsRedeemed} points de fidélité</span>
            <span>-{formatCurrency(detail.sale.loyaltyDiscountCents)}</span>
          </div>
        )}
        {vatCents > 0 && (
          <div className="inv-total-row">
            <span>TVA ({invoiceVatLabel(detail)})</span>
            <span>{formatCurrency(vatCents)}</span>
          </div>
        )}
        {deliveryFeeCents > 0 && (
          <div className="inv-total-row">
            <span>Frais de livraison</span>
            <span>{formatCurrency(deliveryFeeCents)}</span>
          </div>
        )}
        {(detail.sale.installmentFeeCents ?? 0) > 0 && (
          <div className="inv-total-row">
            <span>Frais de paiement échelonné</span>
            <span>{formatCurrency(detail.sale.installmentFeeCents)}</span>
          </div>
        )}
        <div className="inv-total-row inv-grand">
          <span>Total TTC</span>
          <span>{formatCurrency(detail.sale.totalCents)}</span>
        </div>
      </section>
      {showSignature && <section
        className={`a4-only signature ${identity?.companySignatureAlignment || "right"}`}
      >
        <p className="inv-small">
          {identity?.companyAgreementLabel || "Bon pour accord"}
        </p>
        {identity?.companySignatureUrl && (
          <img src={storedFileUrl(identity.companySignatureUrl) ?? undefined} alt="Signature ou cachet" />
        )}
      </section>}
      {(identity?.companyFooter || companyLegalLine(identity) || identity?.poweredBy) && <footer className="inv-footer">{identity?.companyFooter && <p>{identity.companyFooter}</p>}{companyLegalLine(identity) && <p>{identity?.companyName ? `${identity.companyName} · ` : ""}{companyLegalLine(identity)}</p>}{identity?.poweredBy && <p>{identity.poweredBy}</p>}</footer>}
    </article>
  );
}

export function createInvoicePdf(
  detail: any,
  identity: any,
  documentLabel?: string
) {
  const doc = withPdfSafeText(new jsPDF({ unit: "pt", format: "a4" }));
  const template = identity?.invoiceTemplate || "classic";
  const showDelivery = identity?.invoiceShowDelivery !== false;
  const accentColor: [number, number, number] = template === "modern" ? [37, 99, 235] : template === "minimal" ? [30, 41, 59] : [0, 123, 139];
  let y = 56;
  doc.setFontSize(20);
  doc.setTextColor(...accentColor);
  doc.text(identity?.companyName || "StockPilot", 44, y);
  y += 16;
  doc.setFontSize(8);
  doc.setTextColor(90, 101, 115);
  for (const line of [companyContactLine(identity), companyLegalLine(identity)].filter(Boolean)) { doc.text(line, 44, y, { maxWidth: 508 }); y += 11; }
  y += 10;
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `${documentLabel || (detail.sale.channel === "quote" ? "Devis" : "Facture")} ${detail.sale.invoiceNumber}`,
    44,
    y
  );
  y += 18;
  doc.setFontSize(9);
  doc.setTextColor(90, 101, 115);
  doc.text(formatDate(detail.sale.createdAt, true), 44, y);
  y += 28;
  doc.setDrawColor(0, 123, 139);
  doc.line(44, y, 552, y);
  y += 22;
  doc.setTextColor(30, 41, 59);
  doc.setFontSize(10);
  doc.text(`Client : ${detail.customer?.name || "Client comptoir"}`, 44, y);
  y += 16;
  const customerDetails = [detail.customer?.address, detail.customer?.phone, detail.customer?.taxNumber ? `${legalTerms().taxIdLabel} : ${detail.customer.taxNumber}` : ""].filter(Boolean).join(" · ");
  if (customerDetails) { doc.setFontSize(9); doc.setTextColor(90, 101, 115); doc.text(customerDetails, 44, y, { maxWidth: 508 }); y += 16; doc.setTextColor(30, 41, 59); doc.setFontSize(10); }
  if (showDelivery && detail.sale.deliveryAddress) {
    doc.setFontSize(9);
    doc.setTextColor(90, 101, 115);
    doc.text(`Livraison : ${detail.sale.deliveryAddress}`, 44, y, {
      maxWidth: 500,
    });
    y += 28;
  }
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  doc.text("Produit", 44, y);
  doc.text("Qté", 380, y);
  doc.text("Total", 552, y, { align: "right" });
  y += 14;
  detail.items.forEach((item: any) => {
    if (y > 760) {
      doc.addPage();
      y = 56;
    }
    doc.setDrawColor(220, 229, 237);
    doc.line(44, y, 552, y);
    y += 16;
    doc.setTextColor(30, 41, 59);
    doc.text(item.productName, 44, y, { maxWidth: 300 });
    doc.text(displayLine(item).quantityLabel, 380, y);
    doc.text(formatCurrency(item.lineTotalCents), 552, y, { align: "right" });
    y += 13;
    if (item.productDetails) { doc.setFontSize(8); doc.setTextColor(100, 116, 139); doc.text(String(item.productDetails), 44, y - 2, { maxWidth: 300 }); doc.setFontSize(9); y += 10; }
    const packagingNote = displayLine(item).packagingNote; if (packagingNote) { doc.setFontSize(8); doc.setTextColor(100, 116, 139); doc.text(packagingNote, 44, y - 2, { maxWidth: 300 }); doc.setFontSize(9); y += 10; }
    const lotLine = soldLotsLabel(item.lotsJson); if (lotLine) { doc.setFontSize(8); doc.setTextColor(100, 116, 139); doc.text(lotLine, 44, y - 2, { maxWidth: 300 }); doc.setFontSize(9); y += 10; } const serialLine = soldSerialsLabel(item.serialsJson, item.warrantyEndsAt); if (serialLine) { doc.setFontSize(8); doc.setTextColor(100, 116, 139); const wrapped = doc.splitTextToSize(serialLine, 300) as string[]; doc.text(wrapped, 44, y - 2); doc.setFontSize(9); y += 10 * wrapped.length; }
  });
  y += 18;
  doc.setFontSize(9);
  doc.setTextColor(90, 101, 115);
  doc.text(
    `Sous-total : ${formatCurrency(detail.sale.subtotalCents || 0)}`,
    552,
    y,
    { align: "right" }
  );
  y += 14;
  if (detail.sale.invoiceDiscountCents > 0) {
    doc.text(
      `Remise facture : -${formatCurrency(detail.sale.invoiceDiscountCents)}`,
      552,
      y,
      { align: "right" }
    );
    y += 14;
  }
  if (detail.sale.vatCents > 0) {
    doc.text(
      `TVA (${invoiceVatLabel(detail)}) : ${formatCurrency(detail.sale.vatCents)}`,
      552,
      y,
      { align: "right" }
    );
    y += 14;
  }
  if (detail.sale.deliveryFeeCents > 0) {
    doc.text(
      `Livraison : ${formatCurrency(detail.sale.deliveryFeeCents)}`,
      552,
      y,
      { align: "right" }
    );
    y += 14;
  }
  if ((detail.sale.installmentFeeCents ?? 0) > 0) {
    doc.text(`Frais de paiement échelonné : ${formatCurrency(detail.sale.installmentFeeCents)}`, 552, y, { align: "right" });
    y += 14;
  }
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(`Total TTC : ${formatCurrency(detail.sale.totalCents)}`, 552, y, {
    align: "right",
  });
  // Pied de page : mention libre et mentions légales, en bas de chaque page.
  const footerLines = [identity?.companyFooter, companyLegalLine(identity) ? `${identity?.companyName ? `${identity.companyName} · ` : ""}${companyLegalLine(identity)}` : "", identity?.poweredBy].filter(Boolean) as string[];
  if (footerLines.length) {
    doc.setFontSize(7.5); doc.setTextColor(110, 120, 135);
    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page += 1) { doc.setPage(page); footerLines.forEach((line, index) => doc.text(line, 297.5, 812 - (footerLines.length - 1 - index) * 10, { align: "center", maxWidth: 508 })); }
  }
  return new File([doc.output("blob")], `${detail.sale.invoiceNumber}.pdf`, {
    type: "application/pdf",
  });
}
/** Taux de ligne appliqués, avec repli historique pour les ventes antérieures. */
function invoiceVatLabel(detail: any) {
  const lineRates = (detail.items ?? [])
    .filter((item: any) => (item.vatCents ?? 0) > 0)
    .map((item: any) => Number(item.vatRateBasisPoints));
  return vatRatesLabel(lineRates.length ? lineRates : [Number(detail.sale.vatRateBasisPoints || 0)]);
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  URL.revokeObjectURL(url);
}
