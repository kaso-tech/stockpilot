import { attributeSummary, type CategoryAttribute, type ProductAttributes } from "@shared/productTypes";

/** Caractéristiques renseignées d'un produit, en petites cartes. */
export function ProductAttributeList({ definitions, values }: { definitions: CategoryAttribute[] | null | undefined; values: ProductAttributes | null | undefined }) {
  const summary = attributeSummary(definitions, values);
  if (!summary) return null;
  return <dl className="grid gap-2 sm:grid-cols-2">{(definitions ?? []).filter(definition => values?.[definition.id]?.trim()).map(definition => <div key={definition.id} className="rounded-lg border border-border px-3 py-2"><dt className="text-xs text-muted-foreground">{definition.label}</dt><dd className="text-sm font-medium text-foreground">{values![definition.id]}</dd></div>)}</dl>;
}
