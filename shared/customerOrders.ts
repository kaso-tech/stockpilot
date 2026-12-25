import { roundQty } from "./quantity";

/**
 * Commandes clients : suivi des quantités. Une livraison est une facture rattachée à la commande :
 * « en préparation » tant qu'elle n'est pas encaissée (le stock n'est pas encore sorti), « livrée » dès
 * le premier encaissement. Les articles rendus (retour, remboursement) ne comptent plus comme livrés.
 */
export type DeliveryLine = { orderItemId: number; quantity: number; returnedQuantity: number; saleStatus: "draft" | "partial" | "paid" | "void"; refunded: boolean };

export function isDeliveredSale(line: Pick<DeliveryLine, "saleStatus" | "refunded">) {
  return line.saleStatus === "partial" || line.saleStatus === "paid" || (line.saleStatus === "void" && line.refunded);
}

export function lineProgress(ordered: number, deliveries: DeliveryLine[]) {
  let delivered = 0;
  let preparing = 0;
  for (const line of deliveries) {
    if (line.saleStatus === "draft") preparing += line.quantity;
    else if (isDeliveredSale(line)) delivered += line.quantity - (line.returnedQuantity ?? 0);
  }
  delivered = roundQty(Math.max(0, delivered));
  preparing = roundQty(preparing);
  return { ordered: roundQty(ordered), delivered, preparing, remaining: roundQty(Math.max(0, ordered - delivered - preparing)) };
}

export type OrderState = "to_deliver" | "partially_delivered" | "delivered" | "closed" | "cancelled";
export const ORDER_STATE_LABELS: Record<OrderState, string> = { to_deliver: "À livrer", partially_delivered: "Livrée en partie", delivered: "Livrée", closed: "Soldée", cancelled: "Annulée" };

export function orderState(status: "open" | "closed" | "cancelled", lines: Array<{ ordered: number; delivered: number }>): OrderState {
  if (status === "cancelled") return "cancelled";
  const ordered = lines.reduce((sum, line) => sum + line.ordered, 0);
  const delivered = lines.reduce((sum, line) => sum + Math.min(line.ordered, line.delivered), 0);
  if (ordered > 0 && roundQty(delivered) >= roundQty(ordered)) return "delivered";
  if (status === "closed") return "closed";
  return delivered > 0 ? "partially_delivered" : "to_deliver";
}

export function orderNumber(date: Date, id: number) {
  return `CMD-${date.toISOString().slice(0, 10).replace(/-/g, "")}-${String(id).padStart(4, "0")}`;
}

export function deliveryNoteNumber(date: Date, saleId: number) {
  return `BL-${date.toISOString().slice(0, 10).replace(/-/g, "")}-${String(saleId).padStart(4, "0")}`;
}
