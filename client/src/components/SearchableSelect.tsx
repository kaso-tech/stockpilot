import { useMemo, useState } from "react";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { Command, CommandEmpty, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { matchesSearch } from "@/lib/search";
import { cn } from "@/lib/utils";

export type SearchableOption = { value: string; label: string; hint?: string | null; keywords?: Array<string | null | undefined> };

const VISIBLE_LIMIT = 80;

/** Garde les options qui correspondent à la recherche (nom, indication, mots-clés), en limitant l’affichage. */
export function filterOptions(options: SearchableOption[], search: string, limit = VISIBLE_LIMIT) {
  const matching = options.filter(option => matchesSearch(search, option.label, option.hint, ...(option.keywords ?? [])));
  return { visible: matching.slice(0, limit), hidden: Math.max(0, matching.length - limit), total: matching.length };
}

/**
 * Liste de choix avec recherche, pour les longues listes (produits, clients, fournisseurs, membres) : on tape quelques
 * lettres au lieu de faire défiler des milliers de lignes. Même usage qu’une liste déroulante (value / onValueChange).
 */
export function SearchableSelect({ value, onValueChange, options, placeholder = "Sélectionner", searchPlaceholder = "Rechercher…", emptyText = "Aucun résultat.", disabled = false, className, ariaLabel }: {
  value: string; onValueChange: (value: string) => void; options: SearchableOption[]; placeholder?: string; searchPlaceholder?: string; emptyText?: string; disabled?: boolean; className?: string; ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = options.find(option => option.value === value);
  const { visible, hidden } = useMemo(() => filterOptions(options, search), [options, search]);
  const choose = (next: string) => { onValueChange(next); setOpen(false); setSearch(""); };
  return <Popover open={open} onOpenChange={next => { setOpen(next); if (!next) setSearch(""); }} modal>
    <PopoverTrigger asChild disabled={disabled}>
      <button type="button" role="combobox" aria-expanded={open} aria-label={ariaLabel} disabled={disabled} className={cn("flex h-10 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-left text-sm text-foreground shadow-xs outline-none transition focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50", className)}>
        <span className={cn("min-w-0 truncate", !selected && "text-faint")}>{selected ? selected.label : placeholder}</span>
        <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" className="w-[min(var(--radix-popover-trigger-width),calc(100vw-1.5rem))] min-w-[16rem] max-w-[calc(100vw-1.5rem)] p-0">
      <Command shouldFilter={false}>
        <div className="flex items-center gap-2 border-b border-border px-3"><Search className="h-4 w-4 shrink-0 text-muted-foreground" /><input value={search} onChange={event => setSearch(event.target.value)} placeholder={searchPlaceholder} aria-label={searchPlaceholder} className="h-10 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-faint" /></div>
        <CommandList className="max-h-[min(50dvh,20rem)]">
          <CommandEmpty>{emptyText}</CommandEmpty>
          {visible.map(option => <CommandItem key={option.value} value={option.value} onSelect={() => choose(option.value)} className="flex items-center gap-2">
            <Check className={cn("h-4 w-4 shrink-0", option.value === value ? "opacity-100 text-primary" : "opacity-0")} />
            <span className="min-w-0 flex-1"><span className="block truncate">{option.label}</span>{option.hint && <span className="block truncate text-xs text-muted-foreground">{option.hint}</span>}</span>
          </CommandItem>)}
          {hidden > 0 && <p className="px-3 py-2 text-center text-xs text-faint">{hidden} autre(s) : précisez la recherche.</p>}
        </CommandList>
      </Command>
    </PopoverContent>
  </Popover>;
}
