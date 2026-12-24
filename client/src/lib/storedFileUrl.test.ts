import { describe, expect, it } from "vitest";
import { storedFileUrl } from "./storedFileUrl";

describe("storedFileUrl", () => {
  it("passe le logo, la signature et les justificatifs par le relais API", () => {
    expect(storedFileUrl("/manus-storage/company/2/logo_1297e116.png")).toBe("/api/files/company/2/logo_1297e116.png");
    expect(storedFileUrl("/manus-storage/company/2/expenses/a1b2.pdf")).toBe("/api/files/company/2/expenses/a1b2.pdf");
  });
  it("garde le relais dédié des photos produit", () => {
    expect(storedFileUrl("/manus-storage/company/2/products/9/image_0a1b2c3d.webp")).toBe("/api/product-images/company/2/products/9/image_0a1b2c3d.webp");
  });
  it("laisse les autres adresses intactes", () => {
    expect(storedFileUrl(null)).toBeNull();
    expect(storedFileUrl("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
    expect(storedFileUrl("https://exemple.test/logo.png")).toBe("https://exemple.test/logo.png");
  });
});
