/** Montant dû au fournisseur pour ce qui a été reçu : marchandises reçues + TVA au prorata + frais de livraison (dès la première réception). */
export function supplierBillAmountForOrder(order: { subtotalCents: number; vatCents: number; deliveryFeeCents: number; totalCents: number }, items: Array<{ quantity: number; receivedQuantity: number; purchasePriceCents: number }>) {
  const complete = items.length > 0 && items.every(item => item.receivedQuantity >= item.quantity);
  if (complete) return order.totalCents;
  const receivedValue = items.reduce((sum, item) => sum + Math.min(item.receivedQuantity, item.quantity) * item.purchasePriceCents, 0);
  if (receivedValue <= 0) return 0;
  const vatShare = order.subtotalCents > 0 ? Math.round(order.vatCents * receivedValue / order.subtotalCents) : 0;
  return receivedValue + vatShare + order.deliveryFeeCents;
}

/** Statut d’une facture après un changement de montant ou un règlement. */
export function supplierBillStatus(bill: { amountCents: number; paidCents: number; status: "open" | "paid" | "cancelled" }) {
  if (bill.status === "cancelled") return "cancelled" as const;
  return bill.paidCents >= bill.amountCents && bill.amountCents > 0 ? "paid" as const : "open" as const;
}

/** Échéance par défaut : date de réception + délai habituel du fournisseur (midi UTC pour éviter les décalages de fuseau). */
export function supplierBillDueDate(receivedAt: Date, paymentTermsDays: number) {
  const due = new Date(Date.UTC(receivedAt.getUTCFullYear(), receivedAt.getUTCMonth(), receivedAt.getUTCDate(), 12));
  due.setUTCDate(due.getUTCDate() + Math.max(0, paymentTermsDays));
  return due;
}
