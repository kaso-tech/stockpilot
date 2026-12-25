/**
 * Emballages consignés (casiers, bouteilles, bouteilles de gaz, bonbonnes…).
 *
 * Journal unique de mouvements ; chaque ligne porte :
 *  - balanceDelta : emballages que le tiers doit à l'entreprise (+ remis au client ; − rendus par lui).
 *    Fournisseur : − reçus avec la marchandise (l'entreprise les lui doit), + vides qui lui sont rendus.
 *  - emptyStockDelta : vides en stock dans l'entrepôt (+ retour client, − remis au fournisseur, ± ajustement).
 *  - depositCents : argent de consigne (+ reçu par l'entreprise, − versé ou remboursé par elle).
 *    Sans moyen de paiement (solde d'ouverture), aucun mouvement de caisse.
 *  - retainedCents : consigne conservée par l'entreprise pour un emballage perdu ou cassé.
 * La consigne est une garantie, pas un chiffre d'affaires : elle n'entre ni dans les ventes ni dans la marge.
 */
export const CONTAINER_MOVEMENT_KINDS = ["sale", "sale_return", "purchase", "customer_return", "supplier_return", "deposit", "loss", "adjustment", "opening"] as const;
export type ContainerMovementKind = (typeof CONTAINER_MOVEMENT_KINDS)[number];
export const CONTAINER_PARTY_TYPES = ["customer", "counter", "supplier", "internal"] as const;
export type ContainerPartyType = (typeof CONTAINER_PARTY_TYPES)[number];
export const CONTAINER_PAYMENT_METHODS = ["cash", "mobile_money", "bank_transfer", "card"] as const;
export type ContainerPaymentMethod = (typeof CONTAINER_PAYMENT_METHODS)[number];
export const CONTAINER_PAYMENT_LABELS: Record<ContainerPaymentMethod, string> = { cash: "Espèces", mobile_money: "Mobile money", bank_transfer: "Virement", card: "Carte" };

export const CONTAINER_KIND_LABELS: Record<ContainerMovementKind, string> = {
  sale: "Remis avec la vente",
  sale_return: "Revenus avec un retour de marchandise",
  purchase: "Reçus avec la marchandise",
  customer_return: "Vides rendus",
  supplier_return: "Vides rendus au fournisseur",
  deposit: "Consigne",
  loss: "Perdus ou cassés",
  adjustment: "Ajustement du stock de vides",
  opening: "Solde d’ouverture",
};

export const MAX_CONTAINER_QUANTITY = 100_000;

export type ContainerMovementLike = { containerId: number; balanceDelta: number; emptyStockDelta?: number; depositCents: number; retainedCents?: number };
export type ContainerBalance = {
  containerId: number;
  /** Emballages chez le tiers (client) ; négatif pour un fournisseur = emballages que l'entreprise lui doit. */
  balance: number;
  /** Consigne détenue : payée par le client (positif) ou versée au fournisseur (négatif). */
  depositHeldCents: number;
  /** Emballages couverts par la consigne détenue. */
  coveredUnits: number;
  /** Emballages ni rendus ni couverts par une consigne : à réclamer (client) ou à rendre (fournisseur). */
  uncoveredUnits: number;
};

/** Solde d'un tiers par type d'emballage. */
export function containerBalances(movements: ContainerMovementLike[], depositByContainer: Map<number, number>): ContainerBalance[] {
  const totals = new Map<number, { balance: number; deposit: number }>();
  for (const row of movements) {
    const current = totals.get(row.containerId) ?? { balance: 0, deposit: 0 };
    current.balance += row.balanceDelta;
    current.deposit += row.depositCents - (row.retainedCents ?? 0);
    totals.set(row.containerId, current);
  }
  return Array.from(totals.entries()).map(([containerId, { balance, deposit }]) => {
    const unit = depositByContainer.get(containerId) ?? 0;
    // Client : balance et consigne positives. Fournisseur : les deux négatives. On raisonne en valeur absolue.
    const sameSide = Math.sign(balance) === Math.sign(deposit) || deposit === 0;
    const coveredUnits = unit > 0 && sameSide ? Math.min(Math.abs(balance), Math.floor(Math.abs(deposit) / unit)) : 0;
    return { containerId, balance, depositHeldCents: deposit, coveredUnits, uncoveredUnits: Math.max(0, Math.abs(balance) - coveredUnits) };
  }).filter(row => row.balance !== 0 || row.depositHeldCents !== 0);
}

/** Emballages entraînés par des lignes de vente ou de réception (quantité × emballages par unité). */
export function containersForLines(lines: Array<{ quantity: number; containerId: number | null | undefined; containerQuantity?: number | null }>): Map<number, number> {
  const result = new Map<number, number>();
  for (const line of lines) {
    if (!line.containerId) continue;
    const count = Math.round(line.quantity * Math.max(1, line.containerQuantity ?? 1));
    if (count > 0) result.set(line.containerId, (result.get(line.containerId) ?? 0) + count);
  }
  return result;
}

/** Règlement d'une vente : ce qui reste à rendre ou à couvrir par une consigne. */
export function saleContainerStatus(given: number, settled: { returned: number; depositCents: number; lost: number }, unitDepositCents: number) {
  const covered = unitDepositCents > 0 ? Math.floor(Math.max(0, settled.depositCents) / unitDepositCents) : 0;
  const open = Math.max(0, given - settled.returned - settled.lost - covered);
  return { given, returned: settled.returned, lost: settled.lost, covered, open };
}

export function containerQuantityLabel(quantity: number, name: string) {
  return `${quantity.toLocaleString("fr-FR")} × ${name}`;
}
