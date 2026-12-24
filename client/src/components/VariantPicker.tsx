import { Button } from "@/components/ui/button";
import { formatQuantity } from "@shared/quantity";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatCurrency } from "@/lib/format";
import { variantKey, variantLabel, type VariantAxis, type VariantValues } from "@shared/variants";
import { useMemo } from "react";

export type PickerVariant = { id: number; reference: string; quantity: number; retailPriceCents: number; variantValues?: VariantValues | null; productType?: string | null };

/**
 * Choix d'une variante à la vente. Deux axes (Taille × Couleur) : grille avec le stock de chaque case ;
 * un ou trois axes : boutons. La fenêtre reste ouverte pour ajouter plusieurs tailles d'affilée.
 */
export function VariantPicker({ open, name, axes, variants, inCart = {}, priceOf, onPick, onClose, allowOutOfStock = false }: {
  open: boolean;
  name: string;
  axes: VariantAxis[];
  variants: PickerVariant[];
  inCart?: Record<number, number>;
  priceOf?: (variant: PickerVariant) => number;
  onPick: (variantId: number) => void;
  onClose: () => void;
  /** Devis : une variante en rupture peut quand même être proposée. */
  allowOutOfStock?: boolean;
}) {
  const byKey = useMemo(() => new Map(variants.map(variant => [variantKey(axes, variant.variantValues), variant])), [axes, variants]);
  const price = (variant: PickerVariant) => priceOf?.(variant) ?? variant.retailPriceCents;
  const available = (variant: PickerVariant) => allowOutOfStock || variant.quantity - (inCart[variant.id] ?? 0) > 0;
  const prices = variants.map(price);
  const samePrice = prices.every(value => value === prices[0]);
  const cell = (variant: PickerVariant | undefined, label?: string) => {
    if (!variant) return <span className="grid h-14 place-items-center rounded-lg border border-dashed border-border text-xs text-faint">—</span>;
    const count = inCart[variant.id] ?? 0;
    const disabled = !available(variant);
    return <button type="button" disabled={disabled} onClick={() => onPick(variant.id)} title={`${variantLabel(axes, variant.variantValues)} · ${variant.reference}`}
      className={`relative flex h-14 w-full flex-col items-center justify-center rounded-lg border px-1 text-center transition ${count ? "border-primary bg-primary-soft" : "border-border bg-card hover:border-primary/60"} disabled:cursor-not-allowed disabled:opacity-40`}>
      {label && <span className="text-sm font-semibold text-foreground">{label}</span>}
      <span className={`text-xs ${variant.quantity > 0 ? "text-muted-foreground" : "text-destructive"}`}>{variant.productType === "service" ? "" : variant.quantity > 0 ? `${formatQuantity(variant.quantity)} en stock` : "Rupture"}</span>
      {!label && !samePrice && <span className="text-[11px] font-medium text-primary">{formatCurrency(price(variant))}</span>}
      {count > 0 && <span className="absolute -right-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[11px] font-bold text-primary-foreground">{count}</span>}
    </button>;
  };
  // Grille : l'axe le plus long en lignes (10 pointures × 2 couleurs tient sur un téléphone).
  const [rowAxis, colAxis] = axes.length === 2 && axes[1]!.values.length > axes[0]!.values.length ? [axes[1]!, axes[0]!] : [axes[0]!, axes[1]!];

  return <Dialog open={open} onOpenChange={value => !value && onClose()}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>{name}</DialogTitle>
        <DialogDescription>{samePrice && prices.length ? `${formatCurrency(prices[0]!)} · ` : ""}Touchez une case pour l’ajouter ; touchez encore pour augmenter la quantité.</DialogDescription>
      </DialogHeader>
      {axes.length === 2 ? <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-1.5">
          <thead><tr><th className="text-left text-xs font-medium text-muted-foreground">{rowAxis.name} \ {colAxis.name}</th>{colAxis.values.map(value => <th key={value} className="min-w-20 text-xs font-semibold text-foreground">{value}</th>)}</tr></thead>
          <tbody>{rowAxis.values.filter(row => colAxis.values.some(col => byKey.has(variantKey(axes, { [rowAxis.id]: row, [colAxis.id]: col })))).map(row => <tr key={row}>
            <th className="whitespace-nowrap pr-2 text-left text-sm font-semibold text-foreground">{row}</th>
            {colAxis.values.map(col => <td key={col}>{cell(byKey.get(variantKey(axes, { [rowAxis.id]: row, [colAxis.id]: col })))}</td>)}
          </tr>)}</tbody>
        </table>
      </div> : <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {variants.map(variant => <div key={variant.id}>{cell(variant, variantLabel(axes, variant.variantValues))}{!samePrice && <p className="mt-0.5 text-center text-xs font-medium text-primary">{formatCurrency(price(variant))}</p>}</div>)}
      </div>}
      <DialogFooter><Button onClick={onClose}>Terminé</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
