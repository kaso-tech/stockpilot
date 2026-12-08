import { useMemo, useState } from "react";
import { withPdfSafeText } from "@/lib/pdfText";
import { Copy, FileDown, MessageCircle, Search, Tags } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { formatCurrency } from "@/lib/format";
import { whatsappLink } from "@/lib/quoteShare";
import { matchesSearch } from "@/lib/search";
import { trpc } from "@/lib/trpc";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { companyContactLine, companyLegalLine } from "@shared/companyLegal";
import { hasWholesalePrice, tiersLabel, wholesalePriceListText, wholesaleTiers, type WholesaleProduct } from "@shared/wholesalePricing";

type Product = WholesaleProduct & { id: number };
const dateLabel = () => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" }).format(new Date());

/** PDF des tarifs grossistes : en-tête de l’entreprise (mentions légales), produits par catégorie, jamais de stock chiffré. */
async function priceListPdf(products: Product[], identity: any) {
  const { jsPDF } = await import("jspdf");
  const doc = withPdfSafeText(new jsPDF({ unit: "pt", format: "a4" }));
  const left = 44; const right = 552; let y = 50;
  const header = () => {
    doc.setFontSize(15); doc.setTextColor(0, 123, 139); doc.text(identity?.companyName || "Tarifs", left, y); y += 15;
    doc.setFontSize(8); doc.setTextColor(90, 101, 115);
    for (const line of [companyContactLine(identity), companyLegalLine(identity)].filter(Boolean)) { doc.text(line, left, y, { maxWidth: right - left }); y += 10; }
    y += 8; doc.setFontSize(13); doc.setTextColor(15, 23, 42); doc.text("Tarifs grossistes", left, y);
    doc.setFontSize(9); doc.setTextColor(90, 101, 115); doc.text(`Prix au ${dateLabel()}`, right, y, { align: "right" }); y += 16;
    doc.setDrawColor(0, 123, 139); doc.line(left, y, right, y); y += 16;
  };
  const ensure = (space: number) => { if (y + space > 800) { doc.addPage(); y = 50; } };
  header();
  const byCategory = new Map<string, Product[]>();
  for (const product of products) byCategory.set(product.category?.trim() || "Autres", [...(byCategory.get(product.category?.trim() || "Autres") ?? []), product]);
  for (const [category, rows] of Array.from(byCategory.entries()).sort(([a], [b]) => a.localeCompare(b, "fr"))) {
    ensure(40); doc.setFontSize(10); doc.setTextColor(0, 123, 139); doc.text(category, left, y); y += 14;
    doc.setFontSize(8); doc.setTextColor(110, 120, 135); doc.text("Produit", left, y); doc.text("Unité", 300, y); doc.text("Prix de gros", 470, y, { align: "right" }); doc.text("Disponibilité", right, y, { align: "right" }); y += 12;
    for (const product of rows.sort((a, b) => a.name.localeCompare(b.name, "fr"))) {
      const tiers = wholesaleTiers(product);
      ensure(tiers.length ? 26 : 16);
      doc.setFontSize(9); doc.setTextColor(15, 23, 42);
      doc.text(`${product.name} (${product.reference})`, left, y, { maxWidth: 245 });
      doc.text(product.unit, 300, y);
      doc.text(product.wholesalePriceCents > 0 ? formatCurrency(product.wholesalePriceCents) : "—", 470, y, { align: "right" });
      doc.setTextColor(...(product.quantity > 0 ? [21, 128, 61] as [number, number, number] : [185, 28, 28] as [number, number, number]));
      doc.text(product.quantity > 0 ? "Disponible" : "En rupture", right, y, { align: "right" });
      y += 12;
      if (tiers.length) { doc.setFontSize(8); doc.setTextColor(90, 101, 115); doc.text(`Par quantité : ${tiersLabel(tiers, formatCurrency)}`, left + 8, y, { maxWidth: right - left - 8 }); y += 12; }
      doc.setDrawColor(230, 232, 236); doc.line(left, y - 4, right, y - 4); y += 4;
    }
    y += 8;
  }
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) { doc.setPage(page); doc.setFontSize(7.5); doc.setTextColor(110, 120, 135); doc.text(`Prix susceptibles de modification · page ${page}/${pages}`, 297.5, 822, { align: "center" }); }
  return new File([doc.output("blob")], `tarifs-grossistes-${new Date().toISOString().slice(0, 10)}.pdf`, { type: "application/pdf" });
}

