import { describe, expect, it } from "vitest";
import { announcePwaUpdateAvailable, createOfflineFirstQueryClient, offlineFirstQueryDefaults, shouldClearOfflineQueryMemory, shouldRegisterServiceWorker, takePendingPwaUpdate } from "./offlineRuntime";
import { isHtmlResponse, SERVER_UNAVAILABLE_MESSAGE, ServerUnavailableError, shouldMarkServerUnreachable } from "./serverReachability";

describe("politique runtime offline-first", () => {
  it("désactive les revalidations automatiques susceptibles de perturber une session hors connexion", () => {
    const queryClient = createOfflineFirstQueryClient();
    const defaults = queryClient.getDefaultOptions().queries;

    expect(defaults).toMatchObject({
      staleTime: 60_000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchInterval: false,
      refetchIntervalInBackground: false,
      networkMode: "offlineFirst",
    });
    expect(offlineFirstQueryDefaults.gcTime).toBeGreaterThanOrEqual(1000 * 60 * 60);
  });

  it("retente deux fois une coupure réseau, jamais une erreur renvoyée par le serveur", () => {
    const retry = offlineFirstQueryDefaults.retry;
    const network = Object.assign(new Error("Failed to fetch"), { name: "TRPCClientError" });
    const refused = Object.assign(new Error("Accès refusé"), { name: "TRPCClientError", data: { httpStatus: 403 } });
    expect(retry(0, network)).toBe(true);
    expect(retry(1, network)).toBe(true);
    expect(retry(2, network)).toBe(false);
    expect(retry(0, refused)).toBe(false);
  });

  it("n’enregistre pas le service worker dans la prévisualisation de développement par défaut", () => {
    expect(shouldRegisterServiceWorker(false, false)).toBe(false);
    expect(shouldRegisterServiceWorker(false, true)).toBe(true);
    expect(shouldRegisterServiceWorker(true, false)).toBe(true);
  });

	it("ne purge le cache local que lorsqu’entreprise, utilisateur ou entrepôt change réellement", () => {
		const activeScope = "company:1:user:4:warehouse:9";
		expect(shouldClearOfflineQueryMemory(null, activeScope)).toBe(false);
		expect(shouldClearOfflineQueryMemory(activeScope, activeScope)).toBe(false);
		expect(shouldClearOfflineQueryMemory(activeScope, "company:1:user:4:warehouse:10")).toBe(true);
		expect(shouldClearOfflineQueryMemory(activeScope, null)).toBe(true);
	});

	it("conserve une mise à jour détectée avant le montage de la notification", () => {
		const activate = () => undefined;
		announcePwaUpdateAvailable(activate);
		expect(takePendingPwaUpdate()).toBe(activate);
		expect(takePendingPwaUpdate()).toBeNull();
	});

		it("n’affiche pas hors connexion après un seul échec réseau intermittent", () => {
			expect(shouldMarkServerUnreachable(1, true)).toBe(false);
			expect(shouldMarkServerUnreachable(2, true)).toBe(false);
			expect(shouldMarkServerUnreachable(3, true)).toBe(true);
			expect(shouldMarkServerUnreachable(1, false)).toBe(true);
		});

	it("transforme une page HTML de passerelle en erreur serveur compréhensible", () => {
		const response = new Response("<!DOCTYPE html><html><body>Service unavailable</body></html>", { headers: { "content-type": "text/html; charset=utf-8" } });
		expect(isHtmlResponse(response)).toBe(true);
		const error = new ServerUnavailableError();
		expect(error.name).toBe("ServerUnavailableError");
		expect(error.message).toBe(SERVER_UNAVAILABLE_MESSAGE);
	});
});
