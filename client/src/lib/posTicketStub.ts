import QRCode from "qrcode";
import { formatCurrency } from "@/lib/format";
import { formatQueueNumber } from "@/lib/notifySound";

/** Contenu du QR code d’un bon de caisse : lu par le caissier pour ouvrir directement le ticket. */
export const TICKET_QR_PREFIX = "KASOCAISSE-TICKET:";
/** Bons imprimés avant le changement de nom : toujours lus. */
const LEGACY_TICKET_QR_PREFIX = "STOCKPILOT-TICKET:";
export function ticketQrValue(saleId: number) { return `${TICKET_QR_PREFIX}${saleId}`; }
/** Identifiant du ticket lu dans un QR code (ou null si ce n’est pas un bon KasoCaisse). */
export function saleIdFromTicketQr(code: string): number | null {
  const value = code.trim();
  const prefix = [TICKET_QR_PREFIX, LEGACY_TICKET_QR_PREFIX].find(candidate => value.startsWith(candidate));
  if (!prefix) return null;
  const id = Number(value.slice(prefix.length));
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character] || character);

export type TicketStub = { saleId: number; queueNumber: number | null; invoiceNumber: string; label?: string | null; totalCents: number; sellerName?: string | null; companyName?: string | null; widthMm?: "58" | "80" | null; items: Array<{ name: string; quantity: number }> };

/** Imprime le bon à remettre au client : numéro de passage, articles, total et QR code pour la caisse. La fenêtre doit être ouverte pendant le clic. */
export async function printTicketStub(stub: TicketStub, popup: Window | null) {
  if (!popup) return false;
  const width = stub.widthMm || "80";
  const qr = await QRCode.toDataURL(ticketQrValue(stub.saleId), { margin: 1, width: 220, errorCorrectionLevel: "M" });
  const items = stub.items.map(item => `<div class="row"><span>${escapeHtml(item.name)}</span><b>× ${item.quantity}</b></div>`).join("");
  popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Bon de caisse ${escapeHtml(formatQueueNumber(stub.queueNumber))}</title><style>@page{size:${width}mm auto;margin:0}*{box-sizing:border-box}body{width:${width}mm;margin:0 auto;padding:6mm 4mm;font-family:Arial,sans-serif;color:#111;font-size:11px;text-align:center}.muted{color:#555;font-size:9px}.num{font-size:44px;font-weight:800;letter-spacing:2px;margin:2mm 0}.row{display:flex;justify-content:space-between;gap:3mm;text-align:left;margin:1.5mm 0}.divider{border-top:1px dashed #999;margin:3mm 0}.total{font-size:15px;font-weight:800}img{width:34mm;height:34mm;margin:2mm auto 0;display:block}</style></head><body>
    ${stub.companyName ? `<div><b>${escapeHtml(stub.companyName)}</b></div>` : ""}
    <div class="muted">Bon à présenter à la caisse</div>
    <div class="num">N° ${escapeHtml(formatQueueNumber(stub.queueNumber))}</div>
    ${stub.label ? `<div>${escapeHtml(stub.label)}</div>` : ""}
    <div class="divider"></div>${items}<div class="divider"></div>
    <div class="row total"><span>Total à payer</span><span>${escapeHtml(formatCurrency(stub.totalCents))}</span></div>
    <img src="${qr}" alt="QR code du ticket" />
    <div class="muted">${escapeHtml(stub.invoiceNumber)}${stub.sellerName ? ` · Vendeur : ${escapeHtml(stub.sellerName)}` : ""}</div>
    <div class="muted">${escapeHtml(new Date().toLocaleString("fr-FR"))}</div>
  </body></html>`);
  popup.document.close(); popup.focus();
  window.setTimeout(() => { popup.print(); popup.close(); }, 300);
  return true;
}
