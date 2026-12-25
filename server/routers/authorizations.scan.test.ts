import { describe, expect, it } from "vitest";
import { isAuthorizationScanUrl } from "./authorizations";

describe("scan des documents réglementés", () => {
  it("n'accepte que les scans envoyés pour l'entreprise", () => {
    expect(isAuthorizationScanUrl("/manus-storage/company/4/authorizations/9f2c1ab3_1a2b3c4d.jpg", 4)).toBe(true);
    expect(isAuthorizationScanUrl("/manus-storage/company/4/authorizations/9f2c1ab3.pdf", 4)).toBe(true);
    expect(isAuthorizationScanUrl("/manus-storage/company/5/authorizations/9f2c1ab3.jpg", 4)).toBe(false);
    expect(isAuthorizationScanUrl("/manus-storage/company/4/backups/archive.pdf", 4)).toBe(false);
    expect(isAuthorizationScanUrl("/manus-storage/company/4/authorizations/../backups/x.pdf", 4)).toBe(false);
    expect(isAuthorizationScanUrl("https://exemple.com/carte.jpg", 4)).toBe(false);
    expect(isAuthorizationScanUrl("/manus-storage/company/4/authorizations/x.svg", null)).toBe(false);
  });
});
