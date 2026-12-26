import { trpc } from "@/lib/trpc";
import type { PlanModuleId } from "@shared/plans";

/** Offre appliquée à l'entreprise (essai, payante, Gratuit, ou accès complet historique). */
export function usePlan(enabled = true) {
  const query = trpc.subscriptionBilling.status.useQuery(undefined, { enabled, staleTime: 60_000, retry: false, refetchOnWindowFocus: false });
  const plan = query.data ?? null;
  const allows = (module: PlanModuleId) => !plan || plan.modules === null || plan.modules.includes(module);
  return { plan, allows, isLoading: query.isLoading };
}

export const daysUntil = (value: string | Date | null | undefined) => value ? Math.max(0, Math.ceil((new Date(value).getTime() - Date.now()) / 86_400_000)) : null;
