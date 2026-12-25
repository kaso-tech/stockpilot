import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { stepLabel, TEMPLATE_VARIABLES, TONE_LABELS, type ReminderStep, type ReminderTone } from "@shared/customerReminders";
import type { inferRouterOutputs } from "@trpc/server";
import { ChevronRight, Plus, Save, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Link } from "wouter";
import type { AppRouter } from "../../../server/routers";
import { Restricted } from "./AuditLog";
import { SettingsPageHeader } from "@/components/settings/SettingsPageHeader";

const toCents = (value: string) => { const parsed = Number(value.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".")); return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : NaN; };

/** Paramètres › Clients et recouvrement › Relances : calendrier, messages, minimum et e-mails automatiques. */
export default function SettingsReminders() {
  const { user } = useAuth();
  const { data: settings } = trpc.customerReminders.settings.useQuery(undefined, { enabled: user?.role === "admin" });
  if (user?.role !== "admin") return <Restricted title="Relances de paiement" description="Ce réglage est réservé aux administrateurs." />;
  return <div className="mx-auto max-w-3xl space-y-6">
    <SettingsPageHeader title="Relances de paiement" description="Quand et comment les clients sont relancés : étapes avant et après l’échéance, ton des messages, envoi automatique des e-mails." />
    {settings ? <ReminderSettingsForm key={String(settings.enabled) + settings.steps.length} settings={settings} /> : null}
    {settings?.enabled && <Link href="/relances" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">Relances du jour<ChevronRight className="h-4 w-4" /></Link>}
  </div>;
}

type SettingsData = inferRouterOutputs<AppRouter>["customerReminders"]["settings"];
function ReminderSettingsForm({ settings }: { settings: SettingsData }) {
  const utils = trpc.useUtils();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [steps, setSteps] = useState<ReminderStep[]>(settings.steps);
  const [templates, setTemplates] = useState(settings.templates);
  const [tone, setTone] = useState<ReminderTone>("friendly");
  const [minAmount, setMinAmount] = useState(String(settings.minAmountCents / 100));
  const [emailAutomatic, setEmailAutomatic] = useState(settings.emailAutomatic);
  const [sendHour, setSendHour] = useState(settings.sendHour);
  const save = trpc.customerReminders.saveSettings.useMutation({ onSuccess: async result => { await utils.customerReminders.invalidate(); if (result.scheduleError) toast.warning(result.scheduleError, { duration: 9000 }); else toast.success("Réglages des relances enregistrés."); }, onError: error => toast.error(error.message) });
  const minCents = minAmount.trim() ? toCents(minAmount) : 0;
  const setStep = (index: number, patch: Partial<ReminderStep>) => setSteps(steps.map((step, i) => (i === index ? { ...step, ...patch } : step)));
  return <Card className="gap-0 py-0"><CardContent className="space-y-5 p-6">
      <p className="text-sm text-muted-foreground">Le calendrier part de l’échéance la plus ancienne due par le client. Une nouvelle dette, une fois la précédente réglée, repart du début.</p>
      <label className="flex items-center justify-between gap-3 rounded-xl border border-border p-3"><span><span className="font-medium text-foreground">Relances activées</span><span className="block text-xs text-muted-foreground">Affiche le menu « Relances » et la liste du jour.</span></span><Switch checked={enabled} onCheckedChange={setEnabled} /></label>
      <section className="space-y-2"><h3 className="text-sm font-semibold text-foreground">Calendrier</h3>
        {steps.map((step, index) => <div key={index} className="flex flex-wrap items-center gap-2">
          <Input aria-label="Jours par rapport à l’échéance" type="number" className="w-24" value={step.offsetDays} onChange={event => setStep(index, { offsetDays: Number(event.target.value) })} />
          <span className="w-44 text-xs text-muted-foreground">{stepLabel(step.offsetDays)}</span>
          <select aria-label="Ton" value={step.tone} onChange={event => setStep(index, { tone: event.target.value as ReminderTone })} className="h-9 rounded-md border border-border bg-card px-2 text-sm">{(Object.keys(TONE_LABELS) as ReminderTone[]).map(value => <option key={value} value={value}>{TONE_LABELS[value]}</option>)}</select>
          <Button size="icon" variant="ghost" aria-label="Retirer l’étape" disabled={steps.length === 1} onClick={() => setSteps(steps.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4 text-destructive" /></Button>
        </div>)}
        <div className="flex gap-2"><Button size="sm" variant="outline" disabled={steps.length >= 10} onClick={() => setSteps([...steps, { offsetDays: (steps[steps.length - 1]?.offsetDays ?? 0) + 15, tone: "firm" }])}><Plus className="mr-1.5 h-4 w-4" />Ajouter une étape</Button><Button size="sm" variant="ghost" onClick={() => setSteps(settings.defaults.steps)}>Calendrier par défaut</Button></div>
        <p className="text-xs text-muted-foreground">Nombre négatif = avant l’échéance, 0 = le jour même, positif = jours de retard.</p>
      </section>
      <section className="space-y-2"><h3 className="text-sm font-semibold text-foreground">Messages</h3>
        <div className="flex gap-1 rounded-lg bg-muted p-1">{(Object.keys(TONE_LABELS) as ReminderTone[]).map(value => <button key={value} type="button" onClick={() => setTone(value)} className={`rounded-md px-3 py-1 text-sm ${tone === value ? "bg-card font-medium shadow-sm" : "text-muted-foreground"}`}>{TONE_LABELS[value]}</button>)}</div>
        <Textarea aria-label={`Message ${TONE_LABELS[tone]}`} rows={8} value={templates[tone]} maxLength={1500} onChange={event => setTemplates({ ...templates, [tone]: event.target.value })} />
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">Variables :{TEMPLATE_VARIABLES.map(item => <button key={item} type="button" className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground" onClick={() => setTemplates({ ...templates, [tone]: `${templates[tone]}${item}` })}>{item}</button>)}<button type="button" className="ml-auto text-primary hover:underline" onClick={() => setTemplates({ ...templates, [tone]: settings.defaults.templates[tone] })}>Texte par défaut</button></div>
      </section>
      <section className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="min-amount" className="text-xs text-muted-foreground">Ne pas relancer en dessous de (FCFA)</Label><Input id="min-amount" inputMode="decimal" value={minAmount} onChange={event => setMinAmount(event.target.value)} /></div>
        <div className="rounded-xl border border-border p-3"><label className="flex items-center justify-between gap-2 text-sm font-medium text-foreground">E-mails automatiques<Switch checked={emailAutomatic} onCheckedChange={setEmailAutomatic} /></label>
          {emailAutomatic && <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">Chaque jour à<select aria-label="Heure d’envoi" value={sendHour} onChange={event => setSendHour(Number(event.target.value))} className="h-8 rounded-md border border-border bg-card px-1 text-sm text-foreground">{Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{hour} h</option>)}</select>(heure GMT)</div>}
          <p className="mt-1 text-xs text-muted-foreground">{settings.mailer ? "Les clients qui ont une adresse e-mail reçoivent leur relance sans action de votre part." : "L’envoi d’e-mails n’est pas configuré sur ce serveur."}</p>
        </div>
      </section>
      <div className="flex justify-end border-t border-border pt-4"><Button disabled={save.isPending || Number.isNaN(minCents)} onClick={() => save.mutate({ enabled, steps, templates, minAmountCents: minCents, emailAutomatic, sendHour })}><Save className="h-4 w-4" />Enregistrer</Button></div>
  </CardContent></Card>;
}
