import { formatCurrency } from "@/lib/format";
import { open, page } from "@/lib/customerOrderPrint";

const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const day = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString("fr-FR");
const STATUS: Record<string, string> = { paid: "Réglée", partial: "Entamée", late: "En retard", due: "Aujourd’hui", upcoming: "À venir" };

/** Échéancier imprimable remis au client : échéances, versé, reste, signatures. */
export function printInstallmentSchedule(input: { identity: Record<string, unknown> | null | undefined; invoiceNumber: string; customer: { name: string; phone?: string | null } | null; financedCents: number; feeCents: number; paidCents: number; mode: string; finalDueDate: string | null; rows: Array<{ seq: number; dueDate: string; amountCents: number; paidCents: number; status: string }>; note?: string | null }) {
  const rows = input.rows.map(row => `<tr><td>${row.seq}</td><td>${escape(day(row.dueDate))}</td><td class="n">${escape(formatCurrency(row.amountCents))}</td><td class="n">${escape(formatCurrency(row.paidCents))}</td><td>${escape(STATUS[row.status] ?? "")}</td></tr>`).join("");
  const remaining = Math.max(0, input.financedCents - input.paidCents);
  const body = `<div><h1>ÉCHÉANCIER DE PAIEMENT</h1><div class="meta">Facture <b>${escape(input.invoiceNumber)}</b><br>Édité le ${escape(new Date().toLocaleDateString("fr-FR"))}</div></div></header>
    <div class="boxes"><div class="box"><h3>Client</h3><b>${escape(input.customer?.name ?? "")}</b>${input.customer?.phone ? `<br>${escape(input.customer.phone)}` : ""}</div><div class="box"><h3>Montant échelonné</h3><b>${escape(formatCurrency(input.financedCents))}</b>${input.feeCents ? `<br><span class="muted">dont ${escape(formatCurrency(input.feeCents))} de frais de paiement échelonné</span>` : ""}<br>Déjà versé : ${escape(formatCurrency(input.paidCents))}<br><b>Reste à payer : ${escape(formatCurrency(remaining))}</b></div></div>
    ${input.mode === "free" ? `<div class="note">Paiement libre, au rythme du client${input.finalDueDate ? `, à solder au plus tard le <b>${escape(day(input.finalDueDate))}</b>` : ""}.</div>` : `<table><thead><tr><th>N°</th><th>Date</th><th class="n">Montant</th><th class="n">Versé</th><th>État</th></tr></thead><tbody>${rows}</tbody></table>`}
    ${input.note ? `<div class="note">${escape(input.note)}</div>` : ""}
    <div class="sign"><div><p>Pour l’entreprise</p><span class="muted">Nom et signature</span></div><div><p>Le client</p><span class="muted">« Lu et approuvé », date, signature</span></div></div>`;
  return open(page(`Échéancier ${input.invoiceNumber}`, input.identity as never, body));
}
