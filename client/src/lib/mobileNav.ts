/**
 * Barre de navigation du bas (téléphone) : 4 onglets maximum + un bouton central d’action, selon le rôle.
 * Le menu latéral (☰) reste le menu complet ; cette barre ne donne que les raccourcis du quotidien.
 */
export type MobileNavIcon = "home" | "sales" | "products" | "customers" | "settings" | "pos" | "quote" | "earnings" | "tickets";
export type MobileNavItem = { key: string; label: string; path: string; icon: MobileNavIcon };
export type MobileNavInput = { role?: string | null; isDepotManager?: boolean; canOpen: (path: string) => boolean; hasEarnings?: boolean };

/** « Paramètres » : la page complète si le rôle y a accès, sinon ses réglages personnels (apparence, sécurité). */
export function settingsPath(canOpen: (path: string) => boolean) {
  return canOpen("/parametres") ? "/parametres" : "/parametres/apparence";
}

export function mobileNavItems(input: MobileNavInput): { tabs: MobileNavItem[]; center: MobileNavItem | null } {
  const role = input.role ?? "";
  const settings: MobileNavItem = { key: "settings", label: "Paramètres", path: settingsPath(input.canOpen), icon: "settings" };
  const quickSale: MobileNavItem = { key: "pos", label: "Vente rapide", path: "/pos", icon: "pos" };
  let left: MobileNavItem[]; let right: MobileNavItem[]; let center: MobileNavItem | null = quickSale;
  if (role === "agent") {
    left = [{ key: "home", label: "Mon espace", path: "/", icon: "home" }, { key: "customers", label: "Clients", path: "/clients", icon: "customers" }];
    right = [{ key: "products", label: "Catalogue", path: "/produits", icon: "products" }];
    center = { key: "quote", label: "Devis", path: "/mon-espace/devis/nouveau", icon: "quote" };
  } else if (role === "cashier") {
    left = [{ key: "home", label: "Caisse", path: "/", icon: "home" }, { key: "customers", label: "Clients", path: "/clients", icon: "customers" }];
    right = input.hasEarnings ? [{ key: "earnings", label: "Mes gains", path: "/mes-gains", icon: "earnings" }] : [];
  } else if (role === "seller") {
    left = [{ key: "home", label: input.isDepotManager ? "Mon dépôt" : "Ma journée", path: "/", icon: "home" }, { key: "tickets", label: "Tickets", path: "/tickets", icon: "tickets" }];
    // Le gérant de dépôt suit son stock : il garde Produits ; le vendeur a Clients.
    right = [input.isDepotManager ? { key: "products", label: "Produits", path: "/produits", icon: "products" } : { key: "customers", label: "Clients", path: "/clients", icon: "customers" }];
  } else {
    left = [{ key: "home", label: "Accueil", path: "/", icon: "home" }, { key: "sales", label: "Factures", path: "/factures", icon: "sales" }];
    right = [{ key: "customers", label: "Clients", path: "/clients", icon: "customers" }];
  }
  const allowed = (item: MobileNavItem) => item.path === "/" || input.canOpen(item.path);
  return { tabs: [...left, ...right, settings].filter(allowed), center: center && input.canOpen(center.path) ? center : null };
}

/** Onglet actif : la page elle-même ou une de ses sous-pages (fiche client, facture…). */
export function isActiveTab(item: MobileNavItem, location: string) {
  const path = location.split("?")[0] || "/";
  if (item.path === "/") return path === "/";
  if (item.key === "settings") return path === "/parametres" || path.startsWith("/parametres/");
  return path === item.path || path.startsWith(`${item.path}/`);
}

/** Pages qui ont déjà leur propre barre en bas (panier, devis) : la barre de navigation s’efface. */
export function hidesMobileNav(location: string) {
  const path = location.split("?")[0] || "/";
  return path === "/pos" || path.startsWith("/pos/") || path === "/mon-espace/devis/nouveau";
}
