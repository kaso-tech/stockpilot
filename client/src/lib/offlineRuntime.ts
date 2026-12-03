import { QueryClient, type DefaultOptions } from "@tanstack/react-query";
import { isNetworkFailure } from "./serverReachability";

/**
 * Règles globales pour une application offline-first : les données locales restent
 * visibles et un changement de focus ne déclenche pas de trafic ni de remount.
 */
export const offlineFirstQueryDefaults = {
  staleTime: 60_000,
  gcTime: 1000 * 60 * 60 * 24,
  // Coupure brève ou délai dépassé : deux nouvelles tentatives ; une erreur renvoyée par le serveur n’est pas retentée.
  retry: (failureCount: number, error: unknown) => failureCount < 2 && isNetworkFailure(error),
  retryDelay: (attempt: number) => 2000 * (attempt + 1),
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  refetchInterval: false,
  refetchIntervalInBackground: false,
  networkMode: "offlineFirst",
} satisfies NonNullable<DefaultOptions["queries"]>;

export const PWA_UPDATE_EVENT = "stockpilot-pwa-update";
export type PwaUpdateActivation = () => void | Promise<void>;
let pendingPwaUpdateActivation: PwaUpdateActivation | null = null;

export function createOfflineFirstQueryClient() {
  return new QueryClient({ defaultOptions: { queries: offlineFirstQueryDefaults } });
}

/** En développement, le service worker reste désactivé sauf demande explicite. */
export function shouldRegisterServiceWorker(isProduction: boolean, isDevelopmentPwaEnabled: boolean) {
  return isProduction || isDevelopmentPwaEnabled;
}

/** Seul un vrai changement entreprise-utilisateur-entrepôt autorise une purge mémoire. */
export function shouldClearOfflineQueryMemory(previousScopeKey: string | null, nextScopeKey: string | null) {
  return previousScopeKey !== null && previousScopeKey !== nextScopeKey;
}

/** Une mise à jour doit toujours être validée par l'utilisateur actif. */
export function announcePwaUpdateAvailable(activate: PwaUpdateActivation) {
  pendingPwaUpdateActivation = activate;
  if (typeof window === "undefined" || typeof CustomEvent === "undefined") return;
  window.dispatchEvent(new CustomEvent<PwaUpdateActivation>(PWA_UPDATE_EVENT, { detail: activate }));
}

/** Récupère une mise à jour détectée avant le montage de la notification React. */
export function takePendingPwaUpdate(): PwaUpdateActivation | null {
  const activation = pendingPwaUpdateActivation;
  pendingPwaUpdateActivation = null;
  return activation;
}
