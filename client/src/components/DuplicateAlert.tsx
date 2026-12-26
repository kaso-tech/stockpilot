import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { duplicateReasonLabel, findDuplicates, type DuplicateMatch, type PartyFields, type PartyKind, type PartyRecord } from "@shared/duplicates";
import { AlertTriangle, ArrowUpRight, Ban, Info } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { legalTerms } from "@/lib/country";

/**
 * Fiches existantes qui ressemblent à la saisie. En modification, seuls les champs changés comptent
 * (comme sur le serveur), pour qu'un doublon ancien ne bloque pas la correction d'une adresse.
 */
export function useDuplicateCheck(kind: PartyKind, form: PartyFields, records: PartyRecord[], options: { excludeId?: number | null; original?: PartyFields | null } = {}) {
  const name = useDeferredValue(form.name); const phone = useDeferredValue(form.phone ?? ""); const email = useDeferredValue(form.email ?? ""); const taxNumber = useDeferredValue(form.taxNumber ?? "");
  const original = options.original;
  const matches = useMemo(() => {
    const changed = (a?: string | null, b?: string | null) => !original || (a ?? "").trim() !== (b ?? "").trim();
    const candidate: PartyFields = { name: changed(original?.name, name) ? name : "", phone: changed(original?.phone, phone) ? phone : null, email: changed(original?.email, email) ? email : null, taxNumber: changed(original?.taxNumber, taxNumber) ? taxNumber : null };
    return findDuplicates(kind, candidate, records.filter(record => record.id > 0), { excludeId: options.excludeId, limit: 4 });
  }, [kind, name, phone, email, taxNumber, records, options.excludeId, original]);
  const [confirmed, setConfirmed] = useState(false);
  const blocking = matches.some(match => match.level === "blocking");
  const needsConfirm = !blocking && matches.some(match => match.level === "confirm");
  // Une nouvelle correspondance de téléphone demande une nouvelle confirmation.
  const confirmKey = matches.filter(match => match.level === "confirm").map(match => match.id).join(",");
  useEffect(() => setConfirmed(false), [confirmKey]);
  return { matches, blocking, needsConfirm, confirmed, setConfirmed, canSave: !blocking && (!needsConfirm || confirmed), allowSharedPhone: needsConfirm && confirmed };
}

export function DuplicateAlert({ kind, check, onOpen }: { kind: PartyKind; check: ReturnType<typeof useDuplicateCheck>; onOpen: (match: DuplicateMatch) => void }) {
  const { matches, blocking, needsConfirm, confirmed, setConfirmed } = check;
  if (!matches.length) return null;
  const tone = blocking ? "border-destructive/30 bg-destructive-soft" : needsConfirm ? "border-warning/30 bg-warning-soft" : "border-info/25 bg-info-soft";
  const Icon = blocking ? Ban : needsConfirm ? AlertTriangle : Info;
  const label = kind === "customer" ? "client" : "fournisseur";
  return <div role="alert" className={`space-y-3 rounded-xl border p-3 text-sm ${tone}`}>
    <p className="flex items-start gap-2 font-semibold text-foreground"><Icon className={`mt-0.5 h-4 w-4 shrink-0 ${blocking ? "text-destructive" : needsConfirm ? "text-warning" : "text-info"}`} />{blocking ? `Ce ${label} existe déjà : utilisez la fiche existante.` : needsConfirm ? `Ce numéro est déjà utilisé par un autre ${label}.` : `Un ${label} au nom très proche existe déjà.`}</p>
    <ul className="space-y-2">{matches.map(match => <li key={match.id} className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2">
      <div className="min-w-0 flex-1"><p className="truncate font-medium text-foreground">{match.name}</p><p className="truncate text-xs text-muted-foreground">{[match.phone, match.email, match.taxNumber && `${legalTerms().taxIdLabel} ${match.taxNumber}`].filter(Boolean).join(" · ") || "Coordonnées à compléter"}</p><p className={`text-[11px] font-semibold ${match.level === "blocking" ? "text-destructive" : match.level === "confirm" ? "text-warning" : "text-info"}`}>{duplicateReasonLabel(match)}</p></div>
      <Button type="button" size="sm" variant="outline" onClick={() => onOpen(match)} className="shrink-0">Ouvrir<ArrowUpRight className="ml-1 h-3.5 w-3.5" /></Button>
    </li>)}</ul>
    {needsConfirm && <label className="flex min-h-10 cursor-pointer items-start gap-2 text-foreground"><Checkbox checked={confirmed} onCheckedChange={value => setConfirmed(value === true)} className="mt-0.5" aria-label="Confirmer qu’il s’agit d’une autre fiche" /><span>C’est bien {kind === "customer" ? "une autre personne" : "une autre entreprise"} qui partage ce numéro.</span></label>}
    {!blocking && !needsConfirm && <p className="text-xs text-muted-foreground">Vérifiez qu’il ne s’agit pas du même {label} avant de créer une nouvelle fiche.</p>}
  </div>;
}
