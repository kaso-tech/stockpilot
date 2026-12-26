import { describe, expect, it } from "vitest";
import { cheapestPlanFor, PLAN_CATALOG, resolvePlanState } from "@shared/plans";
import { checkoutPrice } from "./routers/subscriptionBilling";
import { moduleAllowed, parseLimits, parseModules, usersToKeep } from "./subscriptionPlan";

const now = new Date("2027-01-15T10:00:00Z");
const later = new Date("2027-02-01T00:00:00Z");
const earlier = new Date("2027-01-01T00:00:00Z");
const sub = (patch: Record<string, unknown>) => ({ status: "trial", planId: 3, trialEndsAt: null, currentPeriodEndsAt: null, graceEndsAt: null, ...patch }) as any;

describe("grille d’offres", () => {
  it("garde l’accès complet des entreprises créées avant la grille", () => {
    expect(resolvePlanState(null, now).state).toBe("legacy");
    expect(resolvePlanState(sub({ status: "manual", planId: null }), now).state).toBe("legacy");
  });
  it("passe de l’essai à Gratuit à la date de fin, sans blocage", () => {
    expect(resolvePlanState(sub({ trialEndsAt: later }), now)).toEqual({ state: "trial", usesStoredPlan: true });
    expect(resolvePlanState(sub({ trialEndsAt: earlier }), now)).toEqual({ state: "free", usesStoredPlan: false });
  });
  it("laisse un délai de grâce après l’échéance, puis Gratuit", () => {
    expect(resolvePlanState(sub({ status: "active", currentPeriodEndsAt: later }), now).state).toBe("active");
    expect(resolvePlanState(sub({ status: "active", currentPeriodEndsAt: earlier, graceEndsAt: later }), now).state).toBe("grace");
    expect(resolvePlanState(sub({ status: "active", currentPeriodEndsAt: earlier, graceEndsAt: earlier }), now).state).toBe("free");
    expect(resolvePlanState(sub({ status: "cancelled" }), now).state).toBe("free");
  });
  it("applique le prix Fondateur et le prix annuel", () => {
    const pro = { priceCents: 7500, annualPriceXof: 75000, founderPriceXof: 5000, founderAnnualPriceXof: 50000 };
    expect(checkoutPrice(pro, "monthly", false)).toEqual({ amount: 7500, founder: false });
    expect(checkoutPrice(pro, "monthly", true)).toEqual({ amount: 5000, founder: true });
    expect(checkoutPrice(pro, "annual", true)).toEqual({ amount: 50000, founder: true });
    expect(checkoutPrice({ ...pro, founderAnnualPriceXof: 0 }, "annual", true)).toEqual({ amount: 75000, founder: false });
  });
  it("lit limites et modules, et indique l’offre minimale d’un module", () => {
    expect(parseLimits('{"users":1,"creditCustomers":10,"foo":3}')).toEqual({ users: 1, creditCustomers: 10 });
    expect(parseModules(null)).toBeNull();
    expect(parseModules('["credit","inconnu"]')).toEqual(["credit"]);
    expect(moduleAllowed({ modules: ["credit"] }, "portal")).toBe(false);
    expect(moduleAllowed({ modules: null }, "portal")).toBe(true);
    expect(cheapestPlanFor("portal")?.code).toBe("pro");
    expect(cheapestPlanFor("reminders")?.code).toBe("essentiel");
    expect(cheapestPlanFor("runs")?.code).toBe("entreprise");
  });
  it("chaque offre payante est moins chère à l’année et au prix Fondateur", () => {
    for (const plan of PLAN_CATALOG.filter(item => item.monthlyXof > 0)) {
      expect(plan.annualXof).toBe(plan.monthlyXof * 10);
      expect(plan.founderMonthlyXof).toBeLessThan(plan.monthlyXof);
    }
  });
  it("garde le propriétaire, puis les administrateurs, puis les plus récemment connectés", () => {
    const rows = [
      { id: 1, role: "seller", lastSignedIn: new Date("2027-01-14") },
      { id: 2, role: "admin", lastSignedIn: new Date("2026-12-01") },
      { id: 3, role: "seller", lastSignedIn: new Date("2027-01-10") },
      { id: 4, role: "admin", lastSignedIn: new Date("2026-11-01") },
    ];
    expect([...usersToKeep(rows, 4, 1)]).toEqual([4]);
    expect([...usersToKeep(rows, 4, 3)]).toEqual([4, 2, 1]);
    expect(usersToKeep(rows, null, 0).size).toBe(1);
  });
});
