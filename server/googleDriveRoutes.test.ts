import { afterEach, describe, expect, it } from "vitest";
import { redirectUri } from "./googleDriveRoutes";

const request = (headers: Record<string, string>, protocol = "http") => ({ protocol, get: (name: string) => headers[name.toLowerCase()] }) as any;

describe("adresse de retour Google Drive", () => {
  afterEach(() => { delete process.env.PUBLIC_APP_URL; });
  it("utilise l'adresse publique configurée", () => {
    process.env.PUBLIC_APP_URL = "https://app.exemple.com/";
    expect(redirectUri(request({ host: "interne:3000" }))).toBe("https://app.exemple.com/api/integrations/google-drive/callback");
  });
  it("garde le HTTPS du proxy de l'hébergeur", () => {
    expect(redirectUri(request({ host: "app.exemple.com", "x-forwarded-proto": "https" }))).toBe("https://app.exemple.com/api/integrations/google-drive/callback");
  });
});
