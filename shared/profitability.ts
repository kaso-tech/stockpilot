/**
 * Rentabilité réelle des ventes encaissées, ligne par ligne, hors TVA.
 * - Chiffre d'affaires : montant HT de la ligne (remise de ligne déjà déduite), moins sa part de la remise globale,
 *   au prorata de la quantité gardée par le client (les retours sont retirés).
 * - Coût : coût d'achat figé à la vente, pour la quantité gardée.
 * - Pertes : coût des articles retournés mais non remis en stock (abîmés, jetés).
 * - Commissions : celles de la facture, réparties entre les lignes au prorata du chiffre d'affaires.
 * - Frais de livraison facturés : rattachés au client (pas à un produit).
 */
export type ProfitSale = { id: number; customerId: number | null; subtotalCents: number; invoiceDiscountCents: number; deliveryFeeCents: number; commissionCents: number };
export type ProfitLine = { id: number; saleId: number; productId: number; quantity: number; returnedQuantity: number; lostQuantity: number; lineSubtotalCents: number; lineTotalCents: number; lineCostCents: number };
export type ProfitFigures = { revenueCents: number; costCents: number; lossCents: number; commissionCents: number; discountCents: number; marginCents: number; netMarginCents: number; quantity: number };
export type LineProfit = ProfitFigures & { lineId: number; saleId: number; productId: number; customerId: number | null };

const FIGURE_KEYS = ["revenueCents", "costCents", "lossCents", "commissionCents", "discountCents", "marginCents", "netMarginCents", "quantity"] as const;
export const emptyFigures = (): ProfitFigures => ({ revenueCents: 0, costCents: 0, lossCents: 0, commissionCents: 0, discountCents: 0, marginCents: 0, netMarginCents: 0, quantity: 0 });

export function addFigures(target: ProfitFigures, value: ProfitFigures) {
  for (const key of FIGURE_KEYS) target[key] += value[key];
  target.quantity = Math.round(target.quantity * 1000) / 1000;
  return target;
}

/** Marge en pourcentage du chiffre d'affaires (null sans chiffre d'affaires). */
export function marginRate(figures: Pick<ProfitFigures, "revenueCents" | "netMarginCents">) {
  return figures.revenueCents > 0 ? Math.round((figures.netMarginCents / figures.revenueCents) * 1000) / 10 : null;
}

/** Répartit un montant entier entre des poids, sans perdre de centime (le reste va aux plus grosses parts). */
export function allocate(total: number, weights: number[]) {
  const sum = weights.reduce((acc, weight) => acc + Math.max(0, weight), 0);
  if (!total || sum <= 0) return weights.map(() => 0);
  const raw = weights.map(weight => (total * Math.max(0, weight)) / sum);
  const parts = raw.map(value => Math.trunc(value));
  let rest = total - parts.reduce((acc, value) => acc + value, 0);
  const order = raw.map((value, index) => ({ index, frac: Math.abs(value - Math.trunc(value)) })).sort((a, b) => b.frac - a.frac);
  const step = Math.sign(rest);
  for (let i = 0; rest !== 0 && order.length; i = (i + 1) % order.length) { parts[order[i]!.index] += step; rest -= step; }
  return parts;
}

export function lineProfits(sales: ProfitSale[], lines: ProfitLine[]): LineProfit[] {
  const bySale = new Map<number, ProfitLine[]>();
  for (const line of lines) { const list = bySale.get(line.saleId) ?? []; list.push(line); bySale.set(line.saleId, list); }
  const result: LineProfit[] = [];
  for (const sale of sales) {
    const own = bySale.get(sale.id) ?? [];
    if (!own.length) continue;
    const invoiceDiscounts = allocate(sale.invoiceDiscountCents, own.map(line => line.lineTotalCents));
    const nets = own.map((line, index) => line.lineTotalCents - invoiceDiscounts[index]!);
    const kept = own.map(line => (line.quantity > 0 ? Math.max(0, line.quantity - line.returnedQuantity) / line.quantity : 0));
    const revenues = nets.map((net, index) => Math.round(net * kept[index]!));
    const commissions = allocate(sale.commissionCents, revenues);
    own.forEach((line, index) => {
      const unitCost = line.quantity > 0 ? line.lineCostCents / line.quantity : 0;
      const revenueCents = revenues[index]!;
      const costCents = Math.round(line.lineCostCents * kept[index]!);
      const lossCents = Math.round(unitCost * Math.min(line.lostQuantity, line.returnedQuantity));
      const lineDiscount = Math.max(0, line.lineSubtotalCents - line.lineTotalCents);
      const discountCents = Math.round((lineDiscount + invoiceDiscounts[index]!) * kept[index]!);
      const marginCents = revenueCents - costCents - lossCents;
      result.push({ lineId: line.id, saleId: sale.id, productId: line.productId, customerId: sale.customerId, revenueCents, costCents, lossCents, commissionCents: commissions[index]!, discountCents, marginCents, netMarginCents: marginCents - commissions[index]!, quantity: Math.round(Math.max(0, line.quantity - line.returnedQuantity) * 1000) / 1000 });
    });
  }
  return result;
}
