/**
 * En-têtes de cache des fichiers de l’application (réseau mobile lent) :
 * - fichiers versionnés (/assets/…-HASH.js|css…) : gardés un an, jamais revalidés (le nom change à chaque version) ;
 * - page, service worker et manifeste : toujours revalidés, pour recevoir les mises à jour sans délai ;
 * - autres fichiers publics (icônes…) : un jour.
 */
export function staticCacheControl(filePath: string) {
  const normalized = filePath.replace(/\\/g, "/");
  const name = normalized.split("/").pop() ?? "";
  if (/(^|\/)(index\.html|sw\.js|manifest\.webmanifest|registerSW\.js)$/.test(normalized) || /^workbox-.*\.js$/.test(name)) return "no-cache";
  if (/\/assets\//.test(normalized) && /-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/.test(name)) return "public, max-age=31536000, immutable";
  return "public, max-age=86400";
}

/** Réponses à ne jamais compresser : flux continus (le client doit les recevoir au fil de l’eau). */
export function shouldSkipCompression(contentType: string | number | string[] | undefined) {
  return typeof contentType === "string" && contentType.includes("text/event-stream");
}
