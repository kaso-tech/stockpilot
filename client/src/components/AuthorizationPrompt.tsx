import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { CORPS_SUGGESTIONS, DOCUMENT_COLUMN_FIELDS, documentNumberLabel, fieldLabel, missingCustomerProfiles, type AcceptedDocument, type DocumentField } from "@shared/authorizations";
import { compressDocumentScan } from "@/lib/productImage";
import { storedFileUrl } from "@/lib/storedFileUrl";
import { Camera, FileText, Loader2, ShieldCheck, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

export type AuthorizationDocumentDraft = { type: string; number: string; issuer: string | null; validUntil: string | null; holderName: string | null; details: Partial<Record<DocumentField, string>> | null; scanUrl?: string | null; scanName?: string | null };
export type DocumentScan = { url: string; name: string };
type DraftValues = { type: string; number: string; issuer: string; validUntil: string; fields: Partial<Record<DocumentField, string>>; scan?: DocumentScan | null };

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
  const shown = accepted.fields.filter(field => !DOCUMENT_COLUMN_FIELDS.includes(field));
  if (!shown.length) return null;
  return <div className="grid gap-3 sm:grid-cols-2">
    {shown.map(field => <div key={field} className={field === "holderName" ? "sm:col-span-2" : ""}>
      <Label htmlFor={`${idPrefix}-${field}`} className="text-xs text-muted-foreground">{fieldLabel(field, accepted.holder)} *</Label>
      <Input id={`${idPrefix}-${field}`} list={field === "corps" ? `${idPrefix}-corps-list` : undefined} maxLength={160} value={values[field] ?? ""} onChange={event => onChange(field, event.target.value)} className="mt-1" />
      {field === "corps" && <datalist id={`${idPrefix}-corps-list`}>{CORPS_SUGGESTIONS.map(item => <option key={item} value={item} />)}</datalist>}
    </div>)}
  </div>;
}

export function documentComplete(accepted: AcceptedDocument | undefined, values: { number: string; issuer?: string; validUntil?: string; fields: Partial<Record<DocumentField, string>> } | undefined) {
  const valueOf = (field: DocumentField) => field === "issuer" ? values?.issuer : field === "validUntil" ? values?.validUntil : values?.fields[field];
  return Boolean(accepted && values?.number.trim() && accepted.fields.every(field => valueOf(field)?.trim()));
}

export function toDocumentDraft(accepted: AcceptedDocument, values: DraftValues): AuthorizationDocumentDraft {
  const { holderName, ...details } = values.fields;
  const cleaned = Object.fromEntries(Object.entries(details).map(([key, value]) => [key, (value ?? "").trim()]).filter(([, value]) => value));
  return { type: accepted.type, number: values.number.trim(), issuer: values.issuer.trim() || null, validUntil: values.validUntil || null, holderName: holderName?.trim() || null, details: Object.keys(cleaned).length ? cleaned : null, ...(values.scan === undefined ? {} : { scanUrl: values.scan?.url ?? null, scanName: values.scan?.name ?? null }) };
}

