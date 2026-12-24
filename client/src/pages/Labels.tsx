import { useAuth } from "@/_core/hooks/useAuth";
import { EmptyState, PageHeader, Panel } from "@/components/page";
import { SearchableSelect } from "@/components/SearchableSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCurrency } from "@/lib/format";
import { LABEL_FORMATS, labelHtml, labelStyles, printLabels, takeQueuedLabels, type LabelItem } from "@/lib/labels";
import { trpc } from "@/lib/trpc";
import { can } from "@shared/permissions";
import { packagingLabel, packagingPrices } from "@shared/packaging";
import { Boxes, PackagePlus, Printer, Tags, Trash2, Wand2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useSearch } from "wouter";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";

type CatalogProduct = inferRouterOutputs<AppRouter>["products"]["list"][number];

const productLabel = (product: CatalogProduct, copies: number): LabelItem => ({ key: `p${product.id}`, title: product.name, subtitle: product.variantLabel ? `${product.reference}` : product.reference, code: product.barcode || product.reference, priceCents: product.retailPriceCents, copies });
const packagingItem = (product: CatalogProduct, packaging: CatalogProduct["packagings"][number], copies: number): LabelItem => ({ key: `k${packaging.id}`, title: product.name, subtitle: packagingLabel(packaging, product.unit), code: packaging.barcode ?? "", priceCents: packagingPrices(packaging, product).retailPriceCents, copies });

