import { formatLotDate } from "@/lib/format";
import { CalendarClock } from "lucide-react";

/** Pastille de vente : prochaine péremption proche et unités périmées (non vendables). */
export function ExpiryBadge({ product, className = "" }: { product: { nextExpiryDate?: string | null; expiresSoon?: boolean; expiredQuantity?: number; unit?: string | null }; className?: string }) {
  if (!product.expiresSoon && !product.expiredQuantity) return null;
  return <span className={`inline-flex w-fit flex-wrap items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium ${product.expiredQuantity ? "bg-destructive-soft text-destructive" : "bg-warning-soft text-warning"} ${className}`}>
    <CalendarClock className="h-3 w-3 shrink-0" />
    {product.expiresSoon && product.nextExpiryDate ? `Périme le ${formatLotDate(product.nextExpiryDate)}` : null}
    {product.expiresSoon && product.expiredQuantity ? " · " : null}
    {product.expiredQuantity ? `${product.expiredQuantity} périmé${product.expiredQuantity > 1 ? "s" : ""} bloqué${product.expiredQuantity > 1 ? "s" : ""}` : null}
  </span>;
}
