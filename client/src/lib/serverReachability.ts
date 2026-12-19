// Disponibilité réelle du serveur. L'indicateur réseau du navigateur (navigator.onLine)
// peut rester « en ligne » alors que le serveur ne répond pas (3G faible, réseau saturé,
// portail captif) : chaque requête qui échoue sans réponse bascule l'application hors
// connexion, et une sonde vérifie régulièrement le retour du serveur.

export const SERVER_REACHABILITY_EVENT = "stockpilot-server-reachability";
export const SERVER_UNAVAILABLE_MESSAGE = "Le serveur StockPilot est momentanément indisponible. Réessayez dans quelques instants ; vos données locales restent disponibles hors connexion.";

export class ServerUnavailableError extends Error {
  constructor() {
    super(SERVER_UNAVAILABLE_MESSAGE);
    this.name = "ServerUnavailableError";
  }
}

/** Une passerelle d’hébergement peut répondre en HTML alors que tRPC attend du JSON. */
export function isHtmlResponse(response: Response) {
  return response.headers.get("content-type")?.toLowerCase().includes("text/html") === true;
}

function isJsonResponse(response: Response) {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  return contentType.includes("application/json") || contentType.includes("application/transit+json");
}

let reachable = true;
let consecutiveProbeFailures = 0;
// Les accès IPv6 ou certains réseaux mobiles peuvent perdre une sonde isolée
// alors que le navigateur reste connecté. Trois échecs consécutifs évitent de
// basculer trop rapidement toute l'application hors connexion.
const PROBE_FAILURE_THRESHOLD = 3;

export function isServerReachable() { return reachable; }

export function markServerReachable(value: boolean) {
  if (value) consecutiveProbeFailures = 0;
  if (value === reachable) return;
  reachable = value;
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent<boolean>(SERVER_REACHABILITY_EVENT, { detail: value }));
}

export function shouldMarkServerUnreachable(consecutiveFailures: number, browserOnline: boolean) {
  return !browserOnline || consecutiveFailures >= PROBE_FAILURE_THRESHOLD;
}

/** Toute réponse HTTP (même un refus) prouve que le serveur est joignable. */
export async function probeServer(timeoutMs = 10_000): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const input = encodeURIComponent(JSON.stringify({ json: { timestamp: Date.now() } }));
    // Un statut HTTP, même 401/400/500, prouve que le serveur et le réseau répondent.
    const response = await fetch(`/api/trpc/system.health?input=${input}`, { cache: "no-store", credentials: "include", signal: controller.signal });
    if (isHtmlResponse(response) || !isJsonResponse(response)) throw new ServerUnavailableError();
    markServerReachable(true);
    return true;
  } catch {
    consecutiveProbeFailures += 1;
    const browserOnline = typeof navigator === "undefined" || navigator.onLine !== false;
    if (shouldMarkServerUnreachable(consecutiveProbeFailures, browserOnline)) markServerReachable(false);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Délai maximal d'une requête (réseau mobile lent, gros tableau de bord) avant de l'abandonner. */
export const REQUEST_TIMEOUT_MS = 40_000;

let confirming: Promise<boolean> | null = null;
/**
 * Une requête a échoué sans réponse : on ne bascule pas hors connexion sur ce seul échec (coupure brève, requête
 * trop lente). Une sonde rapide décide ; sans réseau du tout, la bascule est immédiate.
 */
export function confirmServerUnreachable(): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) { markServerReachable(false); return Promise.resolve(false); }
  if (!confirming) confirming = probeServer().finally(() => { confirming = null; });
  return confirming;
}

/** Erreur sans réponse du serveur (réseau coupé, délai dépassé) : la requête peut être retentée. */
export function isNetworkFailure(error: unknown) {
  const candidate = error as { data?: unknown; name?: string; message?: string } | null;
  if (!candidate) return false;
  if (candidate.data) return false; // le serveur a répondu (refus, erreur métier) : rien à retenter
  return candidate.name === "TRPCClientError" || candidate.name === "ServerUnavailableError" || candidate.name === "TypeError" || candidate.name === "AbortError" || /fetch|network|aborted|serveur.*indisponible/i.test(candidate.message ?? "");
}

/** fetch des requêtes de l'application : suit la disponibilité du serveur et coupe les requêtes bloquées. */
export async function trackedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), REQUEST_TIMEOUT_MS);
  const signals = [init?.signal, timeout.signal].filter(Boolean) as AbortSignal[];
  const signal = signals.length > 1 && typeof (AbortSignal as any).any === "function" ? (AbortSignal as any).any(signals) : timeout.signal;
  try {
    const response = await fetch(input, { ...(init ?? {}), credentials: "include", signal });
    // Les endpoints tRPC doivent toujours répondre en JSON ; toute autre réponse
    // est généralement une page de maintenance ou de quota de la passerelle.
    if (isHtmlResponse(response) || !isJsonResponse(response)) throw new ServerUnavailableError();
    markServerReachable(true);
    return response;
  } catch (error) {
    // Une annulation demandée par l'application n'est pas une panne réseau ; sinon une sonde confirme la panne.
    if (!(init?.signal?.aborted)) void confirmServerUnreachable();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
