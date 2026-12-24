import JsBarcode from "jsbarcode";
import { isValidEan13 } from "@shared/packaging";

/** Une étiquette à imprimer : un produit, un conditionnement (le carton) ou une unité numérotée. */
export type LabelItem = {
  key: string;
  title: string;
  subtitle?: string | null;
  code: string;
  priceCents?: number | null;
  copies: number;
};

export type LabelFormat = {
  id: string;
  label: string;
  hint: string;
  /** Planche A4 (colonnes × lignes, taille d'une étiquette) ou rouleau d'étiquettes (une par page). */
  sheet: { columns: number; rows: number; widthMm: number; heightMm: number; marginTopMm: number; marginLeftMm: number; gapXMm: number; gapYMm: number } | null;
  widthMm: number;
  heightMm: number;
};

export const LABEL_FORMATS: LabelFormat[] = [
  { id: "a4-3x8", label: "Planche A4 · 24 étiquettes (3 × 8)", hint: "70 × 37 mm, papier autocollant courant", sheet: { columns: 3, rows: 8, widthMm: 70, heightMm: 37, marginTopMm: 0.5, marginLeftMm: 0, gapXMm: 0, gapYMm: 0 }, widthMm: 70, heightMm: 37 },
  { id: "a4-3x7", label: "Planche A4 · 21 étiquettes (3 × 7)", hint: "63,5 × 38,1 mm", sheet: { columns: 3, rows: 7, widthMm: 63.5, heightMm: 38.1, marginTopMm: 15.15, marginLeftMm: 7.2, gapXMm: 2.5, gapYMm: 0 }, widthMm: 63.5, heightMm: 38.1 },
  { id: "a4-4x10", label: "Planche A4 · 40 étiquettes (4 × 10)", hint: "48,5 × 25,4 mm, petits articles", sheet: { columns: 4, rows: 10, widthMm: 48.5, heightMm: 25.4, marginTopMm: 21.5, marginLeftMm: 8, gapXMm: 0, gapYMm: 0 }, widthMm: 48.5, heightMm: 25.4 },
  { id: "roll-50x30", label: "Rouleau · 50 × 30 mm", hint: "Imprimante d’étiquettes thermique", sheet: null, widthMm: 50, heightMm: 30 },
  { id: "roll-40x25", label: "Rouleau · 40 × 25 mm", hint: "Imprimante d’étiquettes thermique", sheet: null, widthMm: 40, heightMm: 25 },
];

/** EAN-13 si le code en est un (codes fabricant ou générés), sinon Code 128 (références, IMEI…). */
export function barcodeFormat(code: string) {
  return isValidEan13(code) ? "EAN13" : "CODE128";
}

/** Dessin SVG du code-barres, prêt à insérer dans la page d'impression. */
export function barcodeSvg(code: string, options: { heightPx: number; showText: boolean }) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  try {
    JsBarcode(svg, code, { format: barcodeFormat(code), height: options.heightPx, displayValue: options.showText, fontSize: 13, margin: 0, textMargin: 2, width: 1.6, background: "transparent", flat: true });
  } catch {
    JsBarcode(svg, code, { format: "CODE128", height: options.heightPx, displayValue: options.showText, fontSize: 13, margin: 0, textMargin: 1, width: 1.6, background: "transparent" });
  }
  // Mise à l'échelle par la taille de l'étiquette : la largeur s'adapte, le rapport des barres est conservé.
  const width = svg.getAttribute("width");
  const height = svg.getAttribute("height");
  if (width && height) { svg.setAttribute("viewBox", `0 0 ${parseFloat(width)} ${parseFloat(height)}`); svg.removeAttribute("width"); svg.removeAttribute("height"); svg.setAttribute("preserveAspectRatio", "xMidYMid meet"); }
  return svg.outerHTML;
}

const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>'"]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character] ?? character);

export type LabelContent = { name: boolean; price: boolean; codeText: boolean; companyName?: string | null };

/** Une étiquette en HTML (aperçu à l'écran et impression). */
export function labelHtml(item: LabelItem, content: LabelContent, formatPrice: (cents: number) => string) {
  return `<div class="label">${content.companyName ? `<div class="company">${escapeHtml(content.companyName)}</div>` : ""}${content.name ? `<div class="title">${escapeHtml(item.title)}</div>` : ""}${content.name && item.subtitle ? `<div class="subtitle">${escapeHtml(item.subtitle)}</div>` : ""}<div class="code">${barcodeSvg(item.code, { heightPx: 46, showText: content.codeText })}</div>${content.price && item.priceCents != null ? `<div class="price">${escapeHtml(formatPrice(item.priceCents))}</div>` : ""}</div>`;
}

