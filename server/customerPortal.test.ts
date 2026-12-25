import { describe, expect, it } from "vitest";
import { hashPortalToken } from "./routers/customerPortal";

describe("portail client", () => {
  it("ne conserve qu’une empreinte du jeton, stable et différente du jeton", () => {
    const token = "a".repeat(43);
    expect(hashPortalToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashPortalToken(token)).toBe(hashPortalToken(token));
    expect(hashPortalToken(token)).not.toContain(token);
    expect(hashPortalToken(`${"a".repeat(42)}b`)).not.toBe(hashPortalToken(token));
  });
});
