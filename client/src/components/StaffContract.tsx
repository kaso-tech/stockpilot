import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { open, page } from "@/lib/customerOrderPrint";
import { currencyLabel, formatCurrency } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import {
  CONTRACT_TYPES, CONTRACT_TYPE_LABELS, CONTRACT_TYPE_SHORT, END_KINDS, END_KIND_LABELS, INDEMNITY_MODES, INDEMNITY_MODE_LABELS, addDays, allowanceEndDate, contractError, contractHasNoEnd,
  contractNeedsEnd, durationLabel, endAfterMonths, indemnityByDefault, indemnityRuleLabel, noticeByDefault,
  type AllowanceLimit, type ContractType, type EndKind, type IndemnityMode,
} from "@shared/staffContracts";
import { FileSignature, Printer, RefreshCw, RotateCcw, UserX } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

/** Saisie d'un contrat : les valeurs « × 100 » (montant, mois, pourcentage) sont tapées en unités lisibles. */
export type ContractFormState = {
  contractType: ContractType; startDate: string; durationMode: "months" | "date"; months: string; endDate: string;
  trial: boolean; trialDays: string; noticeDays: string; indemnityMode: IndemnityMode; indemnityValue: string;
  allowanceLimit: AllowanceLimit; allowanceDays: string; note: string;
};
type Defaults = { noticeDays: number; indemnityMode: IndemnityMode; indemnityValue: number; today: string };

export function blankContractForm(defaults: Defaults): ContractFormState {
  return {
    contractType: "cdd", startDate: defaults.today, durationMode: "months", months: "6", endDate: "", trial: false, trialDays: "30",
    noticeDays: String(defaults.noticeDays), indemnityMode: defaults.indemnityMode, indemnityValue: defaults.indemnityValue ? String(defaults.indemnityValue / 100) : "",
    allowanceLimit: "none", allowanceDays: "", note: "",
  };
}

type ContractRow = { contractType: string; startDate: string; endDate: string | null; trialEndDate: string | null; noticeDays: number; indemnityMode: string; indemnityValue: number; allowanceLimit: string; allowanceDays: number | null; note: string | null };
export function contractFormFrom(row: ContractRow): ContractFormState {
  return {
    contractType: row.contractType as ContractType, startDate: row.startDate, durationMode: "date", months: "", endDate: row.endDate ?? "",
    trial: Boolean(row.trialEndDate), trialDays: row.trialEndDate ? String(Math.round((Date.parse(row.trialEndDate) - Date.parse(row.startDate)) / 86_400_000) + 1) : "30",
    noticeDays: String(row.noticeDays), indemnityMode: row.indemnityMode as IndemnityMode, indemnityValue: row.indemnityValue ? String(row.indemnityValue / 100) : "",
    allowanceLimit: row.allowanceLimit as AllowanceLimit, allowanceDays: row.allowanceDays ? String(row.allowanceDays) : "", note: row.note ?? "",
  };
}

const num = (value: string) => Number(value.replace(",", ".").replace(/\s/g, "")) || 0;
/** Valeurs envoyées au serveur, ou une erreur lisible. */
export function contractTerms(form: ContractFormState) {
  const noEnd = contractHasNoEnd(form.contractType);
  const months = Math.round(num(form.months));
  const endDate = noEnd ? null : form.durationMode === "months" ? (months > 0 ? endAfterMonths(form.startDate, months) : null) : form.endDate || null;
  const trialEndDate = form.trial && num(form.trialDays) > 0 ? addDays(form.startDate, Math.round(num(form.trialDays)) - 1) : null;
  const terms = {
    contractType: form.contractType, startDate: form.startDate, endDate, trialEndDate,
    noticeDays: Math.round(num(form.noticeDays)), indemnityMode: form.indemnityMode, indemnityValue: form.indemnityMode === "none" ? 0 : Math.round(num(form.indemnityValue) * 100),
    allowanceLimit: form.allowanceLimit, allowanceDays: form.allowanceLimit === "days" ? Math.round(num(form.allowanceDays)) || null : null, note: form.note.trim() || null,
  };
  return { terms, error: contractError(terms) };
}