export function labelStyles(format: LabelFormat) {
  return `.label{box-sizing:border-box;width:${format.widthMm}mm;height:${format.heightMm}mm;padding:1.6mm 2mm;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.4mm;overflow:hidden;text-align:center;font-family:Inter,Arial,sans-serif;color:#000;background:#fff}
.label .company{font-size:6.5pt;color:#444;line-height:1.1;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.label .title{font-size:${format.heightMm < 28 ? 7 : 8.5}pt;font-weight:700;line-height:1.15;max-width:100%;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.label .subtitle{font-size:6.5pt;color:#333;line-height:1.1;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.label .code{flex:1 1 auto;min-height:0;width:100%;display:flex;align-items:center;justify-content:center}
.label .code svg{max-width:100%;max-height:100%;height:100%;width:auto}
.label .price{margin-top:.8mm;font-size:${format.heightMm < 28 ? 9 : 11}pt;font-weight:800;line-height:1}`;
}

/** Ouvre la fenêtre d'impression : planches A4 avec décalage (étiquettes déjà utilisées) ou rouleau. */
export function printLabels(items: LabelItem[], format: LabelFormat, content: LabelContent, formatPrice: (cents: number) => string, skip = 0) {
  const expanded = items.flatMap(item => Array.from({ length: Math.max(0, Math.min(500, item.copies)) }, () => item));
  if (!expanded.length) return { ok: false as const, reason: "Aucune étiquette à imprimer." };
  if (expanded.length > 2000) return { ok: false as const, reason: "2 000 étiquettes au maximum par impression." };
  const popup = window.open("", "stockpilot-labels", "width=900,height=900");
  if (!popup) return { ok: false as const, reason: "Autorisez les fenêtres contextuelles pour imprimer les étiquettes." };
  const cells = expanded.map(item => labelHtml(item, content, formatPrice));
  let body: string;
  let page: string;
  if (format.sheet) {
    const sheet = format.sheet;
    const perPage = sheet.columns * sheet.rows;
    const all = [...Array.from({ length: Math.max(0, Math.min(perPage - 1, skip)) }, () => `<div class="label empty"></div>`), ...cells];
    const pages: string[] = [];
    for (let index = 0; index < all.length; index += perPage) pages.push(`<section class="sheet">${all.slice(index, index + perPage).join("")}</section>`);
    body = pages.join("");
    page = `@page{size:A4;margin:0}.sheet{width:210mm;height:297mm;box-sizing:border-box;padding:${sheet.marginTopMm}mm 0 0 ${sheet.marginLeftMm}mm;display:grid;grid-template-columns:repeat(${sheet.columns},${sheet.widthMm}mm);grid-auto-rows:${sheet.heightMm}mm;column-gap:${sheet.gapXMm}mm;row-gap:${sheet.gapYMm}mm;page-break-after:always;break-after:page;overflow:hidden}.sheet:last-child{page-break-after:auto;break-after:auto}`;
  } else {
    body = cells.map(cell => `<section class="roll">${cell}</section>`).join("");
    page = `@page{size:${format.widthMm}mm ${format.heightMm}mm;margin:0}.roll{width:${format.widthMm}mm;height:${format.heightMm}mm;page-break-after:always;break-after:page;overflow:hidden}.roll:last-child{page-break-after:auto;break-after:auto}`;
  }
  popup.document.open();
  popup.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Étiquettes</title><style>html,body{margin:0;padding:0;background:#fff}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}${page}${labelStyles(format)}</style></head><body>${body}<script>window.onload=function(){setTimeout(function(){window.focus();window.print();},250)}<\/script></body></html>`);
  popup.document.close();
  return { ok: true as const, count: expanded.length };
}

/** File d'attente d'étiquettes déposée par une autre page (réception, numéros de série) avant d'ouvrir /etiquettes. */
const QUEUE_KEY = "stockpilot-label-queue";
export function queueLabels(items: LabelItem[]) {
  sessionStorage.setItem(QUEUE_KEY, JSON.stringify(items.slice(0, 1000)));
}
export function takeQueuedLabels(): LabelItem[] {
  const raw = sessionStorage.getItem(QUEUE_KEY);
  sessionStorage.removeItem(QUEUE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as LabelItem[];
    return Array.isArray(parsed) ? parsed.filter(item => item && typeof item.code === "string" && item.code && typeof item.title === "string").map(item => ({ ...item, copies: Math.max(1, Math.min(500, Math.round(Number(item.copies) || 1))) })) : [];
  } catch {
    return [];
  }
}
