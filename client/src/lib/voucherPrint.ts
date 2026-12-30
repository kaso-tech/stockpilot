import QRCode from "qrcode";
import { formatCurrency, formatDate } from "@/lib/format";
import { VOUCHER_SOURCE_LABELS, type VoucherSource } from "@shared/changeVouchers";

export type PrintableVoucher = { code: string; initialCents?: number; amountCents?: number; balanceCents?: number; expiresAt?: Date | string | null; source?: VoucherSource | string; customerName?: string | null };

const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character] || character);

/** QR code en SVG (synchrone) : scanné en caisse, il saisit le code de l'avoir. */
export function voucherQrSvg(code: string, sizeMm = 26) {
  const qr = QRCode.create(code, { errorCorrectionLevel: "M" });
  const count = qr.modules.size;
  let path = "";
  for (let row = 0; row < count; row += 1) for (let col = 0; col < count; col += 1) if (qr.modules.get(row, col)) path += `M${col + 1} ${row + 1}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${count + 2} ${count + 2}" width="${sizeMm}mm" height="${sizeMm}mm" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

/** Encadré « Bon d'avoir » à glisser dans un reçu. */
export function voucherBlockHtml(voucher: PrintableVoucher) {
  const amount = voucher.amountCents ?? voucher.initialCents ?? voucher.balanceCents ?? 0;
  const balance = voucher.balanceCents != null && voucher.balanceCents !== amount ? `<div style="font-size:10px">Solde restant : ${formatCurrency(voucher.balanceCents)}</div>` : "";
  return `<div style="margin:4mm 0;border:1.5px dashed #14213d;border-radius:2mm;padding:3mm;text-align:center">
    <div style="font-size:10px;font-weight:bold;letter-spacing:.08em">BON D’AVOIR</div>
    <div style="font-size:18px;font-weight:bold;margin:1mm 0">${formatCurrency(amount)}</div>${balance}
    <div style="margin:2mm auto;width:26mm">${voucherQrSvg(voucher.code)}</div>
    <div style="font-family:monospace;font-size:14px;font-weight:bold;letter-spacing:.12em">${escapeHtml(voucher.code)}</div>
    ${voucher.customerName ? `<div style="font-size:10px">Au nom de ${escapeHtml(voucher.customerName)}</div>` : ""}
    <div style="font-size:9px;color:#5f6b7a;margin-top:1mm">${voucher.source && voucher.source in VOUCHER_SOURCE_LABELS ? `${escapeHtml(VOUCHER_SOURCE_LABELS[voucher.source as VoucherSource])} · ` : ""}${voucher.expiresAt ? `Valable jusqu’au ${escapeHtml(formatDate(voucher.expiresAt))}` : "Sans date limite"}</div>
    <div style="font-size:9px;color:#5f6b7a">À présenter lors d’un prochain achat. Utilisable en une ou plusieurs fois.</div>
  </div>`;
}

/** Bon d'avoir seul (réimpression, retour, geste commercial). La fenêtre doit être ouverte pendant le clic. */
export function printVoucher(voucher: PrintableVoucher, identity: { companyName?: string | null; companyPhone?: string | null; ticketWidthMm?: "58" | "80" | null } | undefined, popup: Window | null) {
  const target = popup && !popup.closed ? popup : window.open("", "kasocaisse-voucher", "width=420,height=640");
  if (!target) return false;
  const width = identity?.ticketWidthMm || "80";
  target.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Avoir ${escapeHtml(voucher.code)}</title><style>@page{size:${width}mm auto;margin:0}*{box-sizing:border-box}body{width:${width}mm;margin:0 auto;padding:6mm 5mm;font-family:Arial,sans-serif;color:#14213d;font-size:11px;text-align:center}</style></head><body>
    <strong>${escapeHtml(identity?.companyName || "")}</strong>${identity?.companyPhone ? `<div style="font-size:9px">${escapeHtml(identity.companyPhone)}</div>` : ""}
    ${voucherBlockHtml(voucher)}
    <div style="font-size:9px;color:#5f6b7a">Émis le ${escapeHtml(new Date().toLocaleString("fr-FR"))}</div></body></html>`);
  target.document.close(); target.focus(); window.setTimeout(() => { target.print(); target.close(); }, 280);
  return true;
}
