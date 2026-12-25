/**
 * Promotions appliquées d'office aux lignes de vente, et règles des points de fidélité.
 * Ce module est partagé : la caisse et la facture affichent exactement ce que le serveur appliquera.
 */
export type PromotionKind = "percent" | "amount" | "bundle";
export type PromotionRule = {
  id: number; name: string; kind: PromotionKind; value: number; minQuantity: number;
  buyQuantity: number | null; freeQuantity: number | null;
  scope: "all" | "category" | "products"; category: string | null; productIds: number[];
  channel: "all" | "pos" | "invoice"; customerType: "all" | "ordinary" | "wholesale";
  startDate: string; endDate: string | null; active: boolean;
};
export type PromotionLine = {
  productId: number; category: string;
  /** Quantité en unités de base. */
  quantity: number;
  /** Montant de la ligne avant remise. */
  lineSubtotalCents: number;
  channel: "pos" | "invoice" | "quote";
  customerType: "ordinary" | "wholesale";
  today: string;
};
export type AppliedPromotion = { promotionId: number; label: string; discountCents: number };

export const PROMOTION_KIND_LABELS: Record<PromotionKind, string> = { percent: "Pourcentage", amount: "Montant par unité", bundle: "Lot (X achetés + Y offerts)" };

export function promotionRunning(rule: Pick<PromotionRule, "active" | "startDate" | "endDate">, today: string) {
  return rule.active && rule.startDate <= today && (!rule.endDate || rule.endDate >= today);
}

function applies(rule: PromotionRule, line: PromotionLine) {
  if (!promotionRunning(rule, line.today)) return false;
  const channel = line.channel === "pos" ? "pos" : "invoice";
  if (rule.channel !== "all" && rule.channel !== channel) return false;
  if (rule.customerType !== "all" && rule.customerType !== line.customerType) return false;
  if (rule.scope === "category" && (rule.category ?? "").trim().toLowerCase() !== line.category.trim().toLowerCase()) return false;
  if (rule.scope === "products" && !rule.productIds.includes(line.productId)) return false;
  return line.quantity > 0 && line.quantity + 1e-9 >= Number(rule.minQuantity || 0);
}

/** Remise d'une promotion sur une ligne (jamais plus que la ligne). */
export function promotionDiscount(rule: PromotionRule, line: Pick<PromotionLine, "quantity" | "lineSubtotalCents">) {
  const unitCents = line.quantity > 0 ? line.lineSubtotalCents / line.quantity : 0;
  let discount = 0;
  if (rule.kind === "percent") discount = Math.round((line.lineSubtotalCents * Math.min(10_000, Math.max(0, rule.value))) / 10_000);
  else if (rule.kind === "amount") discount = Math.round(Math.max(0, rule.value) * line.quantity);
  else if (rule.kind === "bundle" && rule.buyQuantity && rule.freeQuantity && rule.buyQuantity > 0 && rule.freeQuantity > 0) {
    const free = Math.floor((line.quantity + 1e-9) / (rule.buyQuantity + rule.freeQuantity)) * rule.freeQuantity;
    discount = Math.round(free * unitCents);
  }
  return Math.max(0, Math.min(line.lineSubtotalCents, discount));
}

export function promotionLabel(rule: PromotionRule) {
  // Nom qui dit déjà la règle (« Riz 10 + 1 offert », « Huiles -10 % ») : pas de répétition.
  if ((rule.kind === "percent" && rule.name.includes("%")) || (rule.kind === "bundle" && /offert|\d\s*\+\s*\d/i.test(rule.name))) return rule.name;
  if (rule.kind === "percent") return `${rule.name} (−${(rule.value / 100).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} %)`;
  if (rule.kind === "bundle") return `${rule.name} (${rule.buyQuantity} + ${rule.freeQuantity} offert${(rule.freeQuantity ?? 0) > 1 ? "s" : ""})`;
  return rule.name;
}

/** La promotion la plus avantageuse pour le client sur cette ligne, s'il y en a une. */
export function bestPromotion(rules: PromotionRule[], line: PromotionLine): AppliedPromotion | null {
  let best: AppliedPromotion | null = null;
  for (const rule of rules) {
    if (!applies(rule, line)) continue;
    const discountCents = promotionDiscount(rule, line);
    if (discountCents > 0 && (!best || discountCents > best.discountCents)) best = { promotionId: rule.id, label: promotionLabel(rule), discountCents };
  }
  return best;
}

/** Quantité manquante pour déclencher une promotion (« encore 2 pour en avoir 1 offert »). */
export function promotionHint(rules: PromotionRule[], line: PromotionLine): string | null {
  for (const rule of rules) {
    if (!applies({ ...rule, minQuantity: 0 }, line)) continue;
    if (rule.kind === "bundle" && rule.buyQuantity && rule.freeQuantity) {
      const group = rule.buyQuantity + rule.freeQuantity;
      const missing = group - (Math.round(line.quantity) % group);
      if (missing > 0 && missing <= rule.freeQuantity + 1 && missing < group) return `Encore ${missing} pour profiter de « ${promotionLabel(rule)} »`;
    } else if (rule.minQuantity > line.quantity) {
      const missing = Math.round((rule.minQuantity - line.quantity) * 1000) / 1000;
      if (missing <= Math.max(2, rule.minQuantity / 2)) return `Encore ${missing.toLocaleString("fr-FR")} pour profiter de « ${promotionLabel(rule)} »`;
    }
  }
  return null;
}

export type LoyaltyRules = { enabled: boolean; earnPerCents: number; pointValueCents: number; minRedeemPoints: number };

/** Points gagnés sur une vente entièrement payée (montant net des retours). */
export function earnedPoints(rules: Pick<LoyaltyRules, "earnPerCents">, paidTotalCents: number) {
  if (rules.earnPerCents <= 0) return 0;
  return Math.max(0, Math.floor(paidTotalCents / rules.earnPerCents));
}

/** Points utilisables sur une vente : solde, minimum et montant de la vente (on ne rend pas de monnaie sur des points). */
export function redeemablePoints(rules: LoyaltyRules, balance: number, amountCents: number) {
  if (!rules.enabled || rules.pointValueCents <= 0 || balance < rules.minRedeemPoints) return 0;
  return Math.max(0, Math.min(balance, Math.floor(amountCents / rules.pointValueCents)));
}
