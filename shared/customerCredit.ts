/**
 * Comptes clients (grossistes à crédit) : ce qui reste dû sur une vente, échéances, retards et
 * répartition d'un règlement sur les factures les plus anciennes.
 */

/**
 * Reste dû d'une vente : total − retours − ce qui a réellement été payé. Les paiements enregistrés
 * avec le moyen « Crédit » ne sont pas de l'argent reçu : ils restent dus.
 */
export function saleOwedCents(sale: { totalCents: number; returnedCents?: number | null; amountPaidCents: number }, creditPaidCents: number): number {
  const reallyPaid = sale.amountPaidCents - Math.max(0, creditPaidCents);
  return Math.max(0, sale.totalCents - (sale.returnedCents ?? 0) - reallyPaid);
}

/** Échéance AAAA-MM-JJ : date de la vente + délai en jours. */
export function dueDateFrom(day: string, termDays: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const result = new Date(Date.UTC(year!, month! - 1, date! + Math.max(0, Math.round(termDays))));
  return result.toISOString().slice(0, 10);
}

/** Jours de retard (0 si pas encore échue ou sans échéance). */
export function overdueDays(dueDate: string | null | undefined, today: string): number {
  if (!dueDate || dueDate >= today) return 0;
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000);
}

export type OpenItem = { saleId: number; invoiceNumber: string; owedCents: number; dueDate: string | null; createdAt: Date | string };

/** Ordre de règlement : échéance la plus ancienne d'abord (sans échéance : date de vente), puis numéro. */
export function settlementOrder<T extends OpenItem>(items: T[]): T[] {
  const key = (item: OpenItem) => item.dueDate ?? new Date(item.createdAt).toISOString().slice(0, 10);
  return [...items].sort((a, b) => key(a).localeCompare(key(b)) || a.saleId - b.saleId);
}

/** Répartit un règlement sur les factures choisies (ou toutes, les plus anciennes d'abord). */
export function allocatePayment<T extends OpenItem>(items: T[], amountCents: number, saleIds?: number[]) {
  const pool = saleIds?.length ? saleIds.map(id => items.find(item => item.saleId === id)).filter((item): item is T => Boolean(item)) : settlementOrder(items);
  let remaining = Math.max(0, Math.round(amountCents));
  const allocations: Array<{ saleId: number; invoiceNumber: string; amountCents: number }> = [];
  for (const item of pool) {
    if (remaining <= 0) break;
    const take = Math.min(item.owedCents, remaining);
    if (take <= 0) continue;
    allocations.push({ saleId: item.saleId, invoiceNumber: item.invoiceNumber, amountCents: take });
    remaining -= take;
  }
  return { allocations, unallocatedCents: remaining };
}

/** Ancienneté des créances : à échoir, 1–30, 31–60 et plus de 60 jours de retard. */
export function agingBuckets(items: Array<{ owedCents: number; dueDate: string | null }>, today: string) {
  const buckets = { current: 0, late30: 0, late60: 0, late90: 0 };
  for (const item of items) {
    const days = overdueDays(item.dueDate, today);
    if (days <= 0) buckets.current += item.owedCents;
    else if (days <= 30) buckets.late30 += item.owedCents;
    else if (days <= 60) buckets.late60 += item.owedCents;
    else buckets.late90 += item.owedCents;
  }
  return buckets;
}

/** Contrôle d'un nouveau crédit : message de refus, ou null si accepté. */
export function creditRefusal(input: { customerName: string; blocked: boolean; limitCents: number | null; outstandingCents: number; newCreditCents: number; overdueCents: number; blockWhenOverdue: boolean; formatMoney: (cents: number) => string }): string | null {
  if (input.newCreditCents <= 0) return null;
  if (input.blocked) return `Le crédit de ${input.customerName} est suspendu : encaissez la totalité ou levez la suspension sur sa fiche.`;
  if (input.blockWhenOverdue && input.overdueCents > 0) return `${input.customerName} a ${input.formatMoney(input.overdueCents)} de factures échues impayées : encaissez d’abord ce retard avant un nouveau crédit.`;
  if (input.limitCents !== null && input.outstandingCents + input.newCreditCents > input.limitCents) {
    const available = Math.max(0, input.limitCents - input.outstandingCents);
    return `Plafond de crédit dépassé pour ${input.customerName} : encours ${input.formatMoney(input.outstandingCents)} + ce crédit ${input.formatMoney(input.newCreditCents)} > plafond ${input.formatMoney(input.limitCents)}. Crédit encore possible : ${input.formatMoney(available)}.`;
  }
  return null;
}
