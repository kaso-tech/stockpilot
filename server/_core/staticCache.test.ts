import { describe, expect, it } from "vitest";
import { shouldSkipCompression, staticCacheControl } from "./staticCache";

describe("staticCacheControl", () => {
  it("garde un an les fichiers versionnés", () => {
    expect(staticCacheControl("/app/dist/public/assets/index-BQv21qM_.js")).toBe("public, max-age=31536000, immutable");
    expect(staticCacheControl("C:\\app\\public\\assets\\index-Byd2ICH7.css")).toBe("public, max-age=31536000, immutable");
  });
  it("revalide toujours la page, le service worker et le manifeste", () => {
    expect(staticCacheControl("/app/public/index.html")).toBe("no-cache");
    expect(staticCacheControl("/app/public/sw.js")).toBe("no-cache");
    expect(staticCacheControl("/app/public/workbox-2fbc6a65.js")).toBe("no-cache");
    expect(staticCacheControl("/app/public/manifest.webmanifest")).toBe("no-cache");
  });
  it("garde un jour les autres fichiers publics", () => {
    expect(staticCacheControl("/app/public/icons/favicon-32.png")).toBe("public, max-age=86400");
  });
});
describe("shouldSkipCompression", () => {
  it("ne compresse pas les flux continus", () => {
    expect(shouldSkipCompression("text/event-stream; charset=utf-8")).toBe(true);
    expect(shouldSkipCompression("application/json")).toBe(false);
  });
});
