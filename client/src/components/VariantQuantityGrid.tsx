import { Input } from "@/components/ui/input";
import { variantKey, variantLabel, type VariantAxis, type VariantValues } from "@shared/variants";

export type GridCell = { id: number; values: VariantValues | null | undefined; /** Texte sous la case : « stock 4 », « reste 6 »… */ hint?: string };

/**
 * Saisie de quantités par variante : deux axes (Taille × Couleur) en tableau, sinon une case par variante.
 * Une combinaison qui n'existe pas affiche un tiret.
 */
export function VariantQuantityGrid({ axes, cells, values, onChange, decimal = false, label = "Quantité" }: {
  axes: VariantAxis[];
  cells: GridCell[];
  values: Record<number, string>;
  onChange: (id: number, value: string) => void;
  decimal?: boolean;
  label?: string;
}) {
  const byKey = new Map(cells.map(cell => [variantKey(axes, cell.values), cell]));
  const input = (cell: GridCell | undefined) => cell ? <div className="flex flex-col items-center gap-0.5">
    <Input aria-label={`${label} ${variantLabel(axes, cell.values)}`} inputMode={decimal ? "decimal" : "numeric"} className="h-9 w-16 text-center" value={values[cell.id] ?? ""} placeholder="0" onChange={event => onChange(cell.id, event.target.value.replace(/[^\d,.]/g, ""))} />
    {cell.hint && <span className="whitespace-nowrap text-[10px] text-muted-foreground">{cell.hint}</span>}
  </div> : <span className="grid h-9 w-16 place-items-center rounded-md border border-dashed border-border text-xs text-faint">—</span>;
  if (axes.length === 2) {
    // L'axe le plus long en lignes : la grille tient sur un téléphone.
    const [rowAxis, colAxis] = axes[1]!.values.length > axes[0]!.values.length ? [axes[1]!, axes[0]!] : [axes[0]!, axes[1]!];
    const cellAt = (row: string, col: string) => byKey.get(variantKey(axes, { [rowAxis.id]: row, [colAxis.id]: col }));
    return <div className="overflow-x-auto"><table className="border-separate border-spacing-1.5 text-sm">
      <thead><tr><th className="pr-2 text-left text-xs font-medium text-muted-foreground">{rowAxis.name} \ {colAxis.name}</th>{colAxis.values.filter(col => rowAxis.values.some(row => cellAt(row, col))).map(value => <th key={value} className="text-xs font-semibold">{value}</th>)}</tr></thead>
      <tbody>{rowAxis.values.filter(row => colAxis.values.some(col => cellAt(row, col))).map(row => <tr key={row}><th className="whitespace-nowrap pr-2 text-left font-semibold">{row}</th>{colAxis.values.filter(col => rowAxis.values.some(other => cellAt(other, col))).map(col => <td key={col} className="align-top">{input(cellAt(row, col))}</td>)}</tr>)}</tbody>
    </table></div>;
  }
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{cells.map(cell => <label key={cell.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"><span className="text-sm font-medium">{variantLabel(axes, cell.values)}</span>{input(cell)}</label>)}</div>;
}