/** Bouton + fenêtre « Tarifs grossistes » : choisir les produits, puis PDF, WhatsApp ou copie du texte. */
export function WholesalePriceListButton({ customer, variant = "outline", className = "" }: { customer?: { name: string; phone?: string | null } | null; variant?: "outline" | "ghost" | "default"; className?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" variant={variant} onClick={() => setOpen(true)} className={className}><Tags className="mr-2 h-4 w-4" />Tarifs grossistes</Button>
    {open && <WholesalePriceListDialog customer={customer} onClose={() => setOpen(false)} />}
  </>;
}

function WholesalePriceListDialog({ customer, onClose }: { customer?: { name: string; phone?: string | null } | null; onClose: () => void }) {
  const { activeWarehouseId } = useActiveWarehouse();
  const { data: products = [], isLoading } = trpc.products.list.useQuery(activeWarehouseId ? { warehouseId: activeWarehouseId } : undefined);
  const { data: identity } = trpc.commerce.settings.get.useQuery(undefined, { staleTime: 300_000 });
  const priced = useMemo(() => (products as Product[]).filter(hasWholesalePrice), [products]);
  const categories = useMemo(() => Array.from(new Set(priced.map(product => product.category?.trim()).filter((value): value is string => Boolean(value)))).sort((a, b) => a.localeCompare(b, "fr")), [priced]);
  const [category, setCategory] = useState("all");
  const [inStockOnly, setInStockOnly] = useState(true);
  const [search, setSearch] = useState("");
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const candidates = priced.filter(product => (category === "all" || product.category?.trim() === category) && (!inStockOnly || product.quantity > 0));
  const visible = candidates.filter(product => matchesSearch(search, product.name, product.reference));
  const chosen = candidates.filter(product => !excluded.has(product.id));
  const [busy, setBusy] = useState(false);
  const text = () => wholesalePriceListText({ companyName: identity?.companyName || "Notre entreprise", contactLine: companyContactLine(identity as any), legalLine: companyLegalLine(identity as any), dateLabel: dateLabel(), products: chosen, format: formatCurrency });
  const toggle = (id: number) => setExcluded(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const requireSome = () => { if (!chosen.length) { toast.error("Choisissez au moins un produit."); return false; } return true; };
  const downloadPdf = async () => {
    if (!requireSome()) return;
    setBusy(true);
    try {
      const file = await priceListPdf(chosen, identity);
      if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ title: "Tarifs grossistes", files: [file] }); return; } catch { /* partage annulé : téléchargement */ } }
      const url = URL.createObjectURL(file); const link = document.createElement("a"); link.href = url; link.download = file.name; link.click(); URL.revokeObjectURL(url);
      toast.success("Tarifs téléchargés.");
    } finally { setBusy(false); }
  };
  const sendWhatsapp = () => { if (!requireSome()) return; window.open(whatsappLink(customer?.phone ?? null, text()), "_blank", "noopener"); };
  const copy = async () => { if (!requireSome()) return; try { await navigator.clipboard.writeText(text()); toast.success("Tarifs copiés : collez-les dans votre message."); } catch { toast.error("Copie impossible sur ce navigateur."); } };

  return <Dialog open onOpenChange={value => !value && onClose()}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader><DialogTitle>Tarifs grossistes{customer ? ` · ${customer.name}` : ""}</DialogTitle></DialogHeader>
      <p className="text-sm text-muted-foreground">Liste des prix de gros à envoyer à vos clients grossistes. Les prix d’achat, les marges et les quantités en stock n’y figurent jamais.</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" /><Input value={search} onChange={event => setSearch(event.target.value)} placeholder="Rechercher un produit" aria-label="Rechercher un produit" className="pl-9" /></div>
        {categories.length > 0 && <Select value={category} onValueChange={setCategory}><SelectTrigger aria-label="Catégorie" className="sm:w-48"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Toutes les catégories</SelectItem>{categories.map(item => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select>}
      </div>
      <label className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm"><span>Seulement les produits en stock</span><Switch checked={inStockOnly} onCheckedChange={setInStockOnly} aria-label="Seulement les produits en stock" /></label>
      <div className="flex items-center justify-between text-xs"><Badge className="border-0 bg-primary/10 text-primary">{chosen.length} produit(s) dans la liste</Badge>{excluded.size > 0 && <button type="button" onClick={() => setExcluded(new Set())} className="font-medium text-primary hover:underline">Tout reprendre</button>}</div>
      <div className="max-h-[36dvh] divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {isLoading ? <p className="px-3 py-6 text-center text-sm text-faint">Chargement…</p> : visible.length ? visible.map(product => { const tiers = wholesaleTiers(product); return <label key={product.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-accent/50"><input type="checkbox" checked={!excluded.has(product.id)} onChange={() => toggle(product.id)} className="h-4 w-4 shrink-0 accent-[#007B8B]" /><span className="min-w-0 flex-1"><span className="block truncate text-sm text-foreground">{product.name}</span><span className="block truncate text-xs text-faint">{product.reference}{tiers.length ? ` · ${tiersLabel(tiers, formatCurrency)}` : ""}</span></span><span className="shrink-0 text-right"><span className="block text-sm font-semibold text-primary">{product.wholesalePriceCents > 0 ? formatCurrency(product.wholesalePriceCents) : "—"}</span><span className={`text-[11px] ${product.quantity > 0 ? "text-success" : "text-destructive"}`}>{product.quantity > 0 ? "Disponible" : "En rupture"}</span></span></label>; }) : <p className="px-3 py-6 text-center text-sm text-faint">{priced.length ? "Aucun produit ne correspond." : "Aucun produit n’a de prix de gros : renseignez-le dans la fiche produit."}</p>}
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <Button type="button" onClick={downloadPdf} disabled={busy || isLoading} className="bg-primary text-primary-foreground hover:bg-primary/90"><FileDown className="mr-2 h-4 w-4" />{busy ? "Préparation…" : "PDF"}</Button>
        <Button type="button" variant="outline" onClick={sendWhatsapp} disabled={isLoading}><MessageCircle className="mr-2 h-4 w-4" />WhatsApp{customer?.phone ? "" : "…"}</Button>
        <Button type="button" variant="outline" onClick={copy} disabled={isLoading}><Copy className="mr-2 h-4 w-4" />Copier le texte</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
