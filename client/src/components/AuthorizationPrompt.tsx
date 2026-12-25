import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { CORPS_SUGGESTIONS, fieldLabel, missingCustomerProfiles, type AcceptedDocument, type DocumentField } from "@shared/authorizations";
import { ShieldCheck } from "lucide-react";
import { useCallback, useState } from "react";

export type AuthorizationDocumentDraft = { type: string; number: string; issuer: string | null; validUntil: string | null; holderName: string | null; details: Partial<Record<DocumentField, string>> | null };
type DraftValues = { type: string; number: string; issuer: string; validUntil: string; fields: Partial<Record<DocumentField, string>> };

/**
 * Vente d'un produit réglementé : si le serveur réclame le document de l'acheteur, le demande (selon les documents
 * acceptés par le profil) puis relance la même opération ; le document est rangé dans la fiche du client.
 */
export function useAuthorizationPrompt() {
  const [pending, setPending] = useState<{ profiles: string[]; retry: (documents: AuthorizationDocumentDraft[]) => void } | null>(null);
  /** À appeler dans onError : renvoie true si l'erreur est prise en charge (dialogue ouvert). */
  const handle = useCallback((error: { message: string }, retry: (documents: AuthorizationDocumentDraft[]) => void) => {
    const profiles = missingCustomerProfiles(error.message);
    if (!profiles) return false;
    setPending({ profiles, retry });
    return true;
  }, []);
  const dialog = <AuthorizationDocumentsDialog profileNames={pending?.profiles ?? []} open={Boolean(pending)} onOpenChange={open => { if (!open) setPending(null); }} onConfirm={documents => { const retry = pending?.retry; setPending(null); retry?.(documents); }} />;
  return { handle, dialog };
}

/** Champs d'un document accepté (titulaire, matricule, corps…), réutilisés par la fiche client. */
export function DocumentFields({ accepted, values, onChange, idPrefix }: { accepted: AcceptedDocument; values: Partial<Record<DocumentField, string>>; onChange: (field: DocumentField, value: string) => void; idPrefix: string }) {
  if (!accepted.fields.length) return null;
  return <div className="grid gap-3 sm:grid-cols-2">
    {accepted.fields.map(field => <div key={field} className={field === "holderName" ? "sm:col-span-2" : ""}>
      <Label htmlFor={`${idPrefix}-${field}`} className="text-xs text-muted-foreground">{fieldLabel(field, accepted.holder)} *</Label>
      <Input id={`${idPrefix}-${field}`} list={field === "corps" ? `${idPrefix}-corps-list` : undefined} maxLength={160} value={values[field] ?? ""} onChange={event => onChange(field, event.target.value)} className="mt-1" />
      {field === "corps" && <datalist id={`${idPrefix}-corps-list`}>{CORPS_SUGGESTIONS.map(item => <option key={item} value={item} />)}</datalist>}
    </div>)}
  </div>;
}

export function documentComplete(accepted: AcceptedDocument | undefined, values: { number: string; fields: Partial<Record<DocumentField, string>> } | undefined) {
  return Boolean(accepted && values?.number.trim() && accepted.fields.every(field => values.fields[field]?.trim()));
}

export function toDocumentDraft(accepted: AcceptedDocument, values: DraftValues): AuthorizationDocumentDraft {
  const { holderName, ...details } = values.fields;
  const cleaned = Object.fromEntries(Object.entries(details).map(([key, value]) => [key, (value ?? "").trim()]).filter(([, value]) => value));
  return { type: accepted.type, number: values.number.trim(), issuer: values.issuer.trim() || null, validUntil: values.validUntil || null, holderName: holderName?.trim() || null, details: Object.keys(cleaned).length ? cleaned : null };
}

