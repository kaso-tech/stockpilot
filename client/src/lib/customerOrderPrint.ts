import { companyContactLine, companyLegalLine } from "@shared/companyLegal";
import { formatQuantity } from "@shared/quantity";
import { formatCurrency } from "@/lib/format";
import { storedFileUrl } from "@/lib/storedFileUrl";

const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const day = (value: string | Date | null | undefined) => (value ? new Date(typeof value === "string" && value.length === 10 ? `${value}T00:00:00` : value).toLocaleDateString("fr-FR") : "");

type Identity = { companyName?: string | null; companyLogoUrl?: string | null; companyAddress?: string | null; companyPhone?: string | null; companyEmail?: string | null; [key: string]: unknown } | null | undefined;
type Party = { name: string; phone?: string | null; address?: string | null } | null | undefined;

export function page(title: string, identity: Identity, body: string) {
  const logo = storedFileUrl(identity?.companyLogoUrl as string | null);
  const contact = companyContactLine(identity as never);
  const legal = companyLegalLine(identity as never);
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${escape(title)}</title><style>
    @page{size:A4;margin:14mm}*{box-sizing:border-box}body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#111;font-size:12px;margin:0}
    header{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #0f6b6b;padding-bottom:12px}
    .co{display:flex;gap:12px;align-items:center}.co img{max-height:56px;max-width:140px}.co b{font-size:16px}.muted{color:#555;font-size:11px}
    h1{font-size:20px;margin:0;color:#0f6b6b;text-align:right}.meta{text-align:right;margin-top:4px}
    .boxes{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:16px 0}.box{border:1px solid #ccc;border-radius:6px;padding:10px}.box h3{margin:0 0 4px;font-size:11px;text-transform:uppercase;color:#555}
    table{width:100%;border-collapse:collapse;margin-top:8px}th,td{border:1px solid #bbb;padding:7px 8px;text-align:left}th{background:#eef5f5;font-size:11px}td.n,th.n{text-align:right}
    .sign{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:28px}.sign div{border:1px solid #bbb;border-radius:6px;height:110px;padding:8px}.sign p{margin:0;font-weight:600}
    .note{margin-top:12px;padding:8px;border-left:3px solid #0f6b6b;background:#f6f9f9}.total{margin-top:10px;text-align:right;font-size:14px;font-weight:700}
  </style></head><body><header><div class="co">${logo ? `<img src="${escape(logo)}" alt="">` : ""}<div><b>${escape(identity?.companyName || "StockPilot")}</b>${contact ? `<div class="muted">${escape(contact)}</div>` : ""}${legal ? `<div class="muted">${escape(legal)}</div>` : ""}</div></div>${body}</body></html>`;
}

export function open(html: string) {
  const popup = window.open("", "stockpilot-print", "width=900,height=700");
  if (!popup) return false;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  let done = false;
  const go = () => { if (done) return; done = true; popup.focus(); popup.print(); };
  popup.addEventListener("load", go);
  setTimeout(go, 600);
  return true;
}

/** Bon de livraison : quantités livrées, sans prix, avec zones de signature. */
export function printDeliveryNote(input: { identity: Identity; number: string; date: string | Date; invoiceNumber: string; orderNumber?: string | null; warehouseName?: string | null; customer: Party; deliveryAddress?: string | null; note?: string | null; lines: Array<{ reference?: string | null; name: string; quantity: number; unit?: string | null }> }) {
  const rows = input.lines.map(line => `<tr><td>${escape(line.reference)}</td><td>${escape(line.name)}</td><td class="n">${escape(formatQuantity(line.quantity))}</td><td>${escape(line.unit ?? "")}</td><td></td></tr>`).join("");
  const body = `<div><h1>BON DE LIVRAISON</h1><div class="meta"><b>${escape(input.number)}</b><br>Date : ${escape(day(input.date))}<br>Facture : ${escape(input.invoiceNumber)}${input.orderNumber ? `<br>Commande : ${escape(input.orderNumber)}` : ""}</div></div></header>
    <div class="boxes"><div class="box"><h3>Client</h3><b>${escape(input.customer?.name ?? "")}</b>${input.customer?.phone ? `<br>${escape(input.customer.phone)}` : ""}</div><div class="box"><h3>Livraison</h3>${escape(input.deliveryAddress || input.customer?.address || "Adresse non renseignée")}${input.warehouseName ? `<br><span class="muted">Départ : ${escape(input.warehouseName)}</span>` : ""}</div></div>
    <table><thead><tr><th>Réf.</th><th>Désignation</th><th class="n">Quantité livrée</th><th>Unité</th><th>Observations</th></tr></thead><tbody>${rows}</tbody></table>
    ${input.note ? `<div class="note">${escape(input.note)}</div>` : ""}
    <div class="sign"><div><p>Livré par</p><span class="muted">Nom et signature</span></div><div><p>Reçu par le client</p><span class="muted">Nom, date, signature — marchandise reçue en bon état</span></div></div>`;
  return open(page(input.number, input.identity, body));
}

/** Bon de commande client : ce qui a été commandé, aux prix convenus. */
export function printCustomerOrder(input: { identity: Identity; number: string; date: string | Date; expectedDate?: string | null; customer: Party; deliveryAddress?: string | null; note?: string | null; totalCents: number; lines: Array<{ reference?: string | null; name: string; quantity: number; unit?: string | null; unitPriceCents: number; delivered?: number }> }) {
  const rows = input.lines.map(line => `<tr><td>${escape(line.reference)}</td><td>${escape(line.name)}</td><td class="n">${escape(formatQuantity(line.quantity))} ${escape(line.unit ?? "")}</td><td class="n">${escape(formatCurrency(line.unitPriceCents))}</td><td class="n">${escape(formatCurrency(Math.round(line.unitPriceCents * line.quantity)))}</td><td class="n">${escape(formatQuantity(line.delivered ?? 0))}</td></tr>`).join("");
  const body = `<div><h1>COMMANDE CLIENT</h1><div class="meta"><b>${escape(input.number)}</b><br>Date : ${escape(day(input.date))}${input.expectedDate ? `<br>Livraison souhaitée : ${escape(day(input.expectedDate))}` : ""}</div></div></header>
    <div class="boxes"><div class="box"><h3>Client</h3><b>${escape(input.customer?.name ?? "")}</b>${input.customer?.phone ? `<br>${escape(input.customer.phone)}` : ""}</div><div class="box"><h3>Livraison</h3>${escape(input.deliveryAddress || input.customer?.address || "Adresse non renseignée")}</div></div>
    <table><thead><tr><th>Réf.</th><th>Désignation</th><th class="n">Quantité</th><th class="n">Prix unitaire</th><th class="n">Montant</th><th class="n">Déjà livré</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="total">Total commandé : ${escape(formatCurrency(input.totalCents))}</div>
    ${input.note ? `<div class="note">${escape(input.note)}</div>` : ""}
    <p class="muted">Montants hors frais de livraison et taxes, facturés à chaque livraison.</p>`;
  return open(page(input.number, input.identity, body));
}

/** Feuille de route : arrêts dans l'ordre, puis chargement total du véhicule. */
export function printRunSheet(input: { identity: Identity; number: string; date: string; driverName: string; vehicle?: string | null; warehouseName?: string | null; stops: Array<{ invoiceNumber: string; deliveryNoteNumber?: string | null; customerName?: string | null; customerPhone?: string | null; address?: string | null; balanceCents: number }>; loading: Array<{ reference: string; name: string; quantity: number }> }) {
  const stops = input.stops.map((stop, index) => `<tr><td class="n">${index + 1}</td><td><b>${escape(stop.customerName)}</b>${stop.customerPhone ? `<br><span class="muted">${escape(stop.customerPhone)}</span>` : ""}</td><td>${escape(stop.address || "—")}</td><td>${escape(stop.deliveryNoteNumber || stop.invoiceNumber)}</td><td class="n">${stop.balanceCents ? escape(formatCurrency(stop.balanceCents)) : "Payé"}</td><td></td></tr>`).join("");
  const loading = input.loading.map(line => `<tr><td>${escape(line.reference)}</td><td>${escape(line.name)}</td><td class="n">${escape(formatQuantity(line.quantity))}</td><td></td></tr>`).join("");
  const body = `<div><h1>FEUILLE DE ROUTE</h1><div class="meta"><b>${escape(input.number)}</b><br>Date : ${escape(day(input.date))}<br>Livreur : ${escape(input.driverName)}${input.vehicle ? `<br>Véhicule : ${escape(input.vehicle)}` : ""}${input.warehouseName ? `<br>Départ : ${escape(input.warehouseName)}` : ""}</div></div></header>
    <h3>Arrêts</h3><table><thead><tr><th class="n">#</th><th>Client</th><th>Adresse</th><th>Document</th><th class="n">À encaisser</th><th>Signature / observations</th></tr></thead><tbody>${stops}</tbody></table>
    <h3>Chargement</h3><table><thead><tr><th>Réf.</th><th>Désignation</th><th class="n">Quantité</th><th>Contrôlé</th></tr></thead><tbody>${loading}</tbody></table>
    <div class="sign"><div><p>Chargé par (magasinier)</p><span class="muted">Nom et signature</span></div><div><p>Livreur</p><span class="muted">Nom et signature</span></div></div>`;
  return open(page(input.number, input.identity, body));
}
