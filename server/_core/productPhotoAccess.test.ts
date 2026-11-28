import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), getDb: vi.fn(), read: vi.fn(), sign: vi.fn() }));
vi.mock("./sdk", () => ({ sdk: { authenticateRequest: mocks.auth } }));
vi.mock("../db", () => ({ getDb: mocks.getDb }));
vi.mock("../storage", () => ({ storageRead: mocks.read, storageGetSignedUrl: mocks.sign, storageDelete: vi.fn() }));
import { registerStorageProxy } from "./storageProxy";
const validKey = "company/41/products/7/thumb_1234abcd.png";
const apiRoute = "/api/product-images/{*key}";
const legacyRoute = "/manus-storage/{*key}";
let attached: boolean;
beforeEach(() => {
  vi.clearAllMocks(); attached = true;
  mocks.auth.mockResolvedValue({ id: 2, companyId: 41, role: "seller", isCron: false });
  mocks.getDb.mockResolvedValue({ select: () => ({ from: () => ({ where: () => ({ limit: async () => attached ? [{ id: 7 }] : [] }) }) }) });
  mocks.read.mockResolvedValue(Buffer.from("synthetic"));
});
async function request(route = apiRoute, key = validKey) {
  const handlers = new Map<string, (req: any, res: any) => Promise<void>>();
  registerStorageProxy({ get: (path: string, fn: any) => { handlers.set(path, fn); } } as any);
  const response: any = { statusCode: 200, headers: {}, body: null };
  response.status = (status: number) => { response.statusCode = status; return response; };
  response.set = (name: unknown, value?: unknown) => { if (typeof name === "string") response.headers[name] = value; else Object.assign(response.headers, name); return response; };
  response.send = (body: unknown) => { response.body = body; return response; };
  response.redirect = vi.fn();
  await handlers.get(route)?.({ params: { key: key.split("/") } }, response);
  return response;
}
describe("relais privé de photos produit", () => {
  it("sert une photo via /api avec contenu raster, sans URL signée publique", async () => {
    const res = await request(); expect(res.statusCode).toBe(200);
    expect(res.headers["Content-Type"]).toBe("image/png");
    expect(res.headers["Cache-Control"]).toBe("private, no-store");
    expect(res.headers["Vary"]).toBe("Cookie, Authorization");
    expect(res.headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(mocks.read).toHaveBeenCalledWith(validKey); expect(mocks.sign).not.toHaveBeenCalled();
  });
  it.each(["admin", "seller", "cashier", "custom"])("autorise le rôle %s du même tenant sans exiger le compte principal", async role => {
    mocks.auth.mockResolvedValueOnce({ id: 17, companyId: 41, role, isCron: false });
    expect((await request()).statusCode).toBe(200);
    expect(mocks.auth).toHaveBeenCalledTimes(1);
    expect(mocks.read).toHaveBeenCalledWith(validKey);
  });
  it("refuse une requête sans session, un cron et une photo d’un autre tenant", async () => {
    mocks.auth.mockRejectedValueOnce(new Error("no session")); expect((await request()).statusCode).toBe(401);
    mocks.auth.mockResolvedValueOnce({ id: -1, companyId: 41, role: "seller", isCron: true }); expect((await request()).statusCode).toBe(403);
    mocks.auth.mockResolvedValueOnce({ id: 2, companyId: 42, role: "admin", isCron: false }); expect((await request()).statusCode).toBe(403);
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it("refuse une ancienne photo détachée même si les octets existent encore sur Forge", async () => {
    attached = false; expect((await request()).statusCode).toBe(404); expect(mocks.read).not.toHaveBeenCalled();
  });
  it("ne renvoie aucune URL signée pour une clé produit ambiguë ou non conforme", async () => {
    expect((await request(apiRoute, "company/41/products/7/thumb.png")).statusCode).toBe(404);
    expect(mocks.sign).not.toHaveBeenCalled(); expect(mocks.read).not.toHaveBeenCalled();
  });
  it("conserve le relais sécurisé historique quand Express reçoit la route", async () => {
    expect((await request(legacyRoute)).statusCode).toBe(200);
    expect(mocks.read).toHaveBeenCalledWith(validKey);
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.auth).toHaveBeenCalledTimes(1);
  });
});
