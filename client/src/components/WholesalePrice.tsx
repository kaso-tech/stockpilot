import { useAuth } from "@/_core/hooks/useAuth";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { formatCurrency } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { canSeeWholesale, hasWholesalePrice, tiersLabel, wholesaleTiers, type PriceTier } from "@shared/wholesalePricing";

/**
 * Le prix de gros est-il à afficher ? Rôle (vendeurs et caissiers selon le réglage) et entrepôt pratiquant la vente
 * en gros (l’entrepôt passé en paramètre, sinon l’entrepôt actif).
 */
export function useWholesaleVisibility(warehouse?: { wholesaleEnabled?: boolean | null } | null) {
  const { user } = useAuth();
  const { activeWarehouse } = useActiveWarehouse();
  const { data: settings } = trpc.commerce.settings.get.useQuery(undefined, { enabled: Boolean(user), staleTime: 300_000 });
  const { data: managed = [] } = trpc.depotSpace.managedWarehouses.useQuery(undefined, { enabled: user?.role === "seller", staleTime: 300_000 });
  const target = warehouse ?? activeWarehouse;
  const warehouseSellsWholesale = target ? target.wholesaleEnabled !== false : true;
  return warehouseSellsWholesale && canSeeWholesale({ role: user?.role, isDepotManager: managed.length > 0, showToSellers: (settings as { showWholesaleToSellers?: boolean } | undefined)?.showWholesaleToSellers });
}

type Product = { wholesalePriceCents: number; wholesalePriceTiers?: PriceTier[] | null };

/** « Gros 2 100 FCFA · dès 10 : 2 000 FCFA » ; rien si le produit n’a pas de prix de gros. */
export function WholesalePriceLine({ product, className = "", showTiers = true }: { product: Product; className?: string; showTiers?: boolean }) {
  if (!hasWholesalePrice(product)) return null;
  const tiers = wholesaleTiers(product);
  return <span className={`block truncate text-xs ${className}`}>
    <span className="font-semibold text-primary">Gros {product.wholesalePriceCents > 0 ? formatCurrency(product.wholesalePriceCents) : formatCurrency(tiers[0].unitPriceCents)}</span>
    {showTiers && tiers.length > 0 && <span className="text-muted-foreground"> · {tiersLabel(product.wholesalePriceCents > 0 ? tiers : tiers.slice(1), formatCurrency) || `dès ${tiers[0].minQuantity}`}</span>}
  </span>;
}
