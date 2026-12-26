import { AuthorizationList } from "@/components/AuthorizationList";
import { ScanLink } from "@/components/AuthorizationPrompt";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/_core/hooks/useAuth";
import { downloadCsv } from "@/lib/csv";
import { formatQuantity } from "@shared/quantity";
import { withPdfSafeText } from "@/lib/pdfText";
import { trpc } from "@/lib/trpc";
import {
  COMPANY_AUTHORIZATION_SCOPE_LABELS, COMPANY_AUTHORIZATION_SCOPES, DOCUMENT_FIELDS_BY_HOLDER, DOCUMENT_TYPE_SUGGESTIONS, describeAuthorization, documentNumberLabel, fieldLabel,
  type AcceptedDocument, type CompanyAuthorizationScope, type DocumentField,
} from "@shared/authorizations";
import { can } from "@shared/permissions";
import { AlertTriangle, ArrowDownToLine, ArrowUpFromLine, Edit3, FileDown, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";

type ProfileForm = { id?: number; name: string; companyAuthorizationType: string; companyAuthorizationScope: CompanyAuthorizationScope; companyAuthorizationMonths: string; acceptedDocuments: AcceptedDocument[] };

/** Produits réglementés : profils, autorisations de l'entreprise, documents des acheteurs et registre des opérations. */
export default function Authorizations() {
  const { user } = useAuth();
  const { data: summary } = trpc.authorizations.summary.useQuery();
  const canBuy = can(user?.role, "purchasing.manage", user?.permissions);
  const canCatalog = can(user?.role, "catalog.manage", user?.permissions);
  const canRegister = can(user?.role, "sales.view", user?.permissions) && can(user?.role, "stock.view", user?.permissions);
  const [tab, setTab] = useState("profiles");
  return <div className="mx-auto max-w-5xl space-y-6">
    <header className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary"><ShieldCheck className="h-5 w-5" /></span><div><h1 className="text-[22px] font-bold tracking-tight text-foreground">Réglementations</h1><p className="text-sm text-muted-foreground">Produits soumis à autorisation : qui peut acheter, avec quel document, et le registre de chaque opération.</p></div></header>
    {summary && (summary.missing.length > 0 || summary.expiringSoon.length > 0) && <div className="space-y-2">
      {summary.missing.map(item => {
        const blocked = item.productCount > 0;
        const profiles = item.profiles.map(name => `« ${name} »`).join(", ");
        const both = item.operations === "la vente et l’achat";
        return <div key={item.type} className={`flex flex-col gap-2 rounded-xl border px-4 py-3 text-sm sm:flex-row sm:items-center ${blocked ? "border-destructive/25 bg-destructive-soft text-destructive" : "border-warning/30 bg-warning-soft text-foreground"}`}>
          <AlertTriangle className={`h-4 w-4 shrink-0 ${blocked ? "" : "text-warning"}`} />
          <p className="flex-1">{blocked
            ? <>Votre entreprise doit détenir une <strong>{item.type}</strong> en cours de validité : sans elle, {item.operations} de {item.productCount} produit{item.productCount > 1 ? "s" : ""} du profil {profiles} {both ? "sont bloqués" : "est bloquée"}.</>
            : <>Le profil {profiles} exige que votre entreprise détienne une <strong>{item.type}</strong>. Enregistrez-la avant d’y rattacher des produits, sinon {item.operations} de ces produits {both ? "seront bloqués" : "sera bloquée"}.</>}</p>
          {canBuy && <Button size="sm" variant={blocked ? "default" : "outline"} className="shrink-0" onClick={() => setTab("company")}>Enregistrer l’autorisation</Button>}
        </div>;
      })}
      {summary.expiringSoon.map(item => <p key={item.id} className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${item.urgent ? "border-destructive/25 bg-destructive-soft text-destructive" : "border-warning/30 bg-warning-soft text-warning"}`}><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{item.type} n° {item.number} expire le {item.validUntil?.split("-").reverse().join("/")} : pensez au renouvellement.</p>)}
    </div>}
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList className="flex w-full flex-wrap justify-start"><TabsTrigger value="profiles">Profils</TabsTrigger><TabsTrigger value="company">Entreprise</TabsTrigger><TabsTrigger value="buyers">Acheteurs</TabsTrigger>{canRegister && <TabsTrigger value="register">Registre</TabsTrigger>}</TabsList>
      <TabsContent value="profiles" className="mt-4"><ProfilesPanel canManage={canCatalog} /></TabsContent>
      <TabsContent value="company" className="mt-4"><Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-3 p-5">
        <div><h2 className="text-base font-semibold text-foreground">Autorisations de l’entreprise</h2><p className="text-sm text-muted-foreground">Agréments et autorisations délivrés à votre entreprise. Au renouvellement, ajoutez la nouvelle : l’ancienne reste dans l’historique.{summary?.requiredTypes.length ? ` Exigées par vos profils : ${summary.requiredTypes.join(", ")}.` : ""}</p></div>
        <AuthorizationList holder="company" canManage={canBuy} emptyText="Aucune autorisation enregistrée pour l’entreprise." />
      </CardContent></Card></TabsContent>
      <TabsContent value="buyers" className="mt-4"><Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-3 p-5">
        <div><h2 className="text-base font-semibold text-foreground">Documents des acheteurs</h2><p className="text-sm text-muted-foreground">Cartes professionnelles, agréments, ordonnances : enregistrés à la vente ou depuis la fiche du client.</p></div>
        <AuthorizationList holder="customer" canManage={false} emptyText="Aucun document d’acheteur enregistré." />
      </CardContent></Card></TabsContent>
      {canRegister && <TabsContent value="register" className="mt-4"><RegisterPanel /></TabsContent>}
    </Tabs>
  </div>;
}

function ProfilesPanel({ canManage }: { canManage: boolean }) {
  const utils = trpc.useUtils();
  const { data: profiles = [] } = trpc.authorizations.profiles.useQuery();
  const { data: templates = [] } = trpc.authorizations.templates.useQuery();
  const [form, setForm] = useState<ProfileForm | null>(null);
  const save = trpc.authorizations.saveProfile.useMutation({ onSuccess: async () => { await Promise.all([utils.authorizations.profiles.invalidate(), utils.authorizations.summary.invalidate(), utils.products.list.invalidate()]); setForm(null); toast.success("Profil enregistré."); }, onError: error => toast.error(error.message) });
  const remove = trpc.authorizations.removeProfile.useMutation({ onSuccess: async () => { await utils.authorizations.profiles.invalidate(); toast.success("Profil supprimé."); }, onError: error => toast.error(error.message) });
  const fromTemplate = (template?: (typeof templates)[number]): ProfileForm => template ? { name: template.name, companyAuthorizationType: template.companyAuthorizationType ?? "", companyAuthorizationScope: template.companyAuthorizationScope, companyAuthorizationMonths: template.companyAuthorizationMonths ? String(template.companyAuthorizationMonths) : "", acceptedDocuments: template.acceptedDocuments.map(item => ({ ...item, fields: [...item.fields] })) } : { name: "", companyAuthorizationType: "", companyAuthorizationScope: "both", companyAuthorizationMonths: "12", acceptedDocuments: [{ type: "", holder: "person", fields: ["holderName"] }] };
  const setDocument = (index: number, patch: Partial<AcceptedDocument>) => form && setForm({ ...form, acceptedDocuments: form.acceptedDocuments.map((item, position) => position === index ? { ...item, ...patch } : item) });
  const submit = () => {
    if (!form) return;
    const months = form.companyAuthorizationMonths.trim() ? Number(form.companyAuthorizationMonths) : null;
    if (months != null && (!Number.isInteger(months) || months < 1)) return toast.error("Durée de l’autorisation invalide.");
    if (form.acceptedDocuments.some(item => item.type.trim().length < 2)) return toast.error("Nommez chaque document accepté.");
    save.mutate({ ...(form.id ? { id: form.id } : {}), name: form.name, companyAuthorizationType: form.companyAuthorizationType.trim() || null, companyAuthorizationScope: form.companyAuthorizationScope, companyAuthorizationMonths: months, acceptedDocuments: form.acceptedDocuments });
  };
  return <div className="space-y-4">
    {canManage && <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-3 p-5">
      <div><h2 className="text-base font-semibold text-foreground">Nouveau profil</h2><p className="text-sm text-muted-foreground">Partez d’un modèle puis ajustez-le, ou créez le vôtre. Rattachez ensuite les produits concernés depuis leur fiche.</p></div>
      <div className="grid gap-2 sm:grid-cols-2">{templates.map(template => <button key={template.key} type="button" onClick={() => setForm(fromTemplate(template))} className="lift rounded-xl border border-border bg-background p-3 text-left hover:border-primary/40"><span className="block text-sm font-semibold text-foreground">{template.name}</span><span className="mt-0.5 block text-xs text-muted-foreground">{template.description}</span></button>)}
        <button type="button" onClick={() => setForm(fromTemplate())} className="lift flex items-center gap-2 rounded-xl border border-dashed border-border p-3 text-left text-sm font-medium text-primary hover:border-primary/40"><Plus className="h-4 w-4" />Profil personnalisé</button></div>
    </CardContent></Card>}
    {profiles.length ? profiles.map(profile => <Card key={profile.id} className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0"><h3 className="flex items-center gap-2 text-base font-semibold text-foreground"><ShieldCheck className="h-4 w-4 text-primary" />{profile.name}</h3><p className="mt-0.5 text-xs text-muted-foreground">{profile.productCount} produit(s) rattaché(s)</p></div>
        {canManage && <div className="flex gap-1"><Button variant="ghost" size="sm" onClick={() => setForm({ id: profile.id, name: profile.name, companyAuthorizationType: profile.companyAuthorizationType ?? "", companyAuthorizationScope: profile.companyAuthorizationScope, companyAuthorizationMonths: profile.companyAuthorizationMonths ? String(profile.companyAuthorizationMonths) : "", acceptedDocuments: profile.acceptedDocuments.map(item => ({ ...item, fields: [...item.fields] })) })}><Edit3 className="mr-1 h-4 w-4" />Modifier</Button><Button variant="ghost" size="sm" aria-label={`Supprimer ${profile.name}`} onClick={() => { if (window.confirm(`Supprimer le profil « ${profile.name} » ?`)) remove.mutate({ id: profile.id }); }}><Trash2 className="h-4 w-4 text-destructive" /></Button></div>}
      </div>
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-muted-foreground">Autorisation de l’entreprise</dt><dd className="text-foreground">{profile.companyAuthorizationScope === "none" || !profile.companyAuthorizationType ? "Non exigée" : `${profile.companyAuthorizationType} · ${COMPANY_AUTHORIZATION_SCOPE_LABELS[profile.companyAuthorizationScope].toLowerCase()}${profile.companyAuthorizationMonths ? ` · ${profile.companyAuthorizationMonths} mois` : ""}`}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Acheteurs acceptés (un document suffit)</dt><dd className="text-foreground">{profile.acceptedDocuments.map(item => `${item.type} (${item.holder === "company" ? "entreprise" : "personne"})`).join(" ou ")}</dd></div>
      </dl>
    </CardContent></Card>) : <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Aucun profil : créez-en un pour soumettre des produits à autorisation.</p>}
    <Dialog open={Boolean(form)} onOpenChange={open => { if (!open) setForm(null); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>{form?.id ? "Modifier le profil" : "Profil réglementaire"}</DialogTitle><DialogDescription>Ce que la loi exige pour ces produits : autorisation de votre entreprise et document de l’acheteur.</DialogDescription></DialogHeader>
        {form && <div className="grid gap-4">
          <div><Label htmlFor="profile-name" className="text-xs text-muted-foreground">Nom du profil *</Label><Input id="profile-name" maxLength={120} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} className="mt-1" placeholder="Ex. Équipements de sécurité" /></div>
          <fieldset className="grid gap-3 rounded-xl border border-border p-3"><legend className="px-1 text-sm font-semibold text-foreground">Autorisation de l’entreprise</legend>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px]">
              <div><Label htmlFor="profile-company-type" className="text-xs text-muted-foreground">Nom de l’autorisation</Label><Input id="profile-company-type" maxLength={80} value={form.companyAuthorizationType} onChange={event => setForm({ ...form, companyAuthorizationType: event.target.value })} className="mt-1" placeholder="Ex. Licence de commerce, agrément" /></div>
              <div><Label htmlFor="profile-scope" className="text-xs text-muted-foreground">Exigée</Label><select id="profile-scope" value={form.companyAuthorizationScope} onChange={event => setForm({ ...form, companyAuthorizationScope: event.target.value as CompanyAuthorizationScope })} className="mt-1 h-9 w-full rounded-md border border-border bg-card px-3 text-sm">{COMPANY_AUTHORIZATION_SCOPES.map(scope => <option key={scope} value={scope}>{COMPANY_AUTHORIZATION_SCOPE_LABELS[scope]}</option>)}</select></div>
            </div>
            {form.companyAuthorizationScope !== "none" && <div className="max-w-[200px]"><Label htmlFor="profile-months" className="text-xs text-muted-foreground">Durée habituelle (mois)</Label><Input id="profile-months" inputMode="numeric" value={form.companyAuthorizationMonths} onChange={event => setForm({ ...form, companyAuthorizationMonths: event.target.value.replace(/\D/g, "") })} className="mt-1" placeholder="12" /></div>}
          </fieldset>
          <fieldset className="grid gap-3 rounded-xl border border-border p-3"><legend className="px-1 text-sm font-semibold text-foreground">Documents acceptés de l’acheteur · un seul suffit</legend>
            {form.acceptedDocuments.map((item, index) => <div key={index} className="grid gap-2 rounded-lg bg-muted/40 p-3">
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_150px_auto]">
                <Input aria-label="Nom du document" maxLength={80} list={`document-types-${item.holder}`} value={item.type} onChange={event => setDocument(index, { type: event.target.value })} placeholder={item.holder === "company" ? "Ex. Agrément ou autorisation" : "Ex. Carte professionnelle, ordonnance"} />
                <select aria-label="Titulaire" value={item.holder} onChange={event => { const holder = event.target.value as "person" | "company"; const kept = item.fields.filter(field => DOCUMENT_FIELDS_BY_HOLDER[holder].includes(field)); setDocument(index, { holder, fields: kept.length ? kept : ["holderName"] }); }} className="h-9 rounded-md border border-border bg-card px-3 text-sm"><option value="person">Une personne</option><option value="company">Une entreprise</option></select>
                <Button variant="ghost" size="sm" disabled={form.acceptedDocuments.length === 1} aria-label="Retirer ce document" onClick={() => setForm({ ...form, acceptedDocuments: form.acceptedDocuments.filter((_, position) => position !== index) })}><Trash2 className="h-4 w-4" /></Button>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1"><span className="text-xs text-muted-foreground">À relever :</span><label className="flex items-center gap-1.5 text-xs text-foreground" title="Toujours demandé"><input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked disabled />{documentNumberLabel(item.type)}</label>{DOCUMENT_FIELDS_BY_HOLDER[item.holder].map(field => <label key={field} className="flex items-center gap-1.5 text-xs text-foreground"><input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked={item.fields.includes(field)} onChange={event => setDocument(index, { fields: event.target.checked ? [...item.fields, field] : item.fields.filter(value => value !== field) })} />{fieldLabel(field as DocumentField, item.holder)}</label>)}</div>
            </div>)}
            <Button variant="outline" size="sm" className="w-fit" disabled={form.acceptedDocuments.length >= 8} onClick={() => setForm({ ...form, acceptedDocuments: [...form.acceptedDocuments, { type: "", holder: "company", fields: ["holderName", "issuer", "validUntil"] }] })}><Plus className="mr-1 h-4 w-4" />Autre document accepté</Button>
            <p className="text-xs text-faint">Les informations cochées sont obligatoires à la saisie ; le numéro est toujours demandé.</p>
            {(["person", "company"] as const).map(holder => <datalist key={holder} id={`document-types-${holder}`}>{DOCUMENT_TYPE_SUGGESTIONS[holder].map(type => <option key={type} value={type} />)}</datalist>)}
          </fieldset>
        </div>}
        <DialogFooter><Button variant="outline" onClick={() => setForm(null)}>Annuler</Button><Button disabled={save.isPending} onClick={submit}>Enregistrer</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

function monthStart() { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`; }
function todayLocal() { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`; }
const dateTime = (value: Date | string) => new Date(value).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

function RegisterPanel() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayLocal());
  const [profileId, setProfileId] = useState("all");
  const { data: profiles = [] } = trpc.authorizations.profiles.useQuery();
  const { data: identity } = trpc.commerce.settings.get.useQuery();
  const valid = from <= to;
  const { data: rows = [], isLoading } = trpc.authorizations.register.useQuery({ from, to, ...(profileId !== "all" ? { profileId: Number(profileId) } : {}) }, { enabled: valid });
  const lines = useMemo(() => rows.map(row => ({
    ...row,
    when: dateTime(row.date),
    movement: row.direction === "exit" ? "Sortie (vente)" : "Entrée",
    quantityLabel: `${row.direction === "exit" ? "−" : "+"}${formatQuantity(row.quantity)} ${row.unit}`,
    serials: row.serialNumbers.join(", "),
    document: row.documents.map(item => describeAuthorization(item)).join(" | "),
    scanned: row.documents.some(item => item.scanUrl),
  })), [rows]);
  const headers = ["Date", "Mouvement", "Référence", "Profil", "Produit", "Réf. produit", "Quantité", "N° de série", "Acheteur / fournisseur", "Document de l’acheteur", "Scan joint", "Autorisation de l’entreprise", "Opérateur", "Entrepôt"];
  const table = lines.map(line => [line.when, line.movement, line.reference, line.profile, line.productName, line.productReference, line.quantityLabel, line.serials, line.party, line.document, line.direction === "exit" ? (line.scanned ? "Oui" : "Non") : "", line.companyAuthorization ?? "", line.userName, line.warehouseName]);
  const exportCsv = () => downloadCsv(`registre-reglemente-${from}-${to}.csv`, headers, table);
  const exportPdf = async () => {
    const { jsPDF } = await import("jspdf");
    const doc = withPdfSafeText(new jsPDF({ unit: "pt", format: "a4", orientation: "landscape" }));
    const left = 32; const right = 810; let y = 40;
    const columns = [{ label: "Date", x: left, width: 62 }, { label: "Mvt", x: 96, width: 34 }, { label: "Référence", x: 132, width: 92 }, { label: "Produit / n° de série", x: 226, width: 150 }, { label: "Qté", x: 378, width: 40 }, { label: "Acheteur / fournisseur", x: 420, width: 110 }, { label: "Document présenté", x: 532, width: 170 }, { label: "Autorisation entreprise", x: 704, width: 106 }];
    const head = () => {
      doc.setFontSize(13); doc.setTextColor(15, 23, 42); doc.text(`Registre des produits réglementés — ${identity?.companyName ?? ""}`, left, y); y += 14;
      doc.setFontSize(8); doc.setTextColor(90, 101, 115); doc.text(`Période du ${from.split("-").reverse().join("/")} au ${to.split("-").reverse().join("/")}${profileId !== "all" ? ` · ${profiles.find(profile => String(profile.id) === profileId)?.name ?? ""}` : ""} · ${lines.length} opération(s) · édité le ${dateTime(new Date())}`, left, y); y += 14;
      doc.setDrawColor(0, 123, 139); doc.line(left, y, right, y); y += 12; doc.setFontSize(7); doc.setTextColor(110, 120, 135); for (const column of columns) doc.text(column.label, column.x, y); y += 8;
    };
    head();
    for (const line of lines) {
      const cells = [line.when, line.direction === "exit" ? "Sortie" : "Entrée", line.reference, `${line.productName} (${line.productReference})${line.serials ? `\nN° ${line.serials}` : ""}`, line.quantityLabel, line.party, line.document ? `${line.document}${line.scanned ? " (scan joint)" : ""}` : "—", line.companyAuthorization ?? "—"];
      const wrapped = cells.map((cell, index) => doc.splitTextToSize(cell, columns[index]!.width - 4) as string[]);
      const height = Math.max(...wrapped.map(cell => cell.length)) * 8 + 6;
      if (y + height > 570) { doc.addPage(); y = 40; head(); }
      doc.setFontSize(7); doc.setTextColor(15, 23, 42);
      wrapped.forEach((cell, index) => doc.text(cell, columns[index]!.x, y));
      y += height; doc.setDrawColor(230, 232, 236); doc.line(left, y - 4, right, y - 4);
    }
    doc.save(`registre-reglemente-${from}-${to}.pdf`);
  };
  return <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-4 p-5">
    <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
      <div className="grid gap-3 sm:grid-cols-3">
        <div><Label htmlFor="register-from" className="text-xs text-muted-foreground">Du</Label><Input id="register-from" type="date" value={from} onChange={event => setFrom(event.target.value)} className="mt-1" /></div>
        <div><Label htmlFor="register-to" className="text-xs text-muted-foreground">Au</Label><Input id="register-to" type="date" value={to} onChange={event => setTo(event.target.value)} className="mt-1" /></div>
        <div><Label htmlFor="register-profile" className="text-xs text-muted-foreground">Profil</Label><select id="register-profile" value={profileId} onChange={event => setProfileId(event.target.value)} className="mt-1 h-9 w-full rounded-md border border-border bg-card px-3 text-sm"><option value="all">Tous les profils</option>{profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></div>
      </div>
      <div className="flex gap-2"><Button variant="outline" size="sm" disabled={!lines.length} onClick={exportCsv}><FileDown className="mr-1.5 h-4 w-4" />Excel (CSV)</Button><Button size="sm" disabled={!lines.length} onClick={() => void exportPdf()}><FileDown className="mr-1.5 h-4 w-4" />PDF</Button></div>
    </div>
    {!valid ? <p className="text-sm text-destructive">La date de début doit précéder la date de fin.</p> : isLoading ? <p className="py-8 text-center text-sm text-faint">Chargement du registre…</p> : lines.length ? <div className="divide-y divide-border rounded-xl border border-border">
      {lines.map((line, index) => <div key={`${line.direction}-${index}`} className="grid gap-1 p-3 text-sm sm:grid-cols-[150px_minmax(0,1fr)_minmax(0,1fr)]">
        <div><p className={`flex items-center gap-1 text-xs font-semibold ${line.direction === "exit" ? "text-destructive" : "text-success"}`}>{line.direction === "exit" ? <ArrowUpFromLine className="h-3.5 w-3.5" /> : <ArrowDownToLine className="h-3.5 w-3.5" />}{line.movement}</p><p className="text-xs text-muted-foreground">{line.when}</p>{line.saleId ? <Link href={`/factures/${line.saleId}`} className="text-xs font-medium text-primary hover:underline">{line.reference}</Link> : <p className="text-xs text-muted-foreground">{line.reference}</p>}</div>
        <div className="min-w-0"><p className="font-medium text-foreground">{line.productName} <span className="font-normal text-muted-foreground">{line.quantityLabel}</span></p><p className="text-xs text-muted-foreground">{line.profile}{line.serials ? ` · N° ${line.serials}` : ""}</p><p className="text-xs text-faint">{line.userName}{line.warehouseName ? ` · ${line.warehouseName}` : ""}</p></div>
        <div className="min-w-0"><p className="text-foreground">{line.party || "—"}</p>{line.document && <p className="text-xs text-muted-foreground">{line.document}</p>}{line.documents.map(item => <ScanLink key={`${item.type}-${item.number}`} url={item.scanUrl} />)}{line.companyAuthorization && <p className="text-xs text-faint">Entreprise : {line.companyAuthorization}</p>}</div>
      </div>)}
    </div> : <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">Aucune opération sur des produits réglementés pour cette période.</p>}
  </CardContent></Card>;
}
