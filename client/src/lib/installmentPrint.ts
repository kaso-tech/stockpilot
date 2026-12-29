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

type Identity = Record<string, unknown> | null | undefined;
type HeldItem = { name: string; quantity: number };
const itemsTable = (items: HeldItem[]) => items.length ? `<table><thead><tr><th>Article mis de côté</th><th class="n">Quantité</th></tr></thead><tbody>${items.map(item => `<tr><td>${escape(item.name)}</td><td class="n">${escape(item.quantity.toLocaleString("fr-FR"))}</td></tr>`).join("")}</tbody></table>` : "";
const METHODS: Record<string, string> = { cash: "Espèces", card: "Carte", mobile_money: "Mobile Money", bank_transfer: "Virement", voucher: "Avoir" };

/** Fiche de mise de côté : articles gardés en magasin, prix bloqué, versements et reste à payer. */
export function printLayawaySheet(input: { identity: Identity; invoiceNumber: string; customer: { name: string; phone?: string | null } | null; financedCents: number; paidCents: number; createdAt: Date | string; finalDueDate: string | null; items: HeldItem[]; payments: Array<{ amountCents: number; method: string; createdAt: Date | string }>; note?: string | null }) {
  const remaining = Math.max(0, input.financedCents - input.paidCents);
  const payments = input.payments.length ? `<table><thead><tr><th>Date</th><th>Moyen</th><th class="n">Versement</th></tr></thead><tbody>${input.payments.map(row => `<tr><td>${escape(new Date(row.createdAt).toLocaleDateString("fr-FR"))}</td><td>${escape(METHODS[row.method] ?? row.method)}</td><td class="n">${escape(formatCurrency(row.amountCents))}</td></tr>`).join("")}</tbody></table>` : "";
  const body = `<div><h1>MISE DE CÔTÉ</h1><div class="meta">Facture <b>${escape(input.invoiceNumber)}</b><br>Mis de côté le ${escape(new Date(input.createdAt).toLocaleDateString("fr-FR"))}</div></div></header>
    <div class="boxes"><div class="box"><h3>Client</h3><b>${escape(input.customer?.name ?? "")}</b>${input.customer?.phone ? `<br>${escape(input.customer.phone)}` : ""}</div><div class="box"><h3>Prix bloqué</h3><b>${escape(formatCurrency(input.financedCents))}</b><br>Déjà versé : ${escape(formatCurrency(input.paidCents))}<br><b>Reste à payer : ${escape(formatCurrency(remaining))}</b></div></div>
    ${itemsTable(input.items)}${payments}
    <div class="note">Les articles restent en magasin, réservés au client, au prix ci-dessus. Ils lui sont remis dès que la totalité est payée${input.finalDueDate ? `, au plus tard le <b>${escape(day(input.finalDueDate))}</b>` : ""}.</div>
    ${input.note ? `<div class="note">${escape(input.note)}</div>` : ""}
    <div class="sign"><div><p>Pour l’entreprise</p><span class="muted">Nom et signature</span></div><div><p>Le client</p><span class="muted">« Lu et approuvé », date, signature</span></div></div>`;
  return open(page(`Mise de côté ${input.invoiceNumber}`, input.identity as never, body));
}

/** Reçu d'un versement sur une mise de côté : montant reçu, cumul et reste. */
export function printLayawayReceipt(input: { identity: Identity; invoiceNumber: string; customer: { name: string } | null; amountCents: number; method: string; at: Date | string; paidCents: number; financedCents: number; items: HeldItem[] }) {
  const remaining = Math.max(0, input.financedCents - input.paidCents);
  const body = `<div><h1>REÇU DE VERSEMENT</h1><div class="meta">Mise de côté · facture <b>${escape(input.invoiceNumber)}</b><br>Le ${escape(new Date(input.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }))}</div></div></header>
    <div class="boxes"><div class="box"><h3>Reçu de</h3><b>${escape(input.customer?.name ?? "")}</b><br>${escape(METHODS[input.method] ?? input.method)}</div><div class="box"><h3>Montant reçu</h3><b style="font-size:18px">${escape(formatCurrency(input.amountCents))}</b><br>Total versé : ${escape(formatCurrency(input.paidCents))} sur ${escape(formatCurrency(input.financedCents))}<br><b>${remaining ? `Reste à payer : ${escape(formatCurrency(remaining))}` : "Tout est payé : le produit peut être retiré."}</b></div></div>
    ${itemsTable(input.items)}
    <div class="sign"><div><p>Reçu par</p><span class="muted">Nom et signature</span></div><div></div></div>`;
  return open(page(`Reçu ${input.invoiceNumber}`, input.identity as never, body));
}

/** Bon de retrait : la mise de côté est soldée et les articles sont remis au client. */
export function printLayawayHandover(input: { identity: Identity; invoiceNumber: string; customer: { name: string; phone?: string | null } | null; financedCents: number; collectedAt: Date | string | null; items: HeldItem[] }) {
  const body = `<div><h1>BON DE RETRAIT</h1><div class="meta">Facture <b>${escape(input.invoiceNumber)}</b><br>${input.collectedAt ? `Remis le ${escape(new Date(input.collectedAt).toLocaleDateString("fr-FR"))}` : `Édité le ${escape(new Date().toLocaleDateString("fr-FR"))}`}</div></div></header>
    <div class="boxes"><div class="box"><h3>Client</h3><b>${escape(input.customer?.name ?? "")}</b>${input.customer?.phone ? `<br>${escape(input.customer.phone)}` : ""}</div><div class="box"><h3>Mise de côté soldée</h3><b>${escape(formatCurrency(input.financedCents))}</b> payés en totalité</div></div>
    ${itemsTable(input.items)}
    <div class="sign"><div><p>Remis par</p><span class="muted">Nom et signature</span></div><div><p>Le client</p><span class="muted">« Reçu en bon état », date, signature</span></div></div>`;
  return open(page(`Bon de retrait ${input.invoiceNumber}`, input.identity as never, body));
}
