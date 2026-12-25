import { describe, expect, it } from "vitest";
import { deliveryNoteNumber, lineProgress, orderNumber, orderState } from "./customerOrders";

describe("commandes clients", () => {
  it("suit livré, en préparation et reste", () => {
    expect(lineProgress(10, [])).toEqual({ ordered: 10, delivered: 0, preparing: 0, remaining: 10 });
    expect(lineProgress(10, [
      { orderItemId: 1, quantity: 4, returnedQuantity: 0, saleStatus: "paid", refunded: false },
      { orderItemId: 1, quantity: 3, returnedQuantity: 0, saleStatus: "draft", refunded: false },
      { orderItemId: 1, quantity: 2, returnedQuantity: 0, saleStatus: "void", refunded: false },
    ])).toEqual({ ordered: 10, delivered: 4, preparing: 3, remaining: 3 });
    // Retour d'un article livré : il reste à livrer ; facture remboursée : rien de livré.
    expect(lineProgress(10, [{ orderItemId: 1, quantity: 4, returnedQuantity: 1, saleStatus: "partial", refunded: false }]).remaining).toBe(7);
    expect(lineProgress(10, [{ orderItemId: 1, quantity: 4, returnedQuantity: 4, saleStatus: "void", refunded: true }]).delivered).toBe(0);
    expect(lineProgress(2.5, [{ orderItemId: 1, quantity: 1.2, returnedQuantity: 0, saleStatus: "paid", refunded: false }]).remaining).toBe(1.3);
  });
  it("donne l'état de la commande", () => {
    expect(orderState("open", [{ ordered: 10, delivered: 0 }])).toBe("to_deliver");
    expect(orderState("open", [{ ordered: 10, delivered: 4 }, { ordered: 5, delivered: 0 }])).toBe("partially_delivered");
    expect(orderState("open", [{ ordered: 10, delivered: 10 }, { ordered: 5, delivered: 6 }])).toBe("delivered");
    expect(orderState("closed", [{ ordered: 10, delivered: 4 }])).toBe("closed");
    expect(orderState("cancelled", [{ ordered: 10, delivered: 0 }])).toBe("cancelled");
  });
  it("numérote commandes et bons de livraison", () => {
    expect(orderNumber(new Date("2026-12-25T10:00:00Z"), 7)).toBe("CMD-20261225-0007");
    expect(deliveryNoteNumber(new Date("2026-12-25T10:00:00Z"), 1234)).toBe("BL-20261225-1234");
  });
});
