import { Input } from "@/components/ui/input";
import { useEffect, useState } from "react";

/**
 * Champ numérique qu’on peut vider pendant la saisie (quantité, prix) : la valeur est appliquée
 * dès qu’elle est valide (ou en quittant le champ si `commitOnBlur`), et un champ laissé vide reprend l’ancienne valeur.
 */
export function DraftNumberInput({ value, onCommit, min = 1, max, integer = false, commitOnBlur = false, label, className, disabled, id }: { value: number; onCommit: (next: number) => void; min?: number; /** Valeur plafonnée à ce maximum. */ max?: number; /** Arrondi à l’entier inférieur (quantités, nombres d’éléments). */ integer?: boolean; commitOnBlur?: boolean; label: string; className?: string; disabled?: boolean; id?: string }) {
  const [text, setText] = useState(String(value));
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setText(String(value)); }, [value, editing]);
  const parse = (raw: string) => { let next = Number(raw.replace(/\s/g, "").replace(",", ".")); if (raw.trim() === "" || !Number.isFinite(next)) return null; if (integer) next = Math.floor(next); if (max !== undefined) next = Math.min(max, next); return next >= min ? next : null; };
  const finish = () => { setEditing(false); const next = parse(text); if (next !== null && next !== value) onCommit(next); setText(String(next ?? value)); };
  return <Input id={id} aria-label={label} type="text" inputMode={integer ? "numeric" : "decimal"} value={text} disabled={disabled} className={className}
    onFocus={event => { setEditing(true); event.target.select(); }}
    onChange={event => { const raw = event.target.value.replace(/[^\d.,\s]/g, ""); setText(raw); if (!commitOnBlur) { const next = parse(raw); if (next !== null) onCommit(next); } }}
    onBlur={finish}
    onKeyDown={event => { if (event.key === "Enter") (event.target as HTMLInputElement).blur(); }} />;
}
