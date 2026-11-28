import type { Express, Request, Response } from "express";
import { and, eq } from "drizzle-orm";
import { products } from "../../drizzle/schema";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { storageGetSignedUrl, storageRead } from "../storage";
import { parseProductImageKey } from "../productImages";
import { sdk } from "./sdk";

export function canReadCompanyStorageKey(key: string, companyId: number): boolean {
  const expectedPrefix = `company/${companyId}/`;
  if (!key.startsWith(expectedPrefix)) return false;
  return key.split("/").every(segment => segment.length > 0 && segment !== "." && segment !== "..");
}

/** Une photo n'est lisible que si son URL exacte figure sur le produit du même tenant. */
export async function isAttachedProductImage(key: string, companyId: number): Promise<boolean> {
  const parsed = parseProductImageKey(key);
  if (!parsed || parsed.companyId !== companyId) return false;
  const db = await getDb();
  if (!db) return false;
  const column = parsed.variant === "image" ? products.imageUrl : products.imageThumbUrl;
  const expectedUrl = `/manus-storage/${key}`;
  const rows = await db.select({ id: products.id }).from(products).where(and(
    eq(products.id, parsed.productId),
    companyScope(products.companyId, companyId),
    eq(column, expectedUrl),
  )).limit(1);
  return rows.length > 0;
}

const IMAGE_TYPES: Record<string, string> = { webp: "image/webp", jpg: "image/jpeg", png: "image/png" };
function requestedKey(req: Request): string | null {
  const rawKey = (req.params as Record<string, string | string[]>).key;
  const key = Array.isArray(rawKey) ? rawKey.join("/") : rawKey;
  return key && parseProductImageKey(key) ? key : null;
}

/**
 * La plateforme réserve /manus-storage/* et peut renvoyer une redirection signée
 * avant d'atteindre Express. Les photos produit utilisent donc aussi ce chemin API
 * dont la session et la portée tenant sont vérifiées par l'application.
 */
async function servePrivateProductImage(req: Request, res: Response, authenticatedUser?: Awaited<ReturnType<typeof sdk.authenticateRequest>>) {
  const key = requestedKey(req);
  if (!key) {
    res.set("Cache-Control", "no-store").status(404).send("Not found");
    return;
  }

  let user = authenticatedUser;
  if (!user) {
    try {
      user = await sdk.authenticateRequest(req);
    } catch {
      res.set("Cache-Control", "no-store").status(401).send("Authentication required");
      return;
    }
  }

  const parsed = parseProductImageKey(key)!;
  if (user.isCron || parsed.companyId !== user.companyId || !canReadCompanyStorageKey(key, user.companyId)) {
    res.set("Cache-Control", "no-store").status(403).send("File access denied");
    return;
  }

  try {
    if (!(await isAttachedProductImage(key, user.companyId))) {
      res.set("Cache-Control", "no-store").status(404).send("Not found");
      return;
    }
    const body = await storageRead(key);
    res.set({
      "Content-Type": IMAGE_TYPES[parsed.extension],
      "Cache-Control": "private, no-store",
      "Vary": "Cookie, Authorization",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
    res.send(body);
  } catch {
    res.set("Cache-Control", "no-store").status(404).send("Not found");
  }
}

export function registerStorageProxy(app: Express) {
  // Endpoint non intercepté par le stockage public du domaine Manus.
  app.get("/api/product-images/{*key}", (req, res) => servePrivateProductImage(req, res));

  // Relais historique conservé pour les navigateurs/clients déjà à jour avec le
  // domaine direct. Le domaine publié peut toutefois intercepter ce préfixe.
  app.get("/manus-storage/{*key}", async (req, res) => {
    const rawKey = (req.params as Record<string, string | string[]>).key;
    const key = Array.isArray(rawKey) ? rawKey.join("/") : rawKey;
    if (!key) {
      res.status(400).send("Missing storage key");
      return;
    }
    let user;
    try {
      user = await sdk.authenticateRequest(req);
    } catch {
      res.status(401).send("Authentication required");
      return;
    }
    if (user.isCron || !canReadCompanyStorageKey(key, user.companyId)) {
      res.status(403).send("File access denied");
      return;
    }
    const image = parseProductImageKey(key);
    if (/^company\/\d+\/products\//.test(key) && !image) {
      res.status(404).set("Cache-Control", "no-store").send("Not found");
      return;
    }
    if (image) {
      await servePrivateProductImage(req, res, user);
      return;
    }
    try {
      const url = await storageGetSignedUrl(key);
      res.set("Cache-Control", "no-store");
      res.redirect(307, url);
    } catch {
      console.error("[StorageProxy] storage signing failed");
      res.status(502).send("Storage proxy error");
    }
  });
}
