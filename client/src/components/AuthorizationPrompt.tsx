import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { missingCustomerAuthorizationTypes } from "@shared/authorizations";
import { ShieldCheck } from "lucide-react";
import { useCallback, useState } from "react";

export type AuthorizationDocumentDraft = { type: string; number: string; issuer: string | null; validUntil: string | null };


/**
 * Vente d'un produit réglementé : si le serveur réclame une autorisation, demande le document présenté par le client
 * puis relance la même opération avec ce document (il est rangé dans la fiche du client).
 */
export function useAuthorizationPrompt() {
  const [pending, setPending] = useState<{ types: string[]; retry: (documents: AuthorizationDocumentDraft[]) => void } | null>(null);
  /** À appeler dans onError : renvoie true si l'erreur est prise en charge (dialogue ouvert). */
  const handle = useCallback((error: { message: string }, retry: (documents: AuthorizationDocumentDraft[]) => void) => {
    const types = missingCustomerAuthorizationTypes(error.message);
    if (!types) return false;
    setPending({ types, retry });
    return true;
  }, []);
  const dialog = <AuthorizationDocumentsDialog types={pending?.types ?? []} open={Boolean(pending)} onOpenChange={open => { if (!open) setPending(null); }} onConfirm={documents => { const retry = pending?.retry; setPending(null); retry?.(documents); }} />;
  return { handle, dialog };
}

export function AuthorizationDocumentsDialog({ types, open, onOpenChange, onConfirm }: { types: string[]; open: boolean; onOpenChange: (open: boolean) => void; onConfirm: (documents: AuthorizationDocumentDraft[]) => void }) {
  const [values, setValues] = useState<Record<string, { number: string; issuer: string; validUntil: string }>>({});
  const set = (type: string, patch: Partial<{ number: string; issuer: string; validUntil: string }>) => setValues(current => ({ ...current, [type]: { ...{ number: "", issuer: "", validUntil: "" }, ...current[type], ...patch } }));
  const complete = types.every(type => values[type]?.number.trim());
  const submit = () => { if (!complete) return; onConfirm(types.map(type => ({ type, number: values[type]!.number.trim(), issuer: values[type]!.issuer.trim() || null, validUntil: values[type]!.validUntil || null }))); setValues({}); };
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-primary" />Autorisation du client</DialogTitle>
        <DialogDescription>Ce panier contient un produit réglementé. Saisissez le document présenté par le client : il sera rangé dans sa fiche et réutilisé tant qu’il est valable.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        {types.map(type => <fieldset key={type} className="grid gap-3 rounded-xl border border-border p-3">
          <legend className="px-1 text-sm font-semibold text-foreground">{type}</legend>
          <div><Label htmlFor={`auth-number-${type}`} className="text-xs text-muted-foreground">Numéro du document *</Label><Input id={`auth-number-${type}`} value={values[type]?.number ?? ""} onChange={event => set(type, { number: event.target.value })} maxLength={120} className="mt-1" autoFocus={type === types[0]} /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor={`auth-issuer-${type}`} className="text-xs text-muted-foreground">Délivré par</Label><Input id={`auth-issuer-${type}`} value={values[type]?.issuer ?? ""} onChange={event => set(type, { issuer: event.target.value })} maxLength={160} placeholder="Médecin, ministère…" className="mt-1" /></div>
            <div><Label htmlFor={`auth-until-${type}`} className="text-xs text-muted-foreground">Valable jusqu’au</Label><Input id={`auth-until-${type}`} type="date" value={values[type]?.validUntil ?? ""} onChange={event => set(type, { validUntil: event.target.value })} className="mt-1" /></div>
          </div>
        </fieldset>)}
      </div>
      <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Annuler</Button><Button disabled={!complete} onClick={submit}><ShieldCheck className="mr-2 h-4 w-4" />Enregistrer et continuer</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

/** Badge « Autorisation : … » sur un produit réglementé. */
export function AuthorizationBadge({ type, className = "" }: { type?: string | null; className?: string }) {
  if (!type) return null;
  return <span className={`inline-flex w-fit items-center gap-1 rounded-md bg-warning-soft px-1.5 py-0.5 text-xs font-medium text-warning ${className}`}><ShieldCheck className="h-3 w-3 shrink-0" />{type}</span>;
}