export function AuthorizationDocumentsDialog({ profileNames, open, onOpenChange, onConfirm }: { profileNames: string[]; open: boolean; onOpenChange: (open: boolean) => void; onConfirm: (documents: AuthorizationDocumentDraft[]) => void }) {
  const { data: profiles = [] } = trpc.authorizations.profiles.useQuery(undefined, { enabled: open });
  const [values, setValues] = useState<Record<string, DraftValues>>({});
  const [uploading, setUploading] = useState(0);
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
                <div><Label htmlFor={`${id}-number`} className="text-xs text-muted-foreground">{documentNumberLabel(accepted.type)} *</Label><Input id={`${id}-number`} value={current.number} onChange={event => set(profile.name, firstType, { number: event.target.value })} maxLength={120} className="mt-1" /></div>
                <div><Label htmlFor={`${id}-until`} className="text-xs text-muted-foreground">Valable jusqu’au{accepted.fields.includes("validUntil") ? " *" : ""}</Label><Input id={`${id}-until`} type="date" value={current.validUntil} onChange={event => set(profile.name, firstType, { validUntil: event.target.value })} className="mt-1" /></div>
              </div>
              <DocumentFields accepted={accepted} idPrefix={id} values={current.fields} onChange={(field, value) => set(profile.name, firstType, { fields: { ...current.fields, [field]: value } })} />
              <div><Label htmlFor={`${id}-issuer`} className="text-xs text-muted-foreground">Autorité de délivrance{accepted.fields.includes("issuer") ? " *" : ""}</Label><Input id={`${id}-issuer`} value={current.issuer} onChange={event => set(profile.name, firstType, { issuer: event.target.value })} maxLength={160} placeholder="Ministère, état-major, médecin…" className="mt-1" /></div>
              <DocumentScanField id={`${id}-scan`} value={current.scan ?? null} onChange={scan => set(profile.name, firstType, { scan })} onBusy={busy => setUploading(count => count + (busy ? 1 : -1))} />
            </>}
          </fieldset>;
        })}
      </div>
      <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Annuler</Button><Button disabled={!complete || uploading > 0} onClick={submit}><ShieldCheck className="mr-2 h-4 w-4" />Enregistrer et continuer</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

/** Badge du profil réglementaire d'un produit. */
export function AuthorizationBadge({ type, className = "" }: { type?: string | null; className?: string }) {
  if (!type) return null;
  return <span className={`inline-flex w-fit items-center gap-1 rounded-md bg-warning-soft px-1.5 py-0.5 text-xs font-medium text-warning ${className}`}><ShieldCheck className="h-3 w-3 shrink-0" />{type}</span>;
}

/** Scan ou photo du document, facultatif : envoyé dès le choix, puis rattaché au document à l'enregistrement. */
export function DocumentScanField({ id, value, onChange, onBusy }: { id: string; value: DocumentScan | null; onChange: (scan: DocumentScan | null) => void; onBusy?: (busy: boolean) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const upload = trpc.authorizations.uploadScan.useMutation();
  const [busy, setBusy] = useState(false);
  const pick = async (file?: File) => {
    if (!file) return;
    setBusy(true); onBusy?.(true);
    try {
      const dataUrl = await compressDocumentScan(file);
      const result = await upload.mutateAsync({ dataUrl, filename: file.name.slice(0, 180) || "scan" });
      onChange({ url: result.url, name: result.filename });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Envoi du scan impossible.");
    } finally {
      setBusy(false); onBusy?.(false);
      if (input.current) input.current.value = "";
    }
  };
  return <div>
    <Label htmlFor={id} className="text-xs text-muted-foreground">Scan ou photo du document (facultatif)</Label>
    <input ref={input} id={id} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="sr-only" onChange={event => void pick(event.target.files?.[0])} />
    {value ? <div className="mt-1 flex items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
      <FileText className="h-4 w-4 shrink-0 text-primary" /><a href={storedFileUrl(value.url) ?? value.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-medium text-primary hover:underline">{value.name}</a>
      <Button type="button" variant="ghost" size="sm" aria-label="Retirer le scan" onClick={() => onChange(null)}><X className="h-4 w-4" /></Button>
    </div> : <Button type="button" variant="outline" size="sm" className="mt-1 w-full justify-center" disabled={busy} onClick={() => input.current?.click()}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Camera className="mr-2 h-4 w-4" />}{busy ? "Envoi…" : "Photographier ou joindre le document"}</Button>}
  </div>;
}

/** Lien « Voir le scan » d'un document enregistré. */
export function ScanLink({ url, className = "" }: { url?: string | null; className?: string }) {
  if (!url) return null;
  return <a href={storedFileUrl(url) ?? url} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline ${className}`}><FileText className="h-3.5 w-3.5" />Voir le scan</a>;
}