/** Étiquettes code-barres : produits, cartons et unités numérotées, sur planche A4 ou rouleau. */
export default function Labels() {
  const { user } = useAuth();
  const params = new URLSearchParams(useSearch());
  const utils = trpc.useUtils();
  const { data: catalog = [], isLoading } = trpc.products.list.useQuery({ includeUnlisted: true });
  const { data: settings } = trpc.commerce.settings.get.useQuery();
  const products = useMemo(() => catalog.filter(product => product.productType !== "service"), [catalog]);
  const [items, setItems] = useState<LabelItem[]>([]);
  const [formatId, setFormatId] = useState(() => localStorage.getItem("stockpilot-label-format") ?? "a4-3x8");
  const [content, setContent] = useState({ name: true, price: true, codeText: true, company: false });
  const [skip, setSkip] = useState("0");
  const format = LABEL_FORMATS.find(item => item.id === formatId) ?? LABEL_FORMATS[0]!;
  const canManage = can(user?.role, "catalog.manage", user?.permissions) && user?.role !== "seller";
  const fill = trpc.packagings.fillMissingBarcodes.useMutation({ onSuccess: async result => { toast.success(result.created ? `${result.created} code(s)-barres EAN-13 attribué(s).` : "Tous ces produits ont déjà un code-barres."); await utils.products.invalidate(); }, onError: error => toast.error(error.message) });
  const initialized = useRef(false);

  // Contenu initial : file déposée par une autre page (réception, numéros de série) ou produit de l'adresse.
  useEffect(() => {
    if (initialized.current || isLoading) return;
    initialized.current = true;
    const queued = takeQueuedLabels();
    if (queued.length) { setItems(queued); return; }
    const product = products.find(item => item.id === Number(params.get("produit")));
    if (product) setItems([productLabel(product, 1), ...product.packagings.filter(item => item.barcode).map(item => packagingItem(product, item, 1))]);
  }, [isLoading, products]); // eslint-disable-line react-hooks/exhaustive-deps

  // Codes attribués entre-temps (bouton « Attribuer ») : les étiquettes de produits suivent le catalogue.
  useEffect(() => {
    setItems(current => current.map(item => { if (!item.key.startsWith("p")) return item; const product = products.find(value => `p${value.id}` === item.key); return product ? { ...item, code: product.barcode || product.reference } : item; }));
  }, [products]);

  const addProduct = (id: string) => {
    const product = products.find(item => item.id === Number(id));
    if (!product) return;
    setItems(current => current.some(item => item.key === `p${product.id}`) ? current : [...current, productLabel(product, 1)]);
  };
  const addPackaging = (product: CatalogProduct, packagingId: number) => {
    const packaging = product.packagings.find(item => item.id === packagingId);
    if (!packaging) return;
    if (!packaging.barcode) return toast.error(`« ${packaging.name} » n’a pas de code-barres : générez-en un depuis la fiche du produit.`);
    setItems(current => current.some(item => item.key === `k${packaging.id}`) ? current : [...current, packagingItem(product, packaging, 1)]);
  };
  const addLowOrAll = (mode: "stock" | "missing") => {
    const pool = mode === "stock" ? products.filter(product => product.quantity > 0 && product.productType !== "serial") : products.filter(product => !product.barcode);
    setItems(current => [...current, ...pool.filter(product => !current.some(item => item.key === `p${product.id}`)).slice(0, 300).map(product => productLabel(product, mode === "stock" ? Math.min(product.quantity, 500) : 1))]);
  };
  const missingCodes = items.filter(item => item.key.startsWith("p") && !products.find(product => `p${product.id}` === item.key)?.barcode);
  const total = items.reduce((sum, item) => sum + item.copies, 0);
  const contentOptions = { name: content.name, price: content.price, codeText: content.codeText, companyName: content.company ? settings?.companyName ?? null : null };
  const preview = useMemo(() => items.slice(0, 6).map(item => { try { return { key: item.key, html: labelHtml(item, contentOptions, formatCurrency) }; } catch { return { key: item.key, html: `<div class="label">Code illisible : ${item.code}</div>` }; } }), [items, content, settings?.companyName]); // eslint-disable-line react-hooks/exhaustive-deps
  const print = () => {
    localStorage.setItem("stockpilot-label-format", format.id);
    const invalid = items.find(item => !item.code.trim());
    if (invalid) return toast.error(`« ${invalid.title} » n’a pas de code.`);
    try {
      const result = printLabels(items, format, contentOptions, formatCurrency, Math.max(0, Math.round(Number(skip) || 0)));
      if (!result.ok) toast.error(result.reason); else toast.success(`${result.count} étiquette(s) envoyée(s) à l’impression.`);
    } catch (error) { toast.error(error instanceof Error ? `Code-barres impossible : ${error.message}` : "Impression impossible."); }
  };

  const productOptions = products.map(product => ({ value: String(product.id), label: product.name, hint: product.barcode ?? product.reference, keywords: [product.reference, product.category, product.barcode ?? ""] }));
  return <div className="mx-auto flex max-w-[1200px] flex-col gap-5">
    <PageHeader title="Étiquettes code-barres" description="Imprimez les codes de vos produits, de vos cartons et de vos appareils numérotés, puis scannez-les en caisse." />
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
      <Panel>
        <div className="flex flex-col gap-3 border-b border-border p-4">
          <SearchableSelect ariaLabel="Ajouter un produit" value="" onValueChange={addProduct} placeholder="Ajouter un produit…" searchPlaceholder="Nom, référence ou code" options={productOptions} />
          <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => addLowOrAll("stock")}><Boxes className="h-4 w-4" />Tout le stock (une par unité)</Button><Button size="sm" variant="outline" onClick={() => addLowOrAll("missing")}><PackagePlus className="h-4 w-4" />Produits sans code-barres</Button>{items.length > 0 && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setItems([])}><Trash2 className="h-4 w-4" />Vider</Button>}</div>
        </div>
        {missingCodes.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-warning-soft/40 px-4 py-3 text-sm"><span className="text-foreground">{missingCodes.length} produit(s) sans code-barres : leur référence sera imprimée en Code 128.</span>{canManage && <Button size="sm" variant="outline" disabled={fill.isPending} onClick={() => fill.mutate({ productIds: missingCodes.map(item => Number(item.key.slice(1))) })}><Wand2 className="h-4 w-4" />Attribuer des codes EAN-13</Button>}</div>}
        {!items.length ? <EmptyState icon={Tags} title="Aucune étiquette" detail="Ajoutez des produits, ou ouvrez cette page depuis une fiche produit, une réception de commande ou la page Numéros de série." /> : <ul className="divide-y divide-border">{items.map(item => { const product = item.key.startsWith("p") ? products.find(value => `p${value.id}` === item.key) : undefined; return <li key={item.key} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{item.title}</p><p className="truncate font-mono text-xs text-muted-foreground">{item.code}{item.subtitle && item.subtitle !== item.code ? <span className="font-sans"> · {item.subtitle}</span> : null}</p>
            {product && product.packagings.some(packaging => packaging.barcode) && <div className="mt-1 flex flex-wrap gap-1">{product.packagings.filter(packaging => packaging.barcode && !items.some(value => value.key === `k${packaging.id}`)).map(packaging => <button key={packaging.id} type="button" onClick={() => addPackaging(product, packaging.id)} className="rounded-full border border-primary/30 px-2 py-0.5 text-[11px] text-primary hover:bg-primary-soft">+ étiquette {packaging.name.toLowerCase()}</button>)}</div>}
          </div>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">Copies<Input type="number" min="1" max="500" inputMode="numeric" value={item.copies} onChange={event => { const copies = Math.max(1, Math.min(500, Math.round(Number(event.target.value) || 1))); setItems(current => current.map(value => value.key === item.key ? { ...value, copies } : value)); }} className="h-8 w-20 text-right" aria-label={`Copies de ${item.title}`} /></label>
          <Button size="icon" variant="ghost" className="text-destructive" aria-label={`Retirer ${item.title}`} onClick={() => setItems(current => current.filter(value => value.key !== item.key))}><Trash2 className="h-4 w-4" /></Button>
        </li>; })}</ul>}
      </Panel>
      <div className="flex flex-col gap-4">
        <Panel className="space-y-4 p-4">
          <div><p className="mb-2 text-sm font-semibold">Format</p><div className="space-y-1.5">{LABEL_FORMATS.map(item => <label key={item.id} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${item.id === format.id ? "border-primary bg-primary-soft" : "border-border"}`}><input type="radio" name="label-format" checked={item.id === format.id} onChange={() => setFormatId(item.id)} className="mt-1 accent-[var(--primary)]" /><span><span className="block font-medium">{item.label}</span><span className="block text-xs text-muted-foreground">{item.hint}</span></span></label>)}</div></div>
          {format.sheet && <label className="flex items-center justify-between gap-2 text-sm">Étiquettes déjà utilisées sur la planche<Input type="number" min="0" max={format.sheet.columns * format.sheet.rows - 1} value={skip} onChange={event => setSkip(event.target.value)} className="h-8 w-20 text-right" /></label>}
          <div><p className="mb-2 text-sm font-semibold">Contenu</p><div className="grid grid-cols-2 gap-1.5 text-sm">{([["name", "Nom du produit"], ["price", "Prix de vente"], ["codeText", "Chiffres du code"], ["company", "Nom de l’entreprise"]] as const).map(([key, label]) => <label key={key} className="flex items-center gap-2"><input type="checkbox" checked={content[key]} onChange={event => setContent(current => ({ ...current, [key]: event.target.checked }))} className="h-4 w-4 accent-[var(--primary)]" />{label}</label>)}</div></div>
          <Button className="h-11 w-full" disabled={!items.length} onClick={print}><Printer className="h-4 w-4" />Imprimer {total} étiquette{total > 1 ? "s" : ""}</Button>
          <p className="text-xs text-muted-foreground">Dans la fenêtre d’impression, choisissez l’échelle « 100 % » (taille réelle) et désactivez les en-têtes et pieds de page.</p>
        </Panel>
        {preview.length > 0 && <Panel className="p-4"><p className="mb-3 text-sm font-semibold">Aperçu</p><style>{labelStyles(format)}</style><div className="flex flex-wrap justify-center gap-2">{preview.map(item => <div key={item.key} className="rounded border border-dashed border-border bg-white" dangerouslySetInnerHTML={{ __html: item.html }} />)}</div></Panel>}
      </div>
    </div>
  </div>;
}
