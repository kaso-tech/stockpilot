import { useAuth } from "@/_core/hooks/useAuth";
import { LAYAWAY_OUTCOME_LABELS, LAYAWAY_OUTCOMES, type LayawayOutcome } from "@shared/installments";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ReminderSettingsForm } from "@/components/settings/ReminderSettingsForm";
import { trpc } from "@/lib/trpc";
import { ChevronLeft, ChevronRight, Save } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Link } from "wouter";
import { Restricted } from "./AuditLog";
import { currencyLabel } from "@/lib/format";
import { ContractSettingsForm } from "@/components/StaffContract";

/**
 * Pages de réglage, une par module : uniquement la configuration du module.
 * L’activation se fait seulement dans Paramètres › Modules.
 */
function ModuleConfigPage({ title, description, enabled, workLink, children }: { title: string; description: string; enabled: boolean | undefined; workLink?: { href: string; label: string }; children: ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== "admin") return <Restricted title={title} description="Ce réglage est réservé aux administrateurs." />;
  return <div className="mx-auto max-w-3xl space-y-6">
    <Link href="/parametres/modules" className="inline-flex items-center gap-1 text-sm text-primary hover:underline"><ChevronLeft className="h-4 w-4" />Retour aux modules</Link>
    <header><h1 className="text-[22px] font-bold tracking-tight text-foreground">{title}</h1><p className="mt-1 text-sm text-muted-foreground">{description}</p></header>
    {enabled === false ? <Card className="gap-0 py-0"><CardContent className="p-6 text-sm text-muted-foreground">Ce module est désactivé. Activez-le dans <Link href="/parametres/modules" className="font-medium text-primary hover:underline">Paramètres › Modules</Link> pour le régler.</CardContent></Card>
      : enabled === undefined ? null
      : <Card className="gap-0 py-0"><CardContent className="p-6">{children}</CardContent></Card>}
    {enabled && workLink && <Link href={workLink.href} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">{workLink.label}<ChevronRight className="h-4 w-4" /></Link>}
  </div>;
}

/** Lots et péremption : délai d’alerte avant la date. */
export function SettingsLots() {
  const utils = trpc.useUtils();
  const { data } = trpc.productTypes.get.useQuery();
  const [days, setDays] = useState("");
  useEffect(() => { if (data) setDays(String(data.expiryAlertDays)); }, [data]);
  const value = Number(days);
  const invalid = !Number.isInteger(value) || value < 0 || value > 365;
  const save = trpc.productTypes.save.useMutation({ onSuccess: async () => { await utils.productTypes.invalidate(); void utils.expiry.invalidate(); toast.success("Délai d’alerte enregistré."); }, onError: error => toast.error(error.message) });
  return <ModuleConfigPage title="Lots et péremption" description="Quand un lot doit être signalé « à écouler » avant sa date de péremption." enabled={data ? data.enabled.includes("lot") : undefined} workLink={{ href: "/peremptions", label: "Voir les péremptions" }}>
    <div className="space-y-4">
      <div className="space-y-1.5"><Label htmlFor="expiry-alert-days">Alerte avant péremption (jours)</Label><div className="flex items-center gap-2"><Input id="expiry-alert-days" type="number" inputMode="numeric" min={0} max={365} className="w-28" value={days} onChange={event => setDays(event.target.value)} aria-invalid={invalid} /><span className="text-sm text-muted-foreground">jours avant la date</span></div></div>
      <p className="text-xs text-muted-foreground">Une catégorie peut avoir son propre délai, dans la page <Link href="/categories" className="font-medium text-primary hover:underline">Catégories</Link>.</p>
      <div className="flex justify-end"><Button disabled={!data || invalid || value === data.expiryAlertDays || save.isPending} onClick={() => data && save.mutate({ enabled: data.enabled, expiryAlertDays: value })}><Save className="h-4 w-4" />Enregistrer</Button></div>
    </div>
  </ModuleConfigPage>;
}

/** Crédit clients : délai par défaut et blocage en cas d’impayé échu. */
export function SettingsCredit() {
  const utils = trpc.useUtils();
  const { data } = trpc.customerCredit.settings.useQuery();
  const [term, setTerm] = useState("");
  const [block, setBlock] = useState(false);
  useEffect(() => { if (data) { setTerm(String(data.defaultPaymentTermDays)); setBlock(Boolean(data.blockCreditWhenOverdue)); } }, [data]);
  const save = trpc.customerCredit.saveSettings.useMutation({ onSuccess: async () => { await utils.customerCredit.invalidate(); toast.success("Crédit clients enregistré."); }, onError: error => toast.error(error.message) });
  const termValue = Math.min(365, Number(term || 0));
  const dirty = Boolean(data) && (termValue !== data!.defaultPaymentTermDays || block !== Boolean(data!.blockCreditWhenOverdue));
  return <ModuleConfigPage title="Crédit clients" description="Règles appliquées aux ventes à crédit. Le plafond et le délai propres à un client se règlent dans sa fiche." enabled={data?.enabled} workLink={{ href: "/creances", label: "Voir les créances" }}>
    <div className="space-y-4">
      <div className="space-y-1.5"><Label htmlFor="credit-term">Délai de paiement par défaut (jours)</Label><Input id="credit-term" inputMode="numeric" className="w-28" value={term} onChange={event => setTerm(event.target.value.replace(/\D/g, ""))} /></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={block} onChange={event => setBlock(event.target.checked)} /><span>Refuser un nouveau crédit au client qui a une facture échue impayée</span></label>
      <div className="flex justify-end"><Button disabled={!dirty || !term || save.isPending} onClick={() => save.mutate({ enabled: true, defaultPaymentTermDays: termValue, blockCreditWhenOverdue: block })}><Save className="h-4 w-4" />Enregistrer</Button></div>
      <InstallmentSettingsForm />
      <LayawaySettingsForm />
    </div>
  </ModuleConfigPage>;
}

/** Option du crédit clients : paiement en plusieurs fois (échéancier sur une facture) et frais éventuels. Éteinte par défaut. */
function InstallmentSettingsForm() {
  const utils = trpc.useUtils();
  const { data } = trpc.installments.settings.useQuery();
  const [enabled, setEnabled] = useState(false);
  const [feeMode, setFeeMode] = useState<"none" | "percent" | "fixed">("none");
  const [feeValue, setFeeValue] = useState("");
  useEffect(() => { if (data) { setEnabled(data.configured); setFeeMode(data.feeMode); setFeeValue(data.feeMode === "percent" ? String(data.feeValue / 100) : data.feeMode === "fixed" ? String(data.feeValue / 100) : ""); } }, [data]);
  const save = trpc.installments.saveSettings.useMutation({ onSuccess: async () => { await utils.installments.invalidate(); toast.success("Paiement en plusieurs fois enregistré."); }, onError: error => toast.error(error.message) });
  const value = Math.round(Number((feeValue || "0").replace(",", ".")) * 100);
  const dirty = Boolean(data) && (enabled !== data!.configured || feeMode !== data!.feeMode || (feeMode !== "none" && value !== data!.feeValue));
  return <div className="space-y-3 border-t border-border pt-4">
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={enabled} onChange={event => setEnabled(event.target.checked)} /><span><span className="font-medium">Paiement en plusieurs fois</span><span className="block text-xs text-muted-foreground">Sur une facture non soldée : échéances datées ou paiement libre, rappels dans la cloche et sur WhatsApp, échéancier imprimable.</span></span></label>
    {enabled && <div className="grid gap-3 pl-6 sm:grid-cols-[200px_160px]">
      <div className="space-y-1.5"><Label htmlFor="inst-fee-mode">Frais de paiement échelonné</Label><select id="inst-fee-mode" value={feeMode} onChange={event => setFeeMode(event.target.value as typeof feeMode)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm"><option value="none">Aucun frais</option><option value="percent">Pourcentage du reste</option><option value="fixed">Montant fixe</option></select></div>
      {feeMode !== "none" && <div className="space-y-1.5"><Label htmlFor="inst-fee-value">{feeMode === "percent" ? "Taux (%)" : "Montant"}</Label><Input id="inst-fee-value" inputMode="decimal" value={feeValue} onChange={event => setFeeValue(event.target.value.replace(/[^\d.,]/g, ""))} /></div>}
      {feeMode !== "none" && <p className="text-xs text-muted-foreground sm:col-span-2">Proposés à chaque échéancier, le vendeur peut les retirer. Ils s’ajoutent à la facture et ne sont pas remboursés en cas de retour.</p>}
    </div>}
    <div className="flex justify-end"><Button variant="outline" disabled={!dirty || save.isPending || (feeMode !== "none" && !(value > 0))} onClick={() => save.mutate({ enabled, feeMode, feeValue: feeMode === "none" ? 0 : value })}><Save className="h-4 w-4" />Enregistrer</Button></div>
  </div>;
}

/** Mise de côté : le client verse à son rythme, le produit reste en magasin jusqu'au solde. Éteinte par défaut. */
function LayawaySettingsForm() {
  const utils = trpc.useUtils();
  const { data } = trpc.installments.settings.useQuery();
  const [enabled, setEnabled] = useState(false);
  const [days, setDays] = useState("30");
  const [modes, setModes] = useState<LayawayOutcome[]>(["refund", "retain", "voucher"]);
  const [rate, setRate] = useState("10");
  useEffect(() => { if (data) { setEnabled(data.layaway.configured); setDays(String(data.layaway.inactivityDays)); setModes(data.layaway.configuredModes); setRate(String(data.layaway.retentionBasisPoints / 100)); } }, [data]);
  const save = trpc.installments.saveLayawaySettings.useMutation({ onSuccess: async () => { await utils.installments.invalidate(); toast.success("Mise de côté enregistrée."); }, onError: error => toast.error(error.message) });
  const daysValue = Math.min(365, Math.max(1, Number(days) || 0));
  const rateValue = Math.round(Number((rate || "0").replace(",", ".")) * 100);
  const sameModes = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every(item => b.includes(item));
  const dirty = Boolean(data) && (enabled !== data!.layaway.configured || daysValue !== data!.layaway.inactivityDays || !sameModes(modes, data!.layaway.configuredModes) || (modes.includes("retain") && rateValue !== data!.layaway.retentionBasisPoints));
  const valid = Boolean(days) && modes.length > 0 && rateValue >= 0 && rateValue <= 10_000;
  const toggle = (mode: LayawayOutcome) => setModes(current => current.includes(mode) ? current.filter(item => item !== mode) : LAYAWAY_OUTCOMES.filter(item => item === mode || current.includes(item)));
  return <div className="space-y-3 border-t border-border pt-4">
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={enabled} onChange={event => setEnabled(event.target.checked)} /><span><span className="font-medium">Mise de côté (payer d’abord, retirer à la fin)</span><span className="block text-xs text-muted-foreground">Le produit reste en magasin, réservé au prix du jour. Le client verse à son rythme, reçoit un reçu à chaque versement et retire le produit au dernier.</span></span></label>
    {enabled && <div className="space-y-3 pl-6">
      <div className="space-y-1.5"><Label htmlFor="layaway-days">Alerte si aucun versement pendant (jours)</Label><Input id="layaway-days" inputMode="numeric" className="w-28" value={days} onChange={event => setDays(event.target.value.replace(/\D/g, "").slice(0, 3))} /></div>
      <fieldset className="space-y-1.5"><legend className="text-sm font-medium">Si le client abandonne, proposer :</legend>
        {LAYAWAY_OUTCOMES.map(mode => <label key={mode} className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={modes.includes(mode)} onChange={() => toggle(mode)} /><span>{LAYAWAY_OUTCOME_LABELS[mode].label}<span className="block text-xs text-muted-foreground">{LAYAWAY_OUTCOME_LABELS[mode].detail}{mode === "voucher" && data && !data.layaway.vouchersEnabled ? " Activez le module Avoirs pour le proposer." : ""}</span></span></label>)}
        {!modes.length && <p className="text-xs font-medium text-destructive">Gardez au moins une option.</p>}
      </fieldset>
      {modes.includes("retain") && <div className="space-y-1.5"><Label htmlFor="layaway-rate">Retenue (% des versements)</Label><Input id="layaway-rate" inputMode="decimal" className="w-28" value={rate} onChange={event => setRate(event.target.value.replace(/[^\d.,]/g, ""))} /></div>}
    </div>}
    <div className="flex justify-end"><Button variant="outline" disabled={!dirty || !valid || save.isPending} onClick={() => save.mutate({ enabled, inactivityDays: daysValue, modes, retentionBasisPoints: rateValue })}><Save className="h-4 w-4" />Enregistrer</Button></div>
  </div>;
}

/** Relances de paiement : calendrier, messages, minimum et e-mails automatiques. */
export function SettingsReminders() {
  const { data } = trpc.customerReminders.settings.useQuery();
  return <ModuleConfigPage title="Relances de paiement" description="Quand et comment les clients sont relancés : étapes avant et après l’échéance, ton des messages, envoi automatique des e-mails." enabled={data?.enabled} workLink={{ href: "/relances", label: "Relances du jour" }}>
    {data && <ReminderSettingsForm settings={data} />}
  </ModuleConfigPage>;
}

/** Fidélité : barème des points. */
export function SettingsLoyalty() {
  const utils = trpc.useUtils();
  const { data } = trpc.promotions.settings.useQuery();
  const [earn, setEarn] = useState(""); const [value, setValue] = useState(""); const [min, setMin] = useState("");
  useEffect(() => { if (data) { setEarn(String(data.loyalty.earnPerCents / 100)); setValue(String(data.loyalty.pointValueCents / 100)); setMin(String(data.loyalty.minRedeemPoints)); } }, [data]);
  const save = trpc.promotions.saveSettings.useMutation({ onSuccess: async () => { await utils.promotions.invalidate(); toast.success("Barème des points enregistré."); }, onError: error => toast.error(error.message) });
  const rules = { earnPerCents: Math.round(Number(earn) * 100), pointValueCents: Math.round(Number(value) * 100), minRedeemPoints: Math.round(Number(min)) };
  const valid = rules.earnPerCents >= 100 && rules.pointValueCents >= 1 && Number.isInteger(rules.minRedeemPoints) && rules.minRedeemPoints >= 0;
  const dirty = Boolean(data) && valid && (rules.earnPerCents !== data!.loyalty.earnPerCents || rules.pointValueCents !== data!.loyalty.pointValueCents || rules.minRedeemPoints !== data!.loyalty.minRedeemPoints);
  const rate = valid ? (rules.pointValueCents / rules.earnPerCents) * 100 : 0;
  const points = valid ? Math.floor(10_000_000 / rules.earnPerCents) : 0;
  return <ModuleConfigPage title="Fidélité" description="Combien de points le client gagne quand ses ventes sont payées, et ce qu’ils valent en remise." enabled={data?.loyalty.enabled} workLink={{ href: "/fidelite", label: "Clients fidèles" }}>
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5"><Label htmlFor="loyalty-earn">1 point tous les ({currencyLabel()})</Label><Input id="loyalty-earn" type="number" min={1} inputMode="numeric" value={earn} onChange={event => setEarn(event.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="loyalty-value">Valeur d’un point ({currencyLabel()})</Label><Input id="loyalty-value" type="number" min={0.01} step="any" inputMode="decimal" value={value} onChange={event => setValue(event.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="loyalty-min">Utilisables dès (points)</Label><Input id="loyalty-min" type="number" min={0} inputMode="numeric" value={min} onChange={event => setMin(event.target.value)} /></div>
      </div>
      {valid && <p className="text-xs text-muted-foreground">Le client récupère {rate.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} % de ce qu’il paie. Exemple : 100 000 F payés = {points} points = {(points * rules.pointValueCents / 100).toLocaleString("fr-FR")} F de remise.</p>}
      <div className="flex justify-end"><Button disabled={!dirty || save.isPending} onClick={() => data && save.mutate({ promotionsEnabled: data.promotionsEnabled, loyaltyEnabled: data.loyalty.enabled, ...rules })}><Save className="h-4 w-4" />Enregistrer</Button></div>
    </div>
  </ModuleConfigPage>;
}

/** Avoirs de monnaie : nominatif ou au porteur, durée de validité, remboursement des retours en avoir. */
export function SettingsVouchers() {
  const utils = trpc.useUtils();
  const { data } = trpc.changeVouchers.settings.useQuery();
  const [mode, setMode] = useState<"anonymous" | "optional" | "required">("optional");
  const [expiry, setExpiry] = useState("");
  const [onReturns, setOnReturns] = useState(true);
  useEffect(() => { if (data) { setMode(data.customerMode); setExpiry(data.expiryDays ? String(data.expiryDays) : ""); setOnReturns(data.onReturns); } }, [data]);
  const save = trpc.changeVouchers.saveSettings.useMutation({ onSuccess: async () => { await utils.changeVouchers.invalidate(); await utils.commerce.settings.invalidate(); toast.success("Avoirs enregistrés."); }, onError: error => toast.error(error.message) });
  const expiryDays = expiry ? Math.min(3650, Math.max(1, Number(expiry))) : null;
  const dirty = Boolean(data) && (mode !== data!.customerMode || expiryDays !== data!.expiryDays || onReturns !== data!.onReturns);
  const modes = [
    { value: "anonymous", label: "Au porteur", hint: "Utilisable par quiconque présente le bon. Le plus simple au comptoir." },
    { value: "optional", label: "Au nom du client s’il est connu", hint: "Nominatif quand un client est choisi sur la vente, sinon au porteur." },
    { value: "required", label: "Toujours nominatif", hint: "Un client doit être choisi sur la vente ; seul ce client pourra l’utiliser." },
  ] as const;
  return <ModuleConfigPage title="Avoirs de monnaie" description="Quand la caisse n’a pas la monnaie, le reste devient un bon (code et QR code imprimés sur le reçu) que le client utilise à sa prochaine visite." enabled={data?.enabled} workLink={{ href: "/avoirs", label: "Voir les avoirs" }}>
    <div className="space-y-5">
      <fieldset className="space-y-2"><legend className="mb-1 text-sm font-medium">À qui appartient l’avoir</legend>{modes.map(item => <label key={item.value} className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5"><input type="radio" name="voucher-mode" className="mt-0.5 accent-primary" checked={mode === item.value} onChange={() => setMode(item.value)} /><span><span className="font-medium">{item.label}</span><span className="block text-xs text-muted-foreground">{item.hint}</span></span></label>)}</fieldset>
      <div className="space-y-1.5"><Label htmlFor="voucher-expiry">Validité (jours)</Label><Input id="voucher-expiry" inputMode="numeric" className="w-28" value={expiry} placeholder="Illimitée" onChange={event => setExpiry(event.target.value.replace(/\D/g, ""))} /><p className="text-xs text-muted-foreground">Laissez vide pour des avoirs sans date limite.</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={onReturns} onChange={event => setOnReturns(event.target.checked)} /><span>Permettre de rembourser un retour de marchandise en avoir (au lieu de l’argent)</span></label>
      <div className="flex justify-end"><Button disabled={!dirty || save.isPending} onClick={() => save.mutate({ enabled: true, customerMode: mode, expiryDays, onReturns })}><Save className="h-4 w-4" />Enregistrer</Button></div>
    </div>
  </ModuleConfigPage>;
}

type AttendanceForm = { supervisorEnabled: boolean; managersCanClock: boolean; kioskEnabled: boolean; selfEnabled: boolean; photoMode: "off" | "optional" | "required"; gpsMode: "off" | "record" | "required"; gpsRadiusMeters: number | null; lateToleranceMinutes: number; autoCloseHours: number; payrollDeduction: boolean; missingAlertMinutes: number | null; recapTime: string | null };

/** Pointage : chaque façon de pointer s'active séparément ; photo et position restent facultatives. */
export function SettingsAttendance() {
  const utils = trpc.useUtils();
  const { data } = trpc.attendance.settings.useQuery();
  const { data: sites = [] } = trpc.attendance.sites.useQuery(undefined, { enabled: Boolean(data?.enabled) });
  const [form, setForm] = useState<AttendanceForm | null>(null);
  useEffect(() => { if (data) setForm({ supervisorEnabled: data.supervisorEnabled, managersCanClock: data.managersCanClock, kioskEnabled: data.kioskEnabled, selfEnabled: data.selfEnabled, photoMode: data.photoMode, gpsMode: data.gpsMode, gpsRadiusMeters: data.gpsRadiusMeters, lateToleranceMinutes: data.lateToleranceMinutes, autoCloseHours: data.autoCloseHours, payrollDeduction: data.payrollDeduction, missingAlertMinutes: data.missingAlertMinutes, recapTime: data.recapTime }); }, [data]);
  const save = trpc.attendance.saveSettings.useMutation({ onSuccess: async () => { await utils.attendance.invalidate(); toast.success("Pointage enregistré."); }, onError: error => toast.error(error.message) });
  const setSite = trpc.attendance.setSiteLocation.useMutation({ onSuccess: async () => { await utils.attendance.sites.invalidate(); toast.success("Position du site enregistrée."); }, onError: error => toast.error(error.message) });
  const set = <K extends keyof AttendanceForm>(key: K, value: AttendanceForm[K]) => setForm(current => current ? { ...current, [key]: value } : current);
  const dirty = Boolean(data && form) && (Object.keys(form!) as Array<keyof AttendanceForm>).some(key => form![key] !== (data as any)[key]);
  const noMode = form && !form.supervisorEnabled && !form.kioskEnabled && !form.selfEnabled;
  const locate = (warehouseId: number) => {
    if (!navigator.geolocation) return toast.error("Localisation indisponible sur cet appareil.");
    navigator.geolocation.getCurrentPosition(position => setSite.mutate({ warehouseId, latitude: position.coords.latitude, longitude: position.coords.longitude }), () => toast.error("Position refusée ou introuvable."), { enableHighAccuracy: true, timeout: 15_000 });
  };
  const check = (key: "supervisorEnabled" | "kioskEnabled" | "selfEnabled" | "managersCanClock" | "payrollDeduction", label: string, hint: string, id: string) => form && <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5"><input id={id} type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={form[key]} onChange={event => set(key, event.target.checked)} /><span><span className="font-medium text-foreground">{label}</span><span className="block text-xs text-muted-foreground">{hint}</span></span></label>;
  const radio = <K extends "photoMode" | "gpsMode">(key: K, options: ReadonlyArray<{ value: AttendanceForm[K]; label: string }>) => form && <div className="flex flex-wrap gap-2">{options.map(option => <label key={String(option.value)} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5"><input type="radio" className="accent-primary" name={key} checked={form[key] === option.value} onChange={() => set(key, option.value)} />{option.label}</label>)}</div>;
  return <ModuleConfigPage title="Pointage des agents" description="Arrivées, pauses et départs de l’équipe, comparés aux horaires prévus : retards, absences et heures travaillées." enabled={data?.enabled} workLink={{ href: "/pointage", label: "Ouvrir le pointage" }}>
    {form && <div className="space-y-6">
      <fieldset className="space-y-2"><legend className="mb-1 text-sm font-medium">Comment pointer (une ou plusieurs façons)</legend>
        {check("supervisorEnabled", "Par un responsable", "Le gérant du dépôt, l’administrateur ou un pointeur désigné pointe l’arrivée et le départ de chacun depuis son téléphone ou la caisse.", "att-supervisor")}
        {form.supervisorEnabled && <div className="ml-6">{check("managersCanClock", "Les gérants d’entreprise peuvent pointer pour tous", "Sinon, seuls l’administrateur et les pointeurs désignés (onglet Membres du pointage) le peuvent.", "att-managers")}</div>}
        {check("kioskEnabled", "Borne partagée avec code PIN", "Une tablette ou la caisse reste ouverte sur la borne : chacun touche son nom et tape son code.", "att-kiosk")}
        {check("selfEnabled", "Depuis son propre compte", "Chaque membre qui a un compte de connexion pointe lui-même depuis son téléphone.", "att-self")}
        {noMode && <p className="text-xs text-destructive">Choisissez au moins une façon de pointer.</p>}
      </fieldset>
      <div className="space-y-2"><p className="text-sm font-medium">Photo au pointage</p>{radio("photoMode", [{ value: "off", label: "Non" }, { value: "optional", label: "Facultative" }, { value: "required", label: "Obligatoire (borne et compte personnel)" }])}</div>
      <div className="space-y-2"><p className="text-sm font-medium">Position GPS</p>{radio("gpsMode", [{ value: "off", label: "Non" }, { value: "record", label: "Enregistrée si disponible" }, { value: "required", label: "Obligatoire depuis son compte" }])}
        {form.gpsMode !== "off" && <div className="space-y-3 rounded-lg border border-border p-3">
          <div className="flex flex-wrap items-center gap-2"><Label htmlFor="att-radius">Distance maximale au site</Label><Input id="att-radius" inputMode="numeric" className="w-24" placeholder="Aucune" value={form.gpsRadiusMeters ?? ""} onChange={event => { const value = event.target.value.replace(/\D/g, ""); set("gpsRadiusMeters", value ? Math.min(50_000, Number(value)) : null); }} /><span className="text-sm text-muted-foreground">mètres</span></div>
          <p className="text-xs text-muted-foreground">Contrôlée pour le pointage depuis son compte quand la position est obligatoire et que le site a une position. Enregistrez la position de chaque site en étant sur place.</p>
          <div className="divide-y divide-border rounded-md border border-border">{sites.map(site => <div key={site.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"><span className="font-medium">{site.name}</span><span className="flex items-center gap-2"><span className="text-xs text-muted-foreground">{site.latitude != null ? `${Number(site.latitude).toFixed(5)}, ${Number(site.longitude).toFixed(5)}` : "Position non enregistrée"}</span><Button size="sm" variant="outline" disabled={setSite.isPending} onClick={() => locate(site.id)}>Je suis sur place</Button>{site.latitude != null && <Button size="sm" variant="ghost" onClick={() => setSite.mutate({ warehouseId: site.id, latitude: null, longitude: null })}>Effacer</Button>}</span></div>)}</div>
        </div>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor="att-tolerance">Tolérance de retard (minutes)</Label><Input id="att-tolerance" inputMode="numeric" className="w-24" value={form.lateToleranceMinutes} onChange={event => set("lateToleranceMinutes", Math.min(240, Number(event.target.value.replace(/\D/g, "") || 0)))} /></div>
        <div className="space-y-1.5"><Label htmlFor="att-autoclose">Départ oublié après (heures)</Label><Input id="att-autoclose" inputMode="numeric" className="w-24" value={form.autoCloseHours} onChange={event => set("autoCloseHours", Math.min(48, Math.max(4, Number(event.target.value.replace(/\D/g, "") || 4))))} /><p className="text-xs text-muted-foreground">La journée est signalée et comptée jusqu’à la fin prévue de l’horaire ; corrigez-la si besoin.</p></div>
      </div>
      <div className="space-y-1.5"><Label htmlFor="att-missing">Alerter si un agent n’a pas pointé après (minutes)</Label><Input id="att-missing" inputMode="numeric" className="w-24" placeholder="Pas d’alerte" value={form.missingAlertMinutes ?? ""} onChange={event => { const value = event.target.value.replace(/\D/g, ""); set("missingAlertMinutes", value ? Math.min(240, Number(value)) : null); }} /><p className="text-xs text-muted-foreground">Compté depuis le début de son horaire. Les responsables de son site sont prévenus (cloche, son et notification de l’appareil) ; l’agent qui pointe lui-même reçoit un rappel. Laissez vide pour ne pas alerter.</p></div>
      <div className="space-y-1.5"><label className="flex items-center gap-2 text-sm font-medium"><input id="att-recap-on" type="checkbox" className="h-4 w-4 accent-primary" checked={form.recapTime !== null} onChange={event => set("recapTime", event.target.checked ? "19:00" : null)} />Récapitulatif de présence chaque soir</label>
        {form.recapTime !== null && <div className="flex items-center gap-2 pl-6"><Label htmlFor="att-recap">à partir de</Label><Input id="att-recap" type="time" className="w-32" value={form.recapTime} onChange={event => event.target.value && set("recapTime", event.target.value)} /></div>}
        <p className="pl-6 text-xs text-muted-foreground">Les responsables reçoivent dans la cloche le bilan du jour (présents, retards, absents, départs non pointés), avec le détail à partager sur WhatsApp, copier ou imprimer.</p></div>
      {check("payrollDeduction", "Retenir les absences sur la paie", "Paie du mois : salaire fixe × jours d’absence ÷ jours prévus (membres avec horaire). La retenue reste visible et modifiable avant validation.", "att-payroll")}
      <div className="flex justify-end"><Button disabled={!dirty || Boolean(noMode) || save.isPending} onClick={() => save.mutate({ enabled: true, ...form })}><Save className="h-4 w-4" />Enregistrer</Button></div>
    </div>}
  </ModuleConfigPage>;
}

/** Contrats de l'équipe : alerte avant la fin, préavis et indemnité proposés par défaut. */
export function SettingsContracts() {
  const { data } = trpc.staffContracts.settings.useQuery();
  return <ModuleConfigPage title="Contrats de l’équipe" description="Le contrat de chaque membre se saisit à sa création ou depuis sa fiche : type, durée, essai, préavis, indemnité de fin et durée de l’indemnité journalière." enabled={data?.enabled} workLink={{ href: "/agents", label: "Voir l’équipe" }}>
    <ContractSettingsForm />
  </ModuleConfigPage>;
}