export function AuthorizationDocumentsDialog({ profileNames, open, onOpenChange, onConfirm }: { profileNames: string[]; open: boolean; onOpenChange: (open: boolean) => void; onConfirm: (documents: AuthorizationDocumentDraft[]) => void }) {
  const { data: profiles = [] } = trpc.authorizations.profiles.useQuery(undefined, { enabled: open });
  const [values, setValues] = useState<Record<string, DraftValues>>({});
  const wanted = profileNames.map(name => profiles.find(profile => profile.name === name)).filter((profile): profile is NonNullable<typeof profile> => Boolean(profile));
  const valueOf = (name: string, firstType: string) => values[name] ?? { type: firstType, number: "", issuer: "", validUntil: "", fields: {} };
  const set = (name: string, firstType: string, patch: Partial<DraftValues>) => setValues(current => ({ ...current, [name]: { ...valueOf(name, firstType), ...patch } }));
  const acceptedOf = (profile: (typeof wanted)[number]) => profile.acceptedDocuments.find(item => item.type === valueOf(profile.name, profile.acceptedDocuments[0]?.type ?? "").type) ?? profile.acceptedDocuments[0];
  const complete = wanted.length > 0 && wanted.every(profile => documentComplete(acceptedOf(profile), valueOf(profile.name, profile.acceptedDocuments[0]?.type ?? "")));
  const submit = () => {
    if (!complete) return;
    onConfirm(wanted.map(profile => toDocumentDraft(acceptedOf(profile)!, valueOf(profile.name, profile.acceptedDocuments[0]!.type))));
    setValues({});
  };
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-primary" />Document de l’acheteur</DialogTitle>
        <DialogDescription>Produit réglementé : enregistrez les références du document présenté. Il sera rangé dans la fiche du client et réutilisé tant qu’il est valable.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        {!wanted.length && <p className="text-sm text-faint">Chargement…</p>}
        {wanted.map(profile => {
          const firstType = profile.acceptedDocuments[0]?.type ?? "";
          const current = valueOf(profile.name, firstType);
          const accepted = acceptedOf(profile);
          const id = `doc-${profile.id}`;
          return <fieldset key={profile.id} className="grid gap-3 rounded-xl border border-border p-3">
            <legend className="px-1 text-sm font-semibold text-foreground">{profile.name}</legend>
            {profile.acceptedDocuments.length > 1 && <div role="radiogroup" aria-label="Document présenté" className="flex flex-wrap gap-2">{profile.acceptedDocuments.map(item => <button key={item.type} type="button" role="radio" aria-checked={current.type === item.type} onClick={() => set(profile.name, firstType, { type: item.type, fields: {} })} className={`rounded-lg border px-3 py-1.5 text-left text-xs font-medium ${current.type === item.type ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:border-primary/40"}`}>{item.type}<span className="block font-normal text-faint">{item.holder === "company" ? "Entreprise" : "Personne"}</span></button>)}</div>}
            {accepted && <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div><Label htmlFor={`${id}-number`} className="text-xs text-muted-foreground">N° {accepted.type.toLowerCase().startsWith("carte") ? "de carte" : "du document"} *</Label><Input id={`${id}-number`} value={current.number} onChange={event => set(profile.name, firstType, { number: event.target.value })} maxLength={120} className="mt-1" /></div>
                <div><Label htmlFor={`${id}-until`} className="text-xs text-muted-foreground">Valable jusqu’au</Label><Input id={`${id}-until`} type="date" value={current.validUntil} onChange={event => set(profile.name, firstType, { validUntil: event.target.value })} className="mt-1" /></div>
              </div>
              <DocumentFields accepted={accepted} idPrefix={id} values={current.fields} onChange={(field, value) => set(profile.name, firstType, { fields: { ...current.fields, [field]: value } })} />
              <div><Label htmlFor={`${id}-issuer`} className="text-xs text-muted-foreground">Délivré par</Label><Input id={`${id}-issuer`} value={current.issuer} onChange={event => set(profile.name, firstType, { issuer: event.target.value })} maxLength={160} placeholder="Ministère, état-major, médecin…" className="mt-1" /></div>
            </>}
          </fieldset>;
        })}
      </div>
      <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Annuler</Button><Button disabled={!complete} onClick={submit}><ShieldCheck className="mr-2 h-4 w-4" />Enregistrer et continuer</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

/** Badge du profil réglementaire d'un produit. */
export function AuthorizationBadge({ type, className = "" }: { type?: string | null; className?: string }) {
  if (!type) return null;
  return <span className={`inline-flex w-fit items-center gap-1 rounded-md bg-warning-soft px-1.5 py-0.5 text-xs font-medium text-warning ${className}`}><ShieldCheck className="h-3 w-3 shrink-0" />{type}</span>;
}
