import { documentNumberLabel } from "@shared/authorizations";
import { DocumentFields, DocumentScanField, ScanLink, documentComplete, toDocumentDraft, type DocumentScan } from "@/components/AuthorizationPrompt";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { AUTHORIZATION_ALERT_DAYS, authorizationKey, describeAuthorization, suggestedValidUntil, type AcceptedDocument, type DocumentField } from "@shared/authorizations";
import { addDaysIso, todayIso } from "@shared/expiry";
import { Edit3, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";

type Row = { id: number; customerId: number | null; customerName?: string | null; type: string; number: string; issuer: string | null; issuedAt: string | null; validUntil: string | null; holderName: string | null; details: unknown; scanUrl?: string | null; scanName?: string | null; notes: string | null };
type Form = { id?: number; type: string; number: string; issuer: string; issuedAt: string; validUntil: string; notes: string; fields: Partial<Record<DocumentField, string>>; scan: DocumentScan | null };

const formatDate = (value: string) => value.split("-").reverse().join("/");

export function AuthorizationStatus({ validUntil }: { validUntil: string | null }) {
  const today = todayIso();
  if (!validUntil) return <span className="rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success">Sans date de fin</span>;
  if (validUntil < today) return <span className="rounded-full bg-destructive-soft px-2 py-0.5 text-xs font-semibold text-destructive">Expirée le {formatDate(validUntil)}</span>;
  if (validUntil <= addDaysIso(today, AUTHORIZATION_ALERT_DAYS)) return <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning">Expire le {formatDate(validUntil)}</span>;
  return <span className="rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success">Valable jusqu’au {formatDate(validUntil)}</span>;
}

/**
 * Autorisations de l'entreprise (vente, achat) ou documents d'un client. Sans `customerId` côté client : vue d'ensemble
 * en lecture, avec lien vers la fiche de chaque client.
 */
export function AuthorizationList({ holder, customerId, canManage, emptyText }: { holder: "company" | "customer"; customerId?: number; canManage: boolean; emptyText: string }) {
  const utils = trpc.useUtils();
  const { data: rows = [], isLoading } = trpc.authorizations.list.useQuery({ holder, ...(customerId ? { customerId } : {}) });
  const { data: profiles = [] } = trpc.authorizations.profiles.useQuery();
  const editable = canManage && (holder === "company" || Boolean(customerId));
  const [form, setForm] = useState<Form | null>(null);
  const [uploading, setUploading] = useState(0);
  // Types proposés : autorisations exigées de l'entreprise, ou documents acceptés des acheteurs.
  const companyTypes = Array.from(new Map(profiles.filter(profile => profile.companyAuthorizationType && profile.companyAuthorizationScope !== "none").map(profile => [authorizationKey(profile.companyAuthorizationType), { type: profile.companyAuthorizationType!, months: profile.companyAuthorizationMonths }])).values());
  const acceptedDocuments = Array.from(new Map(profiles.flatMap(profile => profile.acceptedDocuments).map(item => [authorizationKey(item.type), item as AcceptedDocument])).values());
  const typeOptions = holder === "company" ? companyTypes.map(item => item.type) : acceptedDocuments.map(item => item.type);
  const accepted = holder === "customer" && form ? acceptedDocuments.find(item => authorizationKey(item.type) === authorizationKey(form.type)) : undefined;
  const months = holder === "company" && form ? companyTypes.find(item => authorizationKey(item.type) === authorizationKey(form.type))?.months : null;
  const refresh = async () => { await Promise.all([utils.authorizations.list.invalidate(), utils.authorizations.summary.invalidate()]); };
  const save = trpc.authorizations.save.useMutation({ onSuccess: async () => { await refresh(); setForm(null); toast.success("Autorisation enregistrée."); }, onError: error => toast.error(error.message) });
  const remove = trpc.authorizations.remove.useMutation({ onSuccess: async () => { await refresh(); toast.success("Autorisation supprimée."); }, onError: error => toast.error(error.message) });
  const blank = (type = typeOptions[0] ?? ""): Form => ({ type, number: "", issuer: "", issuedAt: holder === "company" ? todayIso() : "", validUntil: "", notes: "", fields: {}, scan: null });
  const submit = () => {
    if (!form) return;
    if (form.type.trim().length < 2) return toast.error("Indiquez le type d’autorisation.");
    if (!form.number.trim()) return toast.error("Indiquez le numéro du document.");
    if (accepted && !documentComplete(accepted, form)) return toast.error("Complétez les informations demandées (marquées *).");
    const draft = accepted ? toDocumentDraft(accepted, form) : { type: form.type.trim(), number: form.number.trim(), issuer: form.issuer.trim() || null, validUntil: form.validUntil || null, holderName: null, details: null };
    save.mutate({ ...(form.id ? { id: form.id } : {}), holder, customerId: customerId ?? null, ...draft, scanUrl: form.scan?.url ?? null, scanName: form.scan?.name ?? null, issuer: form.issuer.trim() || null, issuedAt: form.issuedAt || null, notes: form.notes.trim() || null });
  };
  const edit = (row: Row) => { const details = (row.details ?? {}) as Partial<Record<DocumentField, string>>; setForm({ id: row.id, type: row.type, number: row.number, issuer: row.issuer ?? "", issuedAt: row.issuedAt ?? "", validUntil: row.validUntil ?? "", notes: row.notes ?? "", scan: row.scanUrl ? { url: row.scanUrl, name: row.scanName ?? "Scan du document" } : null, fields: { ...details, ...(row.holderName ? { holderName: row.holderName } : {}) } }); };
  // Renouvellement : nouvelle autorisation du même type ; l'ancienne reste dans l'historique.
  const renew = (row: Row) => setForm({ ...blank(row.type), issuer: row.issuer ?? "", fields: {}, scan: null });
  return <div className="space-y-3">
    {editable && <div className="flex justify-end"><Button size="sm" disabled={!typeOptions.length && holder === "customer"} onClick={() => setForm(blank())}><Plus className="mr-1.5 h-4 w-4" />{holder === "company" ? "Ajouter une autorisation" : "Ajouter un document"}</Button></div>}
    {isLoading ? <p className="py-6 text-center text-sm text-faint">Chargement…</p> : rows.length ? <div className="divide-y divide-border rounded-xl border border-border">
      {(rows as Row[]).map(row => <div key={row.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground"><ShieldCheck className="h-4 w-4 shrink-0 text-primary" />{row.type}<AuthorizationStatus validUntil={row.validUntil} /></p>
          <p className="mt-0.5 text-xs text-muted-foreground">{describeAuthorization({ ...row, type: "", details: row.details as Record<string, string> | null, validUntil: null }).replace(/^ n° /, "N° ")}{row.issuedAt ? ` · délivrée le ${formatDate(row.issuedAt)}` : ""}</p>
          <ScanLink url={row.scanUrl} className="mt-0.5" />
          {!customerId && holder === "customer" && row.customerId && <Link href={`/clients/${row.customerId}`} className="mt-0.5 inline-block text-xs font-medium text-primary hover:underline">{row.customerName ?? "Client"}</Link>}
        </div>
        {editable && <div className="flex shrink-0 gap-1">{holder === "company" && <Button variant="ghost" size="sm" onClick={() => renew(row)}><RefreshCw className="mr-1 h-4 w-4" />Renouveler</Button>}<Button variant="ghost" size="sm" aria-label={`Modifier ${row.type}`} onClick={() => edit(row)}><Edit3 className="h-4 w-4" /></Button><Button variant="ghost" size="sm" aria-label={`Supprimer ${row.type}`} disabled={remove.isPending} onClick={() => { if (window.confirm(`Supprimer « ${row.type} » n° ${row.number} ?`)) remove.mutate({ id: row.id }); }}><Trash2 className="h-4 w-4 text-destructive" /></Button></div>}
      </div>)}
    </div> : <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{emptyText}</p>}
    <Dialog open={Boolean(form)} onOpenChange={open => { if (!open) setForm(null); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{form?.id ? "Modifier" : holder === "company" ? "Autorisation de l’entreprise" : "Document de l’acheteur"}</DialogTitle><DialogDescription>{holder === "company" ? "Délivrée à l’entreprise (ministère, administration) : elle conditionne la vente et/ou l’achat des produits réglementés." : "Carte professionnelle, agrément, ordonnance… : il permet de vendre à ce client tant qu’il est valable."}</DialogDescription></DialogHeader>
        {form && <div className="grid gap-3">
          <div><Label htmlFor="authorization-type" className="text-xs text-muted-foreground">Type *</Label>
            {typeOptions.length ? <select id="authorization-type" value={form.type} onChange={event => setForm({ ...form, type: event.target.value, fields: {} })} className="mt-1 h-9 w-full rounded-md border border-border bg-card px-3 text-sm">{(typeOptions.includes(form.type) ? typeOptions : [form.type, ...typeOptions]).filter(Boolean).map(type => <option key={type} value={type}>{type}</option>)}</select>
              : <Input id="authorization-type" maxLength={80} value={form.type} onChange={event => setForm({ ...form, type: event.target.value })} className="mt-1" />}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="authorization-number" className="text-xs text-muted-foreground">{accepted ? documentNumberLabel(accepted.type) : "Numéro"} *</Label><Input id="authorization-number" maxLength={120} value={form.number} onChange={event => setForm({ ...form, number: event.target.value })} className="mt-1" /></div>
            {holder === "company" && <div><Label htmlFor="authorization-issued" className="text-xs text-muted-foreground">Délivrée le</Label><Input id="authorization-issued" type="date" value={form.issuedAt} onChange={event => setForm({ ...form, issuedAt: event.target.value, validUntil: form.validUntil || suggestedValidUntil(event.target.value, months) || "" })} className="mt-1" /></div>}
            <div><Label htmlFor="authorization-until" className="text-xs text-muted-foreground">Valable jusqu’au{accepted?.fields.includes("validUntil") ? " *" : ""}</Label><Input id="authorization-until" type="date" value={form.validUntil || (holder === "company" ? suggestedValidUntil(form.issuedAt, months) ?? "" : "")} onChange={event => setForm({ ...form, validUntil: event.target.value })} className="mt-1" />{months ? <p className="mt-1 text-xs text-faint">Durée habituelle : {months} mois.</p> : null}</div>
          </div>
          {accepted && <DocumentFields accepted={accepted} idPrefix="authorization" values={form.fields} onChange={(field, value) => setForm({ ...form, fields: { ...form.fields, [field]: value } })} />}
          <div><Label htmlFor="authorization-issuer" className="text-xs text-muted-foreground">Autorité de délivrance{accepted?.fields.includes("issuer") ? " *" : ""}</Label><Input id="authorization-issuer" maxLength={160} value={form.issuer} onChange={event => setForm({ ...form, issuer: event.target.value })} placeholder="Ministère, préfecture, autorité de contrôle…" className="mt-1" /></div>
          <DocumentScanField id="authorization-scan" value={form.scan} onChange={scan => setForm({ ...form, scan })} onBusy={busy => setUploading(count => count + (busy ? 1 : -1))} />
          <div><Label htmlFor="authorization-notes" className="text-xs text-muted-foreground">Note</Label><Input id="authorization-notes" maxLength={500} value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} className="mt-1" /></div>
        </div>}
        <DialogFooter><Button variant="outline" onClick={() => setForm(null)}>Annuler</Button><Button disabled={save.isPending || uploading > 0} onClick={() => { if (form && holder === "company" && !form.validUntil) { const suggested = suggestedValidUntil(form.issuedAt, months); if (suggested) { form.validUntil = suggested; } } submit(); }}>Enregistrer</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