const unitOf = (mode: IndemnityMode) => mode === "fixed" ? currencyLabel() : mode === "percent_paid" ? "%" : "mois";
const frDay = (day: string | null | undefined) => day ? new Date(`${day}T00:00:00`).toLocaleDateString("fr-FR") : "—";

/** Champs du contrat, réutilisés à la création du membre, à la modification et au renouvellement. */
export function ContractFields({ form, setForm, hasDailyAllowance = true }: { form: ContractFormState; setForm: (form: ContractFormState) => void; hasDailyAllowance?: boolean }) {
  const set = (patch: Partial<ContractFormState>) => setForm({ ...form, ...patch });
  const { terms } = contractTerms(form);
  const noEnd = contractHasNoEnd(form.contractType);
  const allowanceEnd = allowanceEndDate({ allowanceLimit: form.allowanceLimit, allowanceDays: terms.allowanceDays, startDate: form.startDate, endDate: terms.endDate });
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Type de contrat</Label><Select value={form.contractType} onValueChange={value => set({ contractType: value as ContractType, ...(contractHasNoEnd(value as ContractType) && form.allowanceLimit === "contract" ? { allowanceLimit: "none" as const } : {}) })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{CONTRACT_TYPES.map(type => <SelectItem key={type} value={type}>{CONTRACT_TYPE_LABELS[type]}</SelectItem>)}</SelectContent></Select></div>
      <div className="space-y-1.5"><Label htmlFor="contract-start" className="text-xs text-muted-foreground">Début</Label><Input id="contract-start" type="date" value={form.startDate} onChange={event => set({ startDate: event.target.value })} /></div>
    </div>
    {!noEnd && <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="text-xs text-muted-foreground">Durée{contractNeedsEnd(form.contractType) ? "" : " (facultative)"}</span>
        <label className="flex items-center gap-1.5"><input type="radio" className="accent-primary" checked={form.durationMode === "months"} onChange={() => set({ durationMode: "months" })} />En mois</label>
        <label className="flex items-center gap-1.5"><input type="radio" className="accent-primary" checked={form.durationMode === "date"} onChange={() => set({ durationMode: "date" })} />Jusqu’à une date</label>
      </div>
      {form.durationMode === "months"
        ? <div className="flex items-center gap-2"><Input aria-label="Durée en mois" inputMode="numeric" className="w-24" value={form.months} placeholder={contractNeedsEnd(form.contractType) ? "6" : "Sans fin"} onChange={event => set({ months: event.target.value.replace(/\D/g, "") })} /><span className="text-sm text-muted-foreground">mois</span></div>
        : <Input aria-label="Date de fin" type="date" className="w-full sm:w-48" value={form.endDate} min={form.startDate} onChange={event => set({ endDate: event.target.value })} />}
      <p className="text-xs text-muted-foreground">{terms.endDate ? <>Fin le <b className="text-foreground">{frDay(terms.endDate)}</b> · {durationLabel(form.startDate, terms.endDate)}</> : "Sans date de fin."}</p>
    </div>}
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5"><label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={form.trial} onChange={event => set({ trial: event.target.checked })} />Période d’essai</label>
        {form.trial && <div className="flex items-center gap-2"><Input aria-label="Durée de l’essai en jours" inputMode="numeric" className="w-20" value={form.trialDays} onChange={event => set({ trialDays: event.target.value.replace(/\D/g, "") })} /><span className="text-xs text-muted-foreground">jours{terms.trialEndDate ? `, jusqu’au ${frDay(terms.trialEndDate)}` : ""}</span></div>}</div>
      <div className="space-y-1.5"><Label htmlFor="contract-notice" className="text-xs text-muted-foreground">Préavis</Label><div className="flex items-center gap-2"><Input id="contract-notice" inputMode="numeric" className="w-20" value={form.noticeDays} onChange={event => set({ noticeDays: event.target.value.replace(/\D/g, "") })} /><span className="text-xs text-muted-foreground">jours avant le départ</span></div></div>
    </div>
    <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Indemnité de fin de contrat</Label>
      <div className="flex flex-col gap-2 sm:flex-row"><Select value={form.indemnityMode} onValueChange={value => set({ indemnityMode: value as IndemnityMode })}><SelectTrigger className="w-full sm:flex-1"><SelectValue /></SelectTrigger><SelectContent>{INDEMNITY_MODES.map(mode => <SelectItem key={mode} value={mode}>{INDEMNITY_MODE_LABELS[mode]}</SelectItem>)}</SelectContent></Select>
        {form.indemnityMode !== "none" && <div className="flex items-center gap-2"><Input aria-label="Valeur de l’indemnité" inputMode="decimal" className="w-28" value={form.indemnityValue} onChange={event => set({ indemnityValue: event.target.value.replace(/[^\d.,]/g, "") })} /><span className="text-sm text-muted-foreground">{unitOf(form.indemnityMode)}</span></div>}</div>
      {form.indemnityMode !== "none" && <p className="text-xs text-muted-foreground">Calculée à la fin du contrat et ajoutée à la paie du mois de départ (modifiable à ce moment).</p>}
    </div>
    {hasDailyAllowance && <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Indemnité journalière (repas, transport) versée</Label>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center"><Select value={form.allowanceLimit} onValueChange={value => set({ allowanceLimit: value as AllowanceLimit })}><SelectTrigger className="w-full sm:w-64"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Sans limite</SelectItem><SelectItem value="contract" disabled={!terms.endDate}>Jusqu’à la fin du contrat</SelectItem><SelectItem value="days">Pendant un nombre de jours</SelectItem></SelectContent></Select>
        {form.allowanceLimit === "days" && <div className="flex items-center gap-2"><Input aria-label="Nombre de jours d’indemnité" inputMode="numeric" className="w-20" value={form.allowanceDays} onChange={event => set({ allowanceDays: event.target.value.replace(/\D/g, "") })} /><span className="text-xs text-muted-foreground">jours</span></div>}</div>
      {allowanceEnd && <p className="text-xs text-muted-foreground">Dernier jour d’indemnité : <b className="text-foreground">{frDay(allowanceEnd)}</b>. Elle s’arrête d’elle-même dans À payer et dans la paie.</p>}
    </div>}
    <div className="space-y-1.5"><Label htmlFor="contract-note" className="text-xs text-muted-foreground">Note (facultatif)</Label><Input id="contract-note" value={form.note} maxLength={500} placeholder="Ex. poste, lieu de travail, conditions particulières" onChange={event => set({ note: event.target.value })} /></div>
  </div>;
}

/** Réglages du module (Paramètres › Modules › Contrats). */
export function ContractSettingsForm() {
  const utils = trpc.useUtils();
  const { data } = trpc.staffContracts.settings.useQuery();
  const [alertDays, setAlertDays] = useState("30");
  const [noticeDays, setNoticeDays] = useState("15");
  const [mode, setMode] = useState<IndemnityMode>("none");
  const [value, setValue] = useState("");
  useEffect(() => { if (data) { setAlertDays(String(data.alertDays)); setNoticeDays(String(data.noticeDays)); setMode(data.indemnityMode); setValue(data.indemnityValue ? String(data.indemnityValue / 100) : ""); } }, [data]);
  const save = trpc.staffContracts.saveSettings.useMutation({ onSuccess: async () => { await utils.staffContracts.invalidate(); toast.success("Réglages des contrats enregistrés."); }, onError: error => toast.error(error.message) });
  const payload = { enabled: true, alertDays: Math.min(180, Math.max(1, Math.round(num(alertDays)) || 30)), noticeDays: Math.min(365, Math.round(num(noticeDays))), indemnityMode: mode, indemnityValue: mode === "none" ? 0 : Math.round(num(value) * 100) };
  const dirty = Boolean(data) && (payload.alertDays !== data!.alertDays || payload.noticeDays !== data!.noticeDays || payload.indemnityMode !== data!.indemnityMode || payload.indemnityValue !== data!.indemnityValue);
  return <div className="space-y-5">
    <div className="space-y-1.5"><Label htmlFor="contract-alert">Prévenir avant la fin d’un contrat</Label><div className="flex items-center gap-2"><Input id="contract-alert" inputMode="numeric" className="w-20" value={alertDays} onChange={event => setAlertDays(event.target.value.replace(/\D/g, ""))} /><span className="text-sm text-muted-foreground">jours avant</span></div><p className="text-xs text-muted-foreground">Une alerte apparaît dans la cloche pour renouveler le contrat ou préparer le départ.</p></div>
    <fieldset className="space-y-3 rounded-lg border border-border p-4"><legend className="px-1 text-sm font-medium">Proposé par défaut à chaque nouveau contrat</legend>
      <div className="space-y-1.5"><Label htmlFor="contract-default-notice" className="text-xs text-muted-foreground">Préavis</Label><div className="flex items-center gap-2"><Input id="contract-default-notice" inputMode="numeric" className="w-20" value={noticeDays} onChange={event => setNoticeDays(event.target.value.replace(/\D/g, ""))} /><span className="text-sm text-muted-foreground">jours</span></div></div>
      <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Indemnité de fin de contrat</Label><div className="flex flex-col gap-2 sm:flex-row"><Select value={mode} onValueChange={next => setMode(next as IndemnityMode)}><SelectTrigger className="w-full sm:flex-1"><SelectValue /></SelectTrigger><SelectContent>{INDEMNITY_MODES.map(item => <SelectItem key={item} value={item}>{INDEMNITY_MODE_LABELS[item]}</SelectItem>)}</SelectContent></Select>
        {mode !== "none" && <div className="flex items-center gap-2"><Input aria-label="Valeur de l’indemnité par défaut" inputMode="decimal" className="w-28" value={value} onChange={event => setValue(event.target.value.replace(/[^\d.,]/g, ""))} /><span className="text-sm text-muted-foreground">{unitOf(mode)}</span></div>}</div></div>
      <p className="text-xs text-muted-foreground">Chaque contrat peut ensuite avoir ses propres conditions.</p>
    </fieldset>
    <div className="flex justify-end"><Button disabled={!dirty || save.isPending || (mode !== "none" && !(payload.indemnityValue > 0))} onClick={() => save.mutate(payload)}>Enregistrer</Button></div>
  </div>;
}

type Member = { beneficiaryType: "user" | "agent"; beneficiaryId: number; name: string; jobTitle?: string | null; hasDailyAllowance: boolean };
const PHASE: Record<string, { label: string; className: string }> = {
  upcoming: { label: "À venir", className: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300" },
  trial: { label: "En essai", className: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300" },
  active: { label: "En cours", className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  ending: { label: "Fin proche", className: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300" },
  expired: { label: "Arrivé à terme", className: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300" },
  notice: { label: "En préavis", className: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300" },
  ended: { label: "Terminé", className: "border-border bg-muted text-muted-foreground" },
};
export function contractBadge(phase: string, inNotice = false) { return PHASE[inNotice ? "notice" : phase] ?? PHASE.active!; }

/** Carte « Contrat » de la fiche d'un membre. N'apparaît que si le module est activé. */
export function ContractCard({ member }: { member: Member }) {
  const utils = trpc.useUtils();
  const query = trpc.staffContracts.forMember.useQuery({ beneficiaryType: member.beneficiaryType, beneficiaryId: member.beneficiaryId });
  const { data: identity } = trpc.commerce.settings.get.useQuery();
  const [editor, setEditor] = useState<{ mode: "create" | "edit" | "renew"; form: ContractFormState } | null>(null);
  const [ending, setEnding] = useState(false);
  const refresh = async () => { await utils.staffContracts.invalidate(); await utils.commerce.agents.invalidate(); await utils.paymentDues.invalidate(); await utils.notifications.invalidate(); };
  const save = trpc.staffContracts.save.useMutation({ onSuccess: async () => { await refresh(); setEditor(null); toast.success("Contrat enregistré."); }, onError: error => toast.error(error.message) });
  const renew = trpc.staffContracts.renew.useMutation({ onSuccess: async () => { await refresh(); setEditor(null); toast.success("Contrat renouvelé."); }, onError: error => toast.error(error.message) });
  const reopen = trpc.staffContracts.reopen.useMutation({ onSuccess: async () => { await refresh(); toast.success("Fin de contrat annulée."); }, onError: error => toast.error(error.message) });
  const data = query.data;
  if (!data?.enabled) return null;
  const { current, history, settings, canManage } = data;
  const defaults = { noticeDays: settings.noticeDays, indemnityMode: settings.indemnityMode, indemnityValue: settings.indemnityValue, today: settings.today };
  const submit = () => {
    if (!editor) return;
    const { terms, error } = contractTerms(editor.form);
    if (error) return toast.error(error);
    if (editor.mode === "renew" && current) return renew.mutate({ contractId: current.id, terms });
    save.mutate({ beneficiaryType: member.beneficiaryType, beneficiaryId: member.beneficiaryId, contractId: editor.mode === "edit" && current ? current.id : null, terms });
  };
  const startRenew = () => {
    if (!current) return;
    const base = contractFormFrom(current);
    const start = current.endDate ? addDays(current.endDate, 1) : defaults.today;
    const months = current.endDate ? Math.max(1, Math.round((Date.parse(current.endDate) - Date.parse(current.startDate)) / (30.44 * 86_400_000))) : 6;
    setEditor({ mode: "renew", form: { ...base, startDate: start, durationMode: "months", months: String(months), trial: false } });
  };
  const print = () => { if (current && !printContract({ identity, member, contract: current })) toast.error("Autorisez les fenêtres pour imprimer."); };
  const badge = current ? contractBadge(current.phase, current.inNotice) : null;
  return <Card className="gap-0 border-border bg-card py-0"><CardContent className="space-y-4 p-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 font-semibold text-foreground"><FileSignature className="h-4 w-4 text-primary" />Contrat</h2>{badge && <Badge variant="outline" className={badge.className}>{badge.label}</Badge>}</div>
    {!current ? <div className="flex flex-col gap-3 rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between"><span>Aucun contrat en cours enregistré.</span>{canManage && <Button size="sm" onClick={() => setEditor({ mode: "create", form: blankContractForm(defaults) })}><FileSignature className="h-4 w-4" />Enregistrer le contrat</Button>}</div>
      : <>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Info label="Type" value={CONTRACT_TYPE_SHORT[current.contractType as ContractType] ?? current.contractType} />
          <Info label="Début" value={frDay(current.startDate)} />
          <Info label={current.inNotice ? "Départ le" : "Fin"} value={current.inNotice ? frDay(current.endedOn) : current.endDate ? frDay(current.endDate) : "Sans date de fin"} hint={!current.inNotice && current.endDate ? durationLabel(current.startDate, current.endDate) : undefined} />
          <Info label={current.inNotice ? "Reste" : current.daysLeft !== null && current.daysLeft !== undefined && current.daysLeft < 0 ? "Échu depuis" : "Reste"} value={current.daysLeft === null || current.daysLeft === undefined ? "—" : `${Math.abs(current.daysLeft)} jour${Math.abs(current.daysLeft) > 1 ? "s" : ""}`} />
          {current.trialEndDate && <Info label="Essai jusqu’au" value={frDay(current.trialEndDate)} />}
          <Info label="Préavis" value={current.noticeDays ? `${current.noticeDays} jours` : "Aucun"} />
          <Info label="Indemnité de fin" value={current.inNotice ? (current.indemnityDueCents ? formatCurrency(current.indemnityDueCents) : "Aucune") : indemnityRuleLabel({ indemnityMode: current.indemnityMode as IndemnityMode, indemnityValue: current.indemnityValue }, formatCurrency)} />
          {member.hasDailyAllowance && <Info label="Indemnité journalière" value={current.allowanceLimit === "none" ? "Sans limite" : `Jusqu’au ${frDay(allowanceEndDate({ allowanceLimit: current.allowanceLimit as AllowanceLimit, allowanceDays: current.allowanceDays, startDate: current.startDate, endDate: current.inNotice ? current.endedOn : current.endDate }))}`} />}
        </div>
        {current.inNotice && <p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">Fin annoncée le {frDay(current.noticeGivenOn)} ({END_KIND_LABELS[current.endKind as EndKind] ?? ""}). {current.endReason ? `Motif : ${current.endReason}.` : ""}</p>}
        {current.phase === "expired" && <p className="rounded-lg bg-rose-500/10 p-3 text-sm text-rose-800 dark:text-rose-200">La date de fin est passée : renouvelez le contrat ou enregistrez la fin.</p>}
        {current.note && <p className="text-sm text-muted-foreground">{current.note}</p>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={print}><Printer className="h-4 w-4" />Imprimer</Button>
          {canManage && !current.inNotice && <>
            <Button size="sm" variant="outline" onClick={() => setEditor({ mode: "edit", form: contractFormFrom(current) })}>Modifier</Button>
            <Button size="sm" variant="outline" onClick={startRenew}><RefreshCw className="h-4 w-4" />Renouveler</Button>
            <Button size="sm" variant="outline" className="text-rose-700 dark:text-rose-300" onClick={() => setEnding(true)}><UserX className="h-4 w-4" />Mettre fin</Button>
          </>}
          {canManage && current.inNotice && <Button size="sm" variant="outline" disabled={reopen.isPending} onClick={() => { if (window.confirm("Annuler la fin de ce contrat ? Il redeviendra en cours.")) reopen.mutate({ contractId: current.id }); }}><RotateCcw className="h-4 w-4" />Annuler la fin</Button>}
        </div>
      </>}
    {history.length > 0 && <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Contrats précédents ({history.length})</summary><ul className="mt-2 space-y-1.5">{history.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2"><span>{CONTRACT_TYPE_SHORT[row.contractType as ContractType] ?? row.contractType} · {frDay(row.startDate)} → {frDay(row.endedOn ?? row.endDate)}</span><span className="text-xs text-muted-foreground">{row.status === "renewed" ? "Renouvelé" : END_KIND_LABELS[row.endKind as EndKind] ?? "Terminé"}{row.indemnityDueCents ? ` · indemnité ${formatCurrency(row.indemnityDueCents)}` : ""}{canManage && row.status === "ended" && !current ? <button type="button" className="ml-2 text-primary hover:underline" onClick={() => { if (window.confirm("Annuler la fin de ce contrat ? Il redeviendra en cours.")) reopen.mutate({ contractId: row.id }); }}>Annuler la fin</button> : null}</span></li>)}</ul></details>}
    <Dialog open={Boolean(editor)} onOpenChange={value => !value && setEditor(null)}><DialogContent className="max-h-[90dvh] overflow-y-auto border-border bg-popover text-foreground"><DialogHeader><DialogTitle>{editor?.mode === "renew" ? "Renouveler le contrat" : editor?.mode === "edit" ? "Modifier le contrat" : "Contrat"} · {member.name}</DialogTitle></DialogHeader>
      {editor && <ContractFields form={editor.form} setForm={form => setEditor({ ...editor, form })} hasDailyAllowance={member.hasDailyAllowance} />}
      {editor?.mode === "renew" && current && <p className="text-xs text-muted-foreground">Le contrat actuel sera clos le {frDay(addDays(contractTerms(editor.form).terms.startDate, -1))}, sans indemnité de fin.</p>}
      <DialogFooter><Button variant="outline" onClick={() => setEditor(null)}>Annuler</Button><Button disabled={save.isPending || renew.isPending} onClick={submit}>{editor?.mode === "renew" ? "Renouveler" : "Enregistrer"}</Button></DialogFooter></DialogContent></Dialog>
    {current && !current.inNotice && <EndDialog open={ending} onClose={() => setEnding(false)} contract={current} member={member} today={defaults.today} onDone={refresh} />}
  </CardContent></Card>;
}

function Info({ label, value, hint }: { label: string; value: string; hint?: string }) { return <div><p className="text-xs text-faint">{label}</p><p className="mt-0.5 font-medium text-foreground">{value}</p>{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>; }

function EndDialog({ open: isOpen, onClose, contract, member, today, onDone }: { open: boolean; onClose: () => void; contract: { id: number; noticeDays: number; endDate: string | null; trialEndDate: string | null; phase: string; indemnityMode: string }; member: Member; today: string; onDone: () => Promise<void> }) {
  const initialKind: EndKind = contract.phase === "expired" ? "term" : contract.trialEndDate && contract.trialEndDate >= today ? "trial" : "employer";
  const [kind, setKind] = useState<EndKind>(initialKind);
  const [announced, setAnnounced] = useState(today);
  const [withNotice, setWithNotice] = useState(noticeByDefault(initialKind) && contract.noticeDays > 0);
  const [indemnity, setIndemnity] = useState<string | null>(null);
  const [payIndemnity, setPayIndemnity] = useState(indemnityByDefault(initialKind));
  const [reason, setReason] = useState("");
  const [deactivate, setDeactivate] = useState(true);
  useEffect(() => { if (isOpen) { setKind(initialKind); setAnnounced(initialKind === "term" && contract.endDate ? contract.endDate : today); setWithNotice(noticeByDefault(initialKind) && contract.noticeDays > 0); setPayIndemnity(indemnityByDefault(initialKind)); setIndemnity(null); setReason(""); setDeactivate(true); } }, [isOpen]);
  const preview = trpc.staffContracts.endPreview.useQuery({ contractId: contract.id, endKind: kind, noticeGivenOn: announced || today, withNotice }, { enabled: isOpen && Boolean(announced) });
  const terminate = trpc.staffContracts.terminate.useMutation({ onSuccess: async result => { await onDone(); onClose(); toast.success(`Fin du contrat enregistrée au ${frDay(result.endedOn)}.`); }, onError: error => toast.error(error.message) });
  const computed = preview.data?.indemnityCents ?? 0;
  const amount = !payIndemnity ? 0 : indemnity === null ? computed : Math.round(num(indemnity) * 100);
  const endedOn = preview.data?.endedOn ?? announced;
  const changeKind = (next: EndKind) => { setKind(next); setWithNotice(noticeByDefault(next) && contract.noticeDays > 0); setPayIndemnity(indemnityByDefault(next)); if (next === "term" && contract.endDate) setAnnounced(contract.endDate); };
  return <Dialog open={isOpen} onOpenChange={value => !value && onClose()}><DialogContent className="max-h-[90dvh] overflow-y-auto border-border bg-popover text-foreground"><DialogHeader><DialogTitle>Mettre fin au contrat · {member.name}</DialogTitle></DialogHeader>
    <div className="space-y-4">
      <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Raison</Label><Select value={kind} onValueChange={value => changeKind(value as EndKind)}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{END_KINDS.map(item => <SelectItem key={item} value={item}>{END_KIND_LABELS[item]}</SelectItem>)}</SelectContent></Select></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor="end-announced" className="text-xs text-muted-foreground">{withNotice ? "Annoncée le" : "Dernier jour"}</Label><Input id="end-announced" type="date" value={announced} onChange={event => setAnnounced(event.target.value)} /></div>
        {contract.noticeDays > 0 && <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={withNotice} onChange={event => setWithNotice(event.target.checked)} />Respecter le préavis ({contract.noticeDays} j)</label>}
      </div>
      <p className="rounded-lg bg-muted/60 p-3 text-sm">Départ effectif : <b>{frDay(endedOn)}</b>{endedOn > today ? " — le membre reste actif jusque-là." : "."}</p>
      <div className="space-y-2 rounded-lg border border-border p-3">
        <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="h-4 w-4 accent-primary" checked={payIndemnity} onChange={event => setPayIndemnity(event.target.checked)} />Verser une indemnité de fin de contrat</label>
        {payIndemnity && <>
          <div className="flex items-center gap-2"><Input aria-label="Montant de l’indemnité" inputMode="decimal" className="w-36" value={indemnity ?? String(computed / 100)} onChange={event => setIndemnity(event.target.value.replace(/[^\d.,]/g, ""))} /><span className="text-sm text-muted-foreground">{currencyLabel()}</span>{indemnity !== null && <button type="button" className="text-xs text-primary hover:underline" onClick={() => setIndemnity(null)}>Reprendre le calcul</button>}</div>
          <p className="text-xs text-muted-foreground">{contract.indemnityMode === "none" ? "Le contrat ne prévoit pas d’indemnité : saisissez un montant si vous en versez une." : `Calcul du contrat : ${formatCurrency(computed)}${preview.data && contract.indemnityMode === "percent_paid" ? ` (sur ${formatCurrency(preview.data.paidDuringContractCents)} versés)` : ""}${preview.data && contract.indemnityMode.startsWith("salary") ? ` (salaire de base ${formatCurrency(preview.data.monthlySalaryCents)})` : ""}.`} Ajoutée en prime à la paie de {new Date(`${endedOn}T00:00:00`).toLocaleDateString("fr-FR", { month: "long", year: "numeric" })}.</p>
        </>}
      </div>
      <div className="space-y-1.5"><Label htmlFor="end-reason" className="text-xs text-muted-foreground">Motif (facultatif)</Label><Input id="end-reason" maxLength={300} value={reason} onChange={event => setReason(event.target.value)} /></div>
      {endedOn <= today && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={deactivate} onChange={event => setDeactivate(event.target.checked)} />Désactiver la fiche (accès coupé, historique conservé)</label>}
      {member.hasDailyAllowance && <p className="text-xs text-muted-foreground">L’indemnité journalière s’arrête au {frDay(endedOn)}.</p>}
    </div>
    <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button className="bg-rose-600 text-white hover:bg-rose-700" disabled={terminate.isPending || !announced || preview.isLoading} onClick={() => terminate.mutate({ contractId: contract.id, endKind: kind, noticeGivenOn: announced, endedOn, indemnityCents: amount, reason: reason.trim() || null, deactivate: deactivate && endedOn <= today })}>Enregistrer la fin</Button></DialogFooter>
  </DialogContent></Dialog>;
}

const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

/** Fiche de contrat imprimable : conditions et signatures. */
function printContract({ identity, member, contract }: { identity: unknown; member: Member; contract: ContractRow & { trialEndDate: string | null } }) {
  const type = contract.contractType as ContractType;
  const rows: Array<[string, string]> = [
    ["Type de contrat", CONTRACT_TYPE_LABELS[type] ?? type],
    ["Début", frDay(contract.startDate)],
    ["Fin", contract.endDate ? `${frDay(contract.endDate)} (${durationLabel(contract.startDate, contract.endDate)})` : "Sans date de fin"],
    ...(contract.trialEndDate ? [["Période d’essai", `Jusqu’au ${frDay(contract.trialEndDate)}`] as [string, string]] : []),
    ["Préavis", contract.noticeDays ? `${contract.noticeDays} jours` : "Aucun"],
    ["Indemnité de fin de contrat", indemnityRuleLabel({ indemnityMode: contract.indemnityMode as IndemnityMode, indemnityValue: contract.indemnityValue }, formatCurrency)],
    ...(member.hasDailyAllowance ? [["Indemnité journalière", contract.allowanceLimit === "none" ? "Sans limite de durée" : `Jusqu’au ${frDay(allowanceEndDate({ allowanceLimit: contract.allowanceLimit as AllowanceLimit, allowanceDays: contract.allowanceDays, startDate: contract.startDate, endDate: contract.endDate }))}`] as [string, string]] : []),
  ];
  const body = `<div><h1>FICHE DE CONTRAT</h1><div class="meta">Éditée le ${escape(new Date().toLocaleDateString("fr-FR"))}</div></div></header>
    <div class="boxes"><div class="box"><h3>Membre de l’équipe</h3><b>${escape(member.name)}</b>${member.jobTitle ? `<br>${escape(member.jobTitle)}` : ""}</div></div>
    <table><tbody>${rows.map(([label, value]) => `<tr><td>${escape(label)}</td><td><b>${escape(value)}</b></td></tr>`).join("")}</tbody></table>
    ${contract.note ? `<div class="note">${escape(contract.note)}</div>` : ""}
    <div class="sign"><div><p>Pour l’entreprise</p><span class="muted">Nom et signature</span></div><div><p>Le membre de l’équipe</p><span class="muted">« Lu et approuvé », date, signature</span></div></div>`;
  return open(page(`Contrat ${member.name}`, identity as never, body));
}
