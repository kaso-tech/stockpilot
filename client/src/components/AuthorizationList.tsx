import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { AUTHORIZATION_ALERT_DAYS, AUTHORIZATION_TYPE_SUGGESTIONS } from "@shared/authorizations";
import { addDaysIso, todayIso } from "@shared/expiry";
import { Edit3, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";

type Row = { id: number; customerId: number | null; customerName?: string | null; type: string; number: string; issuer: string | null; validUntil: string | null; notes: string | null };
type Form = { id?: number; type: string; number: string; issuer: string; validUntil: string; notes: string };

function formatDate(value: string) {
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

export function AuthorizationStatus({ validUntil }: { validUntil: string | null }) {
  const today = todayIso();
  if (!validUntil) return <span className="rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success">Sans date de fin</span>;
  if (validUntil < today) return <span className="rounded-full bg-destructive-soft px-2 py-0.5 text-xs font-semibold text-destructive">Expirée le {formatDate(validUntil)}</span>;
  if (validUntil <= addDaysIso(today, AUTHORIZATION_ALERT_DAYS)) return <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning">Expire le {formatDate(validUntil)}</span>;
  return <span className="rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success">Valable jusqu’au {formatDate(validUntil)}</span>;
}

/**
 * Autorisations de l'entreprise (achat) ou d'un client (vente). Sans `customerId` côté client : vue d'ensemble en lecture,
 * avec lien vers la fiche de chaque client.
 */
export function AuthorizationList({ holder, customerId, canManage, emptyText }: { holder: "company" | "customer"; customerId?: number; canManage: boolean; emptyText: string }) {
  const utils = trpc.useUtils();
  const { data: rows = [], isLoading } = trpc.authorizations.list.useQuery({ holder, ...(customerId ? { customerId } : {}) });
  const editable = canManage && (holder === "company" || Boolean(customerId));
  const [form, setForm] = useState<Form | null>(null);
  const refresh = async () => { await Promise.all([utils.authorizations.list.invalidate(), utils.authorizations.summary.invalidate()]); };
  const save = trpc.authorizations.save.useMutation({ onSuccess: async () => { await refresh(); setForm(null); toast.success("Autorisation enregistrée."); }, onError: error => toast.error(error.message) });
  const remove = trpc.authorizations.remove.useMutation({ onSuccess: async () => { await refresh(); toast.success("Autorisation supprimée."); }, onError: error => toast.error(error.message) });
  const submit = () => {
    if (!form) return;
    if (form.type.trim().length < 2) return toast.error("Indiquez le type d’autorisation.");
    if (!form.number.trim()) return toast.error("Indiquez le numéro du document.");
    save.mutate({ ...(form.id ? { id: form.id } : {}), holder, customerId: customerId ?? null, type: form.type.trim(), number: form.number.trim(), issuer: form.issuer.trim() || null, validUntil: form.validUntil || null, notes: form.notes.trim() || null });
  };
  return <div className="space-y-3">
    {editable && <div className="flex justify-end"><Button size="sm" onClick={() => setForm({ type: "", number: "", issuer: "", validUntil: "", notes: "" })}><Plus className="mr-1.5 h-4 w-4" />Ajouter une autorisation</Button></div>}
    {isLoading ? <p className="py-6 text-center text-sm text-faint">Chargement…</p> : rows.length ? <div className="divide-y divide-border rounded-xl border border-border">
      {(rows as Row[]).map(row => <div key={row.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground"><ShieldCheck className="h-4 w-4 shrink-0 text-primary" />{row.type}<AuthorizationStatus validUntil={row.validUntil} /></p>
          <p className="mt-0.5 text-xs text-muted-foreground">N° {row.number}{row.issuer ? ` · ${row.issuer}` : ""}{row.notes ? ` · ${row.notes}` : ""}</p>
          {!customerId && holder === "customer" && row.customerId && <Link href={`/clients/${row.customerId}`} className="mt-0.5 inline-block text-xs font-medium text-primary hover:underline">{row.customerName ?? "Client"}</Link>}
        </div>
        {editable && <div className="flex shrink-0 gap-1"><Button variant="ghost" size="sm" aria-label={`Modifier ${row.type}`} onClick={() => setForm({ id: row.id, type: row.type, number: row.number, issuer: row.issuer ?? "", validUntil: row.validUntil ?? "", notes: row.notes ?? "" })}><Edit3 className="h-4 w-4" /></Button><Button variant="ghost" size="sm" aria-label={`Supprimer ${row.type}`} disabled={remove.isPending} onClick={() => { if (window.confirm(`Supprimer l’autorisation « ${row.type} » n° ${row.number} ?`)) remove.mutate({ id: row.id }); }}><Trash2 className="h-4 w-4 text-destructive" /></Button></div>}
      </div>)}
    </div> : <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{emptyText}</p>}
    <Dialog open={Boolean(form)} onOpenChange={open => { if (!open) setForm(null); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{form?.id ? "Modifier l’autorisation" : "Nouvelle autorisation"}</DialogTitle><DialogDescription>{holder === "company" ? "Autorisation détenue par l’entreprise : elle permet d’acheter les produits réglementés de ce type." : "Document du client : il permet de lui vendre les produits réglementés de ce type tant qu’il est valable."}</DialogDescription></DialogHeader>
        {form && <div className="grid gap-3">
          <div><Label htmlFor="authorization-type" className="text-xs text-muted-foreground">Type d’autorisation *</Label><Input id="authorization-type" list="authorization-list-suggestions" maxLength={80} value={form.type} onChange={event => setForm({ ...form, type: event.target.value })} placeholder="Ex. Licence d’importation" className="mt-1" /><datalist id="authorization-list-suggestions">{AUTHORIZATION_TYPE_SUGGESTIONS.map(type => <option key={type} value={type} />)}</datalist><p className="mt-1 text-xs text-muted-foreground">Utilisez le même nom que sur les produits concernés.</p></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="authorization-number" className="text-xs text-muted-foreground">Numéro *</Label><Input id="authorization-number" maxLength={120} value={form.number} onChange={event => setForm({ ...form, number: event.target.value })} className="mt-1" /></div>
            <div><Label htmlFor="authorization-until" className="text-xs text-muted-foreground">Valable jusqu’au</Label><Input id="authorization-until" type="date" value={form.validUntil} onChange={event => setForm({ ...form, validUntil: event.target.value })} className="mt-1" /></div>
          </div>
          <div><Label htmlFor="authorization-issuer" className="text-xs text-muted-foreground">Délivrée par</Label><Input id="authorization-issuer" maxLength={160} value={form.issuer} onChange={event => setForm({ ...form, issuer: event.target.value })} placeholder="Ministère, médecin, préfecture…" className="mt-1" /></div>
          <div><Label htmlFor="authorization-notes" className="text-xs text-muted-foreground">Note</Label><Input id="authorization-notes" maxLength={500} value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} className="mt-1" /></div>
        </div>}
        <DialogFooter><Button variant="outline" onClick={() => setForm(null)}>Annuler</Button><Button disabled={save.isPending} onClick={submit}>Enregistrer</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
