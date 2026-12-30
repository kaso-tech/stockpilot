/**
 * Grille commerciale : offres, prix (en FCFA, sans centimes, comme les offres de la plateforme), limites et modules.
 * Une nouvelle entreprise commence en essai Pro ; à la fin de l'essai ou d'un abonnement non renouvelé elle redescend
 * en Gratuit, sans perte de données.
 */
export const PLAN_MODULE_IDS = ["lot", "serial", "service", "variants", "regulated", "containers", "production", "orders", "runs", "credit", "reminders", "portal", "promotions", "loyalty", "vouchers", "attendance", "contracts"] as const;
export type PlanModuleId = (typeof PLAN_MODULE_IDS)[number];
export type PlanCode = "gratuit" | "essentiel" | "pro" | "entreprise" | "pharmacie";
export type PlanLimits = { users?: number; products?: number; warehouses?: number; creditCustomers?: number };

export const FREE_PLAN_CODE: PlanCode = "gratuit";
export const TRIAL_PLAN_CODE: PlanCode = "pro";
export const TRIAL_DAYS = 30;
/** Places de l'offre Fondateur : prix bloqué tant que l'abonnement est renouvelé. */
export const FOUNDER_SLOTS = 100;
/** Nom affiché dans la mention obligatoire de l'offre Gratuit. */
export const PRODUCT_BRAND = "KasoCaisse";

export type PlanDefinition = {
  code: PlanCode; name: string; tagline: string; sortOrder: number;
  monthlyXof: number; annualXof: number; founderMonthlyXof: number; founderAnnualXof: number;
  limits: PlanLimits; modules: readonly PlanModuleId[]; branding: boolean; support: string; highlights: string[];
};

const BASIC: PlanModuleId[] = ["service", "variants", "credit", "vouchers"];
const ESSENTIAL: PlanModuleId[] = [...BASIC, "lot", "serial", "reminders", "attendance", "contracts"];
const PRO: PlanModuleId[] = [...ESSENTIAL, "orders", "portal", "promotions", "loyalty"];

export const PLAN_CATALOG: PlanDefinition[] = [
  { code: "gratuit", name: "Gratuit", tagline: "Pour la petite boutique qui démarre.", sortOrder: 10, monthlyXof: 0, annualXof: 0, founderMonthlyXof: 0, founderAnnualXof: 0,
    limits: { users: 1, products: 100, warehouses: 1, creditCustomers: 10 }, modules: BASIC, branding: true, support: "Tutoriels et groupe d’entraide",
    highlights: ["Caisse, tickets et factures", "Stock et rapport du jour", "100 produits, 1 utilisateur", "10 clients à crédit"] },
  { code: "essentiel", name: "Essentiel", tagline: "Pour la boutique qui embauche ou vend à crédit.", sortOrder: 20, monthlyXof: 3000, annualXof: 30000, founderMonthlyXof: 2000, founderAnnualXof: 20000,
    limits: { users: 3, warehouses: 1 }, modules: ESSENTIAL, branding: false, support: "Assistance WhatsApp",
    highlights: ["Produits et clients à crédit illimités", "3 utilisateurs", "Relances de paiement", "Lots, péremption et numéros de série"] },
  { code: "pro", name: "Pro", tagline: "Pour le commerce établi, sur plusieurs points de vente.", sortOrder: 30, monthlyXof: 7500, annualXof: 75000, founderMonthlyXof: 5000, founderAnnualXof: 50000,
    limits: { users: 8, warehouses: 3 }, modules: PRO, branding: false, support: "Assistance prioritaire",
    highlights: ["3 boutiques ou dépôts, 8 utilisateurs", "Commandes clients", "Portail client", "Promotions et fidélité"] },
  { code: "entreprise", name: "Entreprise", tagline: "Pour le grossiste et le distributeur.", sortOrder: 40, monthlyXof: 15000, annualXof: 150000, founderMonthlyXof: 10000, founderAnnualXof: 100000,
    limits: {}, modules: PLAN_MODULE_IDS, branding: false, support: "Assistance dédiée",
    highlights: ["Boutiques, dépôts et utilisateurs illimités", "Tournées de livraison", "Recettes et production", "Emballages consignés, produits réglementés"] },
  { code: "pharmacie", name: "Pharmacie", tagline: "Pour l’officine et le dépôt pharmaceutique.", sortOrder: 50, monthlyXof: 15000, annualXof: 150000, founderMonthlyXof: 10000, founderAnnualXof: 100000,
    limits: { users: 10, warehouses: 3 }, modules: [...PRO, "regulated"], branding: false, support: "Assistance dédiée",
    highlights: ["Produits réglementés et registre", "Lots et péremption", "3 points de vente, 10 utilisateurs", "Tout le contenu Pro"] },
];

export const planDefinition = (code: string | null | undefined) => PLAN_CATALOG.find(plan => plan.code === code) ?? null;

/** Plus petite offre qui contient le module : pour dire « Disponible avec l'offre Pro ». */
export function cheapestPlanFor(module: PlanModuleId) {
  return PLAN_CATALOG.filter(plan => plan.monthlyXof > 0 && plan.modules.includes(module)).sort((a, b) => a.monthlyXof - b.monthlyXof)[0] ?? null;
}

export const PLAN_MODULE_LABELS: Record<PlanModuleId, string> = {
  lot: "Lots et péremption", serial: "Numéros de série", service: "Services", variants: "Produits à variantes", regulated: "Produits réglementés",
  containers: "Emballages consignés", production: "Recettes et production", orders: "Commandes clients", runs: "Tournées de livraison",
  credit: "Crédit clients", reminders: "Relances de paiement", portal: "Portail client", promotions: "Promotions", loyalty: "Fidélité", vouchers: "Avoirs de monnaie", attendance: "Pointage des agents", contracts: "Contrats de l’équipe",
};

export type PlanState = "legacy" | "trial" | "active" | "grace" | "free" | "manual";

/** Offre réellement appliquée aujourd'hui, à partir de la souscription enregistrée. */
export function resolvePlanState(subscription: { status: string; planId: number | null; trialEndsAt: Date | null; currentPeriodEndsAt: Date | null; graceEndsAt: Date | null } | null | undefined, now = new Date()): { state: PlanState; usesStoredPlan: boolean } {
  // Entreprises créées avant la grille : aucune limite tant que la plateforme ne leur attribue pas d'offre.
  if (!subscription || (subscription.status === "manual" && !subscription.planId)) return { state: "legacy", usesStoredPlan: false };
  if (subscription.status === "manual") return { state: "manual", usesStoredPlan: true };
  if (subscription.status === "trial") return subscription.trialEndsAt && subscription.trialEndsAt > now ? { state: "trial", usesStoredPlan: true } : { state: "free", usesStoredPlan: false };
  if (subscription.status === "active" || subscription.status === "past_due") {
    if (subscription.currentPeriodEndsAt && subscription.currentPeriodEndsAt > now) return { state: "active", usesStoredPlan: true };
    if (subscription.graceEndsAt && subscription.graceEndsAt > now) return { state: "grace", usesStoredPlan: true };
  }
  return { state: "free", usesStoredPlan: false };
}
