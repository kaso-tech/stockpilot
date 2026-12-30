import { describe, expect, it } from "vitest";
import { saleIdFromTicketQr, ticketQrValue } from "./posTicketStub";

describe("QR code du bon de caisse", () => {
  it("retrouve le ticket à partir du QR code imprimé", () => {
    expect(saleIdFromTicketQr(ticketQrValue(182))).toBe(182);
    expect(saleIdFromTicketQr(" KASOCAISSE-TICKET:7 ")).toBe(7);
    // Bons imprimés avant le changement de nom.
    expect(saleIdFromTicketQr("STOCKPILOT-TICKET:9")).toBe(9);
  });
  it("ignore un code-barres produit ou un QR étranger", () => {
    expect(saleIdFromTicketQr("RIZ-25")).toBeNull();
    expect(saleIdFromTicketQr("KASOCAISSE-TICKET:abc")).toBeNull();
    expect(saleIdFromTicketQr("KASOCAISSE-TICKET:-3")).toBeNull();
  });
});
