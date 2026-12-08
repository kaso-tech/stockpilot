/** Prix de gros : affichage partout où l’on consulte un produit, et liste de tarifs à envoyer aux grossistes. */
export type PriceTier = { minQuantity: number; unitPriceCents: number };
export type WholesaleProduct = { name: string; reference: string; unit: string; category?: string | null; retailPriceCents: number; wholesalePriceCents: number; quantity: number; wholesalePriceTiers?: PriceTier[] | null };

/** Rôles qui voient toujours le prix de gros ; vendeurs et caissiers selon le réglage de l’entreprise. */
export function canSeeWholesale(input: { role?: string | null; isDepotManager?: boolean; showToSellers?: boolean | null }) {
  if (!input.role) return false;
  if (input.role === "seller" || input.role === "cashier") return input.isDepotManager === true || input.showToSellers !== false;
  return true;
}

/** Paliers de gros triés et utiles (au moins 2 unités, prix renseigné). */
export function wholesaleTiers(product: Pick<WholesaleProduct, "wholesalePriceTiers">) {
  return (product.wholesalePriceTiers ?? []).filter(tier => tier.minQuantity >= 2 && tier.unitPriceCents > 0).sort((a, b) => a.minQuantity - b.minQuantity);
}

/** « dès 10 : 2 000 FCFA · dès 50 : 1 900 FCFA » */
export function tiersLabel(tiers: PriceTier[], format: (cents: number) => string) {
  return tiers.map(tier => `dès ${tier.minQuantity} : ${format(tier.unitPriceCents)}`).join(" · ");
}

/** Le produit a-t-il un prix de gros à annoncer ? */
export function hasWholesalePrice(product: Pick<WholesaleProduct, "wholesalePriceCents" | "wholesalePriceTiers">) {
  return product.wholesalePriceCents > 0 || wholesaleTiers(product).length > 0;
}

/** Message WhatsApp des tarifs grossistes (texte simple, lisible sur tous les téléphones). Jamais de prix d’achat ni de stock chiffré. */
export function wholesalePriceListText(input: { companyName: string; legalLine?: string; contactLine?: string; dateLabel: string; products: WholesaleProduct[]; format: (cents: number) => string }) {
  const lines: string[] = [`*Tarifs grossistes — ${input.companyName}*`, `Prix au ${input.dateLabel}`];
  const byCategory = new Map<string, WholesaleProduct[]>();
  for (const product of input.products.filter(hasWholesalePrice)) {
    const key = product.category?.trim() || "Autres";
    byCategory.set(key, [...(byCategory.get(key) ?? []), product]);
  }
  for (const [category, products] of Array.from(byCategory.entries()).sort(([a], [b]) => a.localeCompare(b, "fr"))) {
    lines.push("", `*${category}*`);
    for (const product of products.sort((a, b) => a.name.localeCompare(b.name, "fr"))) {
      const tiers = wholesaleTiers(product);
      const base = product.wholesalePriceCents > 0 ? `${input.format(product.wholesalePriceCents)} / ${product.unit}` : "";
      const detail = [base, tiers.length ? tiersLabel(tiers, input.format) : ""].filter(Boolean).join(" · ");
      lines.push(`• ${product.name} (${product.reference}) — ${detail}${product.quantity > 0 ? "" : " · _en rupture_"}`);
    }
  }
  if (input.contactLine) lines.push("", input.contactLine);
  if (input.legalLine) lines.push(input.legalLine);
  return lines.join("\n");
}
