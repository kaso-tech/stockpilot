import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatQuantity, parseQuantity, roundQty } from "@shared/quantity";

/**
 * Champ de quantité : entier pour les articles comptés à la pièce, décimal (« 2,5 ») pour ceux
 * vendus au poids ou à la mesure. La valeur n'est transmise que lorsqu'elle est valide.
 */
export function QuantityInput({ value, onChange, decimal = false, min = 0, positive = false, max, label, className, placeholder, id, allowEmpty = false, onEmpty }: {
  value: number | null;
  onChange: (next: number) => void;
  decimal?: boolean;
  min?: number;
  /** Ignore 0 pendant la frappe (« 0,5 » commence par « 0 »). */
  positive?: boolean;
  max?: number;
  label?: string;
  className?: string;
  placeholder?: string;
  id?: string;
  /** Laisse le champ vide (ex. quantité non comptée). */
  allowEmpty?: boolean;
  onEmpty?: () => void;
}) {
  const show = (next: number | null) => next == null ? "" : decimal ? formatQuantity(next).replace(/\u00a0/g, "") : String(next);
  const [text, setText] = useState(show(value));
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setText(show(value)); }, [value, editing, decimal]);
  const accept = (raw: string) => {
    const cleaned = decimal ? raw.replace(/[^\d,.]/g, "").replace(/([.,].*)[.,]/, "$1").slice(0, 12) : raw.replace(/\D/g, "").slice(0, 7);
    // Trois décimales au plus.
    const limited = decimal ? cleaned.replace(/([.,]\d{0,3})\d*$/, "$1") : cleaned;
    setText(limited);
    if (!limited) { if (allowEmpty) onEmpty?.(); return; }
    const parsed = parseQuantity(limited);
    if (parsed == null || parsed < min || (positive && parsed <= 0)) return;
    const next = decimal ? roundQty(parsed) : Math.trunc(parsed);
    onChange(max != null ? Math.min(next, max) : next);
  };
  return <Input
    id={id}
    aria-label={label}
    type="text"
    inputMode={decimal ? "decimal" : "numeric"}
    placeholder={placeholder}
    value={text}
    onFocus={event => { setEditing(true); event.target.select(); }}
    onChange={event => accept(event.target.value)}
    onBlur={() => { setEditing(false); setText(show(value)); }}
    onKeyDown={event => { if (event.key === "Enter") (event.target as HTMLInputElement).blur(); }}
    className={cn(className)}
  />;
}
