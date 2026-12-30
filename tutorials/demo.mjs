/**
 * Entreprise de démonstration des tutoriels : créée neuve à chaque tournage (aucune donnée réelle à l'écran),
 * puis remplie par l'API avec des produits et des clients fictifs.
 */

/** Appel tRPC (mutation) avec les cookies du contexte navigateur. */
export async function trpc(context, base, path, json) {
  const response = await context.request.post(`${base}/api/trpc/${path}`, { data: { json } });
  const body = await response.json().catch(() => null);
  if (!response.ok() || body?.error) throw new Error(`${path} : ${body?.error?.json?.message ?? response.status()}`);
  return body?.result?.data?.json;
}

/** Appel tRPC (lecture). */
export async function trpcQuery(context, base, path, json = null) {
  const input = encodeURIComponent(JSON.stringify({ json }));
  const response = await context.request.get(`${base}/api/trpc/${path}?input=${input}`);
  const body = await response.json().catch(() => null);
  if (!response.ok() || body?.error) throw new Error(`${path} : ${body?.error?.json?.message ?? response.status()}`);
  return body?.result?.data?.json;
}

export const DEMO_COMPANY = "Boutique Exemple";
export const DEMO_ADMIN = "Aminata Sawadogo";

/** Produits courants d'une boutique ; prix en FCFA. */
export const DEMO_PRODUCTS = [
  { reference: "RIZ-25", name: "Riz parfumé 25 kg", category: "Alimentation", unit: "sac", purchase: 16000, retail: 18500, wholesale: 17500, quantity: 40 },
  { reference: "HUI-5", name: "Huile végétale 5 L", category: "Alimentation", unit: "bidon", purchase: 5200, retail: 6500, wholesale: 6000, quantity: 25 },
  { reference: "SUC-1", name: "Sucre en poudre 1 kg", category: "Alimentation", unit: "paquet", purchase: 650, retail: 800, wholesale: 750, quantity: 120 },
  { reference: "LAI-400", name: "Lait en poudre 400 g", category: "Alimentation", unit: "boîte", purchase: 1900, retail: 2300, wholesale: 2150, quantity: 60 },
  { reference: "SAV-6", name: "Savon de ménage (lot de 6)", category: "Entretien", unit: "lot", purchase: 1100, retail: 1500, wholesale: 1350, quantity: 50 },
  { reference: "EAU-15", name: "Eau minérale 1,5 L", category: "Boissons", unit: "bouteille", purchase: 300, retail: 400, wholesale: 350, quantity: 200 },
];

export const DEMO_CUSTOMERS = [
  { name: "Issa Compaoré", phone: "70 12 34 56", type: "ordinary" },
  { name: "Mariam Ouédraogo", phone: "76 45 67 89", type: "ordinary" },
  { name: "Alimentation du Marché", phone: "78 90 12 34", type: "wholesale" },
];

/**
 * Crée l'entreprise (session ouverte dans le contexte) et ses données.
 * options.products / options.customers : false pour partir d'un catalogue vide.
 */
export async function createDemoCompany(context, base, options = {}) {
  const stamp = Date.now().toString(36);
  await trpc(context, base, "auth.registerCompany", {
    companyName: DEMO_COMPANY, companyCountry: "BF", administratorName: DEMO_ADMIN,
    email: `tuto-${stamp}@exemple.invalid`, password: `Tutoriel-${stamp}-2026!`, rememberMe: true,
  });
  if (options.products !== false) {
    for (const product of DEMO_PRODUCTS) {
      await trpc(context, base, "products.create", {
        reference: product.reference, name: product.name, description: null, category: product.category, unit: product.unit,
        purchasePriceCents: product.purchase * 100, retailPriceCents: product.retail * 100, wholesalePriceCents: product.wholesale * 100,
        quantity: product.quantity, minimumQuantity: 5, supplierId: null, priceTiers: [], retailPriceTiers: [], wholesalePriceTiers: [],
      });
    }
  }
  if (options.customers !== false) {
    for (const customer of DEMO_CUSTOMERS) {
      await trpc(context, base, "commerce.customers.create", { name: customer.name, otherReference: null, type: customer.type, email: null, phone: customer.phone, address: "Ouagadougou", taxNumber: null, notes: null });
    }
  }
  if (options.credit) await trpc(context, base, "customerCredit.saveSettings", { enabled: true, defaultPaymentTermDays: 30, blockCreditWhenOverdue: false });
  return { stamp };
}
