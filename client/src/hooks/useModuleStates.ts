import { trpc } from "@/lib/trpc";
import type { OptionalProductType } from "@shared/productTypes";

/** État (activé ou non) de chaque module de l’entreprise, pour la page Modules et l’index des Paramètres. */
export function useModuleStates(enabled = true) {
  const opts = { enabled, staleTime: 30_000 } as const;
  const productTypes = trpc.productTypes.get.useQuery(undefined, opts);
  const regulated = trpc.authorizations.settings.useQuery(undefined, opts);
  const containers = trpc.containers.settings.useQuery(undefined, opts);
  const production = trpc.production.settings.useQuery(undefined, opts);
  const orders = trpc.customerOrders.settings.useQuery(undefined, opts);
  const runs = trpc.deliveryRuns.settings.useQuery(undefined, opts);
  const credit = trpc.customerCredit.settings.useQuery(undefined, opts);
  const reminders = trpc.customerReminders.settings.useQuery(undefined, { ...opts, retry: false });
  const promotions = trpc.promotions.settings.useQuery(undefined, opts);
  const portal = trpc.customerPortal.settings.useQuery(undefined, opts);
  const vouchers = trpc.changeVouchers.settings.useQuery(undefined, opts);
  const attendance = trpc.attendance.settings.useQuery(undefined, opts);
  const contracts = trpc.staffContracts.settings.useQuery(undefined, opts);
  const type = (value: OptionalProductType) => Boolean(productTypes.data?.enabled.includes(value));
  const ready = [productTypes, regulated, containers, production, orders, runs, credit, reminders, promotions, portal, vouchers, attendance, contracts].every(query => query.data !== undefined);
  return {
    ready,
    states: {
      lot: type("lot"), serial: type("serial"), service: type("service"), variants: Boolean(productTypes.data?.variantsEnabled),
      regulated: Boolean(regulated.data?.enabled), containers: Boolean(containers.data?.enabled), production: Boolean(production.data?.enabled),
      orders: Boolean(orders.data?.enabled), runs: Boolean(runs.data?.enabled),
      credit: Boolean(credit.data?.enabled), reminders: Boolean(reminders.data?.enabled), portal: Boolean(portal.data?.enabled),
      promotions: Boolean(promotions.data?.promotionsEnabled), loyalty: Boolean(promotions.data?.loyalty.enabled), vouchers: Boolean(vouchers.data?.enabled), attendance: Boolean(attendance.data?.enabled), contracts: Boolean(contracts.data?.enabled),
    },
    data: { productTypes: productTypes.data, credit: credit.data, promotions: promotions.data, vouchers: vouchers.data, attendance: attendance.data, contracts: contracts.data },
  };
}
export type ModuleId = keyof ReturnType<typeof useModuleStates>["states"];
