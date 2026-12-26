import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/_core/hooks/useAuth";
import { formatCurrency, currencyLabel } from "@/lib/format";
import { whatsappLink } from "@/lib/quoteShare";
import { trpc } from "@/lib/trpc";
import { stepLabel, TEMPLATE_VARIABLES, TONE_LABELS, type ReminderStep, type ReminderTone } from "@shared/customerReminders";
import type { inferRouterOutputs } from "@trpc/server";
import { BellRing, CalendarCheck, Handshake, Mail, MessageCircle, MessageSquareText, PauseCircle, Phone, Plus, Send, Settings2, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Link } from "wouter";
import type { AppRouter } from "../../../server/routers";

type Queue = inferRouterOutputs<AppRouter>["customerReminders"]["queue"];
type Due = Queue["due"][number];
const TONE_STYLE: Record<ReminderTone, string> = { friendly: "bg-primary/10 text-primary", firm: "bg-warning-soft text-warning", final: "bg-destructive/10 text-destructive" };
const CHANNELS: Record<string, string> = { whatsapp: "WhatsApp", sms: "SMS", email: "E-mail", call: "Appel", visit: "Visite" };
const REASONS: Record<string, string> = { not_yet: "Prochaine relance", done: "Relancé, prochaine étape", paused: "En pause", promise: "Promesse en cours", below_minimum: "Montant sous le minimum", disabled: "Ne pas relancer" };
const frDay = (value: string) => value.split("-").reverse().join("/");
const toCents = (value: string) => { const parsed = Number(value.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".")); return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) : NaN; };
const plusDays = (days: number) => { const date = new Date(); date.setDate(date.getDate() + days); return date.toISOString().slice(0, 10); };
const smsLink = (phone: string, text: string) => `sms:${phone.replace(/[^\d+]/g, "")}?body=${encodeURIComponent(text)}`;

export default function Reminders() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.customerReminders.queue.useQuery();
  const { data: settings } = trpc.customerReminders.settings.useQuery();
  const [tab, setTab] = useState<"due" | "waiting" | "promises" | "history">("due");
  const [promiseFor, setPromiseFor] = useState<Due | null>(null);
  const [callFor, setCallFor] = useState<Due | null>(null);
  const [pauseFor, setPauseFor] = useState<Due | null>(null);
  const [editing, setEditing] = useState<Due | null>(null);
  const refresh = () => utils.customerReminders.invalidate();
  const onError = (error: { message: string }) => toast.error(error.message);
  const record = trpc.customerReminders.record.useMutation({ onSuccess: refresh, onError });
  const email = trpc.customerReminders.sendEmail.useMutation({ onSuccess: async () => { await refresh(); toast.success("E-mail de relance envoyé."); }, onError });
  const sendAll = trpc.customerReminders.sendAllEmails.useMutation({ onSuccess: async result => { await refresh(); toast.success(`${result.sent} e-mail(s) envoyé(s)${result.failed ? `, ${result.failed} échec(s)` : ""}.`); }, onError });
  const cancelPromise = trpc.customerReminders.cancelPromise.useMutation({ onSuccess: refresh, onError });
  const due = data?.due ?? [];
  const withEmail = due.filter(entry => entry.email).length;
  const isAdmin = user?.role === "admin";
  const openChannel = (entry: Due, channel: "whatsapp" | "sms", message = entry.message) => {
    window.open(channel === "whatsapp" ? whatsappLink(entry.phone, message) : smsLink(entry.phone ?? "", message), "_blank", "noopener");
    record.mutate({ customerId: entry.customerId, channel, message }, { onSuccess: () => toast.success(`Relance ${CHANNELS[channel]} notée pour ${entry.name}.`) });
  };

  return <div className="mx-auto max-w-5xl space-y-6">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary"><BellRing className="h-5 w-5" /></span><div><h1 className="text-[22px] font-bold tracking-tight text-foreground">Relances clients</h1><p className="text-sm text-muted-foreground">Chaque jour, les clients à relancer selon votre calendrier, avec le message prêt à envoyer.</p></div></div>
      <div className="flex flex-wrap gap-2">
        {settings?.mailer && withEmail > 0 && <Button variant="outline" disabled={sendAll.isPending} onClick={() => sendAll.mutate()}><Send className="mr-1.5 h-4 w-4" />Envoyer les e-mails ({withEmail})</Button>}
        {isAdmin && <Button variant="outline" asChild><Link href="/parametres/modules/relances"><Settings2 className="mr-1.5 h-4 w-4" />Réglages</Link></Button>}
      </div>
    </header>
    {data && !data.enabled && <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">Les relances sont désactivées. {isAdmin ? "Activez-les dans Paramètres › Modules." : "Demandez à l’administrateur de les activer."}</p>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[
        ["À relancer aujourd’hui", String(due.length), formatCurrency(due.reduce((sum, entry) => sum + entry.owedCents, 0))],
        ["Relances sur 7 jours", String(data?.stats.sentWeek ?? 0), data?.stats.failedWeek ? `${data.stats.failedWeek} échec(s)` : "envoyées ou notées"],
        ["Promesses en cours", String(data?.stats.openPromises ?? 0), formatCurrency(data?.stats.promisedCents ?? 0)],
        ["E-mails automatiques", settings?.emailAutomatic && settings.scheduled ? `Chaque jour à ${settings.sendHour} h` : "Non", settings?.lastRunSummary ? `Dernier envoi : ${settings.lastRunSummary}` : settings?.mailer ? "" : "Envoi d’e-mails non configuré"],
      ].map(([label, value, hint]) => <Card key={label} className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-bold text-foreground">{value}</p>{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</CardContent></Card>)}
    </div>
    <div className="flex gap-1 overflow-x-auto rounded-lg bg-muted p-1">{([["due", `À relancer (${due.length})`], ["waiting", "En attente"], ["promises", "Promesses"], ["history", "Historique"]] as const).map(([value, label]) => <button key={value} onClick={() => setTab(value)} className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium ${tab === value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>{label}</button>)}</div>

    {tab === "due" && (isLoading ? <p className="text-sm text-muted-foreground">Chargement…</p> : due.length ? <div className="space-y-3">{due.map(entry => {
      const tone = entry.state.due ? entry.state.step.tone : "friendly";
      return <Card key={entry.customerId} className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0"><Link href={`/clients/${entry.customerId}`} className="font-semibold text-foreground hover:underline">{entry.name}</Link><p className="text-xs text-muted-foreground">{entry.invoiceCount} facture(s){entry.items[0]?.daysLate ? ` · plus ancienne : ${entry.items[0].daysLate} j de retard` : entry.items[0] ? ` · échéance ${frDay(entry.items[0].dueDate)}` : ""}{entry.lastReminder ? ` · dernière relance ${new Date(entry.lastReminder.createdAt).toLocaleDateString("fr-FR")} (${CHANNELS[entry.lastReminder.channel]}${entry.lastReminder.automatic ? ", auto" : ""})` : ""}</p></div>
          <div className="flex w-full items-center justify-between gap-2 sm:block sm:w-auto sm:text-right"><p className="text-lg font-bold text-foreground">{formatCurrency(entry.owedCents)}</p><div className="flex gap-1 sm:justify-end"><Badge className={`border-0 ${entry.state.due && entry.state.brokenPromise ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground"}`}>{entry.stepLabel}</Badge><Badge className={`border-0 ${TONE_STYLE[tone]}`}>{TONE_LABELS[tone]}</Badge></div></div>
        </div>
        <button type="button" onClick={() => setEditing(entry)} className="block w-full whitespace-pre-line rounded-lg bg-muted/60 px-3 py-2 text-left text-xs text-foreground hover:bg-muted" title="Modifier le message avant l’envoi">{entry.message}</button>
        <div className="flex flex-wrap gap-2">
          {entry.phone && <Button size="sm" onClick={() => openChannel(entry, "whatsapp")}><MessageCircle className="mr-1.5 h-4 w-4" />WhatsApp</Button>}
          {entry.phone && <Button size="sm" variant="outline" onClick={() => openChannel(entry, "sms")}><MessageSquareText className="mr-1.5 h-4 w-4" />SMS</Button>}
          {entry.email && settings?.mailer && <Button size="sm" variant="outline" disabled={email.isPending} onClick={() => email.mutate({ customerId: entry.customerId })}><Mail className="mr-1.5 h-4 w-4" />E-mail</Button>}
          {entry.phone && <Button size="sm" variant="outline" asChild><a href={`tel:${entry.phone}`} onClick={() => setCallFor(entry)}><Phone className="mr-1.5 h-4 w-4" />Appeler</a></Button>}
          <Button size="sm" variant="outline" onClick={() => setPromiseFor(entry)}><Handshake className="mr-1.5 h-4 w-4" />Promesse</Button>
          <Button size="sm" variant="ghost" onClick={() => setPauseFor(entry)}><PauseCircle className="mr-1.5 h-4 w-4" />Pause</Button>
        </div>
        {!entry.phone && !entry.email && <p className="text-xs text-warning">Ni téléphone ni e-mail sur la fiche : ajoutez-en un, ou notez une visite avec « Appeler » une fois le numéro connu.</p>}
      </CardContent></Card>;
    })}</div> : <Card className="gap-0 border-dashed border-border bg-card py-0 shadow-none"><CardContent className="flex flex-col items-center gap-2 p-10 text-center"><CalendarCheck className="h-8 w-8 text-success" /><p className="font-medium text-foreground">Aucune relance à faire aujourd’hui.</p><p className="text-sm text-muted-foreground">Les clients dont l’échéance approche ou est dépassée apparaîtront ici.</p></CardContent></Card>)}

    {tab === "waiting" && <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="p-0">{data?.waiting.length ? <div className="divide-y divide-border">{data.waiting.map(row => <div key={row.customerId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
      <div><Link href={`/clients/${row.customerId}`} className="font-medium text-foreground hover:underline">{row.name}</Link><p className="text-xs text-muted-foreground">{REASONS[row.reason] ?? row.reason}{row.nextOn ? ` · le ${frDay(row.nextOn)}` : ""}{row.promise ? ` · ${formatCurrency(row.promise.amountCents)} promis pour le ${frDay(row.promise.promisedDate)}` : ""}{row.pausedUntil && row.reason === "paused" ? ` jusqu’au ${frDay(row.pausedUntil)}` : ""}</p></div>
      <p className="font-semibold">{formatCurrency(row.owedCents)}</p>
    </div>)}</div> : <p className="p-8 text-center text-sm text-muted-foreground">Aucun client en attente.</p>}</CardContent></Card>}

    {tab === "promises" && <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="p-0">{data?.promises.length ? <div className="divide-y divide-border">{data.promises.map(row => {
      const late = row.status === "open" && row.promisedDate < data.today;
      const label = row.status === "kept" ? ["Tenue", "bg-success-soft text-success"] : row.status === "broken" ? ["Non tenue", "bg-destructive/10 text-destructive"] : row.status === "cancelled" ? ["Annulée", "bg-muted text-muted-foreground"] : late ? ["Échue", "bg-destructive/10 text-destructive"] : ["En cours", "bg-warning-soft text-warning"];
      return <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
        <div><Link href={`/clients/${row.customerId}`} className="font-medium text-foreground hover:underline">{row.customerName}</Link><p className="text-xs text-muted-foreground">{formatCurrency(row.amountCents)} pour le {frDay(row.promisedDate)} · notée le {new Date(row.createdAt).toLocaleDateString("fr-FR")}{row.note ? ` · ${row.note}` : ""}</p></div>
        <div className="flex items-center gap-2"><Badge className={`border-0 ${label[1]}`}>{label[0]}</Badge>{row.status === "open" && <Button size="icon" variant="ghost" aria-label="Annuler la promesse" onClick={() => cancelPromise.mutate({ id: row.id })}><Trash2 className="h-4 w-4 text-destructive" /></Button>}</div>
      </div>;
    })}</div> : <p className="p-8 text-center text-sm text-muted-foreground">Aucune promesse de paiement.</p>}</CardContent></Card>}

    {tab === "history" && <HistoryList />}

    {promiseFor && <PromiseDialog entry={promiseFor} onClose={() => setPromiseFor(null)} />}
    {callFor && <CallDialog entry={callFor} onClose={() => setCallFor(null)} onPromise={() => { setPromiseFor(callFor); setCallFor(null); }} />}
    {pauseFor && <PauseDialog entry={pauseFor} onClose={() => setPauseFor(null)} />}
    {editing && <EditDialog entry={editing} mailer={Boolean(settings?.mailer)} onClose={() => setEditing(null)} onSend={(channel, message) => { const entry = editing; setEditing(null); if (channel === "email") email.mutate({ customerId: entry.customerId, message }); else openChannel(entry, channel, message); }} />}
  </div>;
}

function HistoryList() {
  const { data = [], isLoading } = trpc.customerReminders.history.useQuery();
  return <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="p-0">{isLoading ? <p className="p-6 text-sm text-muted-foreground">Chargement…</p> : data.length ? <div className="divide-y divide-border">{data.map(row => <details key={row.id} className="px-4 py-3 text-sm">
    <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2"><span><span className="font-medium text-foreground">{row.customerName}</span><span className="block text-xs text-muted-foreground">{new Date(row.createdAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })} · {CHANNELS[row.channel]}{row.automatic == null ? " (automatique)" : ""} · {stepLabel(row.stepOffset)}{row.note ? ` · ${row.note}` : ""}</span></span><span className="text-right"><span className="font-semibold">{formatCurrency(row.amountCents)}</span>{row.status === "failed" && <Badge className="ml-2 border-0 bg-destructive/10 text-destructive">Échec</Badge>}</span></summary>
    {row.message && <p className="mt-2 whitespace-pre-line rounded-lg bg-muted/60 px-3 py-2 text-xs">{row.message}</p>}{row.errorMessage && <p className="mt-1 text-xs text-destructive">{row.errorMessage}</p>}
  </details>)}</div> : <p className="p-8 text-center text-sm text-muted-foreground">Aucune relance pour le moment.</p>}</CardContent></Card>;
}

function EditDialog({ entry, mailer, onClose, onSend }: { entry: Due; mailer: boolean; onClose: () => void; onSend: (channel: "whatsapp" | "sms" | "email", message: string) => void }) {
  const [message, setMessage] = useState(entry.message);
  return <Dialog open onOpenChange={value => { if (!value) onClose(); }}>
    <DialogContent className="sm:max-w-lg">
      <DialogHeader><DialogTitle>Message pour {entry.name}</DialogTitle><DialogDescription>Ajustez le texte avant de l’envoyer. Le modèle reste inchangé.</DialogDescription></DialogHeader>
      <Textarea aria-label="Message" rows={10} value={message} onChange={event => setMessage(event.target.value)} />
      <DialogFooter className="flex-wrap gap-2">{entry.phone && <Button variant="outline" onClick={() => onSend("sms", message)}>SMS</Button>}{entry.email && mailer && <Button variant="outline" onClick={() => onSend("email", message)}>E-mail</Button>}{entry.phone && <Button onClick={() => onSend("whatsapp", message)}>WhatsApp</Button>}</DialogFooter>
    </DialogContent>
  </Dialog>;
}

function PromiseDialog({ entry, onClose }: { entry: Due; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [date, setDate] = useState(plusDays(7));
  const [amount, setAmount] = useState(String(entry.owedCents / 100));
  const [note, setNote] = useState("");
  const save = trpc.customerReminders.promise.useMutation({ onSuccess: async () => { await utils.customerReminders.invalidate(); toast.success("Promesse notée : pas de relance jusqu’à cette date."); onClose(); }, onError: error => toast.error(error.message) });
  const cents = toCents(amount);
  return <Dialog open onOpenChange={value => { if (!value) onClose(); }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>Promesse de paiement</DialogTitle><DialogDescription>{entry.name} doit {formatCurrency(entry.owedCents)}. Les relances s’arrêtent jusqu’à la date promise ; si le paiement n’arrive pas, le client revient en tête de liste.</DialogDescription></DialogHeader>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="promise-date" className="text-xs text-muted-foreground">Date promise</Label><Input id="promise-date" type="date" value={date} min={new Date().toISOString().slice(0, 10)} onChange={event => setDate(event.target.value)} /></div>
        <div><Label htmlFor="promise-amount" className="text-xs text-muted-foreground">Montant ({currencyLabel()})</Label><Input id="promise-amount" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></div>
      </div>
      <div className="flex flex-wrap gap-2">{[3, 7, 15, 30].map(days => <Button key={days} type="button" size="sm" variant="outline" onClick={() => setDate(plusDays(days))}>Dans {days} j</Button>)}</div>
      <div><Label htmlFor="promise-note" className="text-xs text-muted-foreground">Remarque</Label><Input id="promise-note" value={note} maxLength={500} onChange={event => setNote(event.target.value)} placeholder="Ex. paiera après la vente du marché" /></div>
      <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button disabled={Number.isNaN(cents) || !date || save.isPending} onClick={() => save.mutate({ customerId: entry.customerId, promisedDate: date, amountCents: cents, note: note.trim() || null })}>Enregistrer la promesse</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function CallDialog({ entry, onClose, onPromise }: { entry: Due; onClose: () => void; onPromise: () => void }) {
  const utils = trpc.useUtils();
  const [note, setNote] = useState("");
  const record = trpc.customerReminders.record.useMutation({ onSuccess: async () => { await utils.customerReminders.invalidate(); toast.success("Appel noté."); onClose(); }, onError: error => toast.error(error.message) });
  return <Dialog open onOpenChange={value => { if (!value) onClose(); }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>Appel à {entry.name}</DialogTitle><DialogDescription>Notez le résultat de l’appel. S’il promet de payer, enregistrez la promesse.</DialogDescription></DialogHeader>
      <div className="flex flex-wrap gap-2">{["Pas de réponse", "Paiera bientôt", "Conteste la facture", "Numéro injoignable"].map(item => <Button key={item} type="button" size="sm" variant={note === item ? "default" : "outline"} onClick={() => setNote(item)}>{item}</Button>)}</div>
      <Input aria-label="Résultat de l’appel" value={note} maxLength={500} onChange={event => setNote(event.target.value)} placeholder="Résultat de l’appel" />
      <DialogFooter className="flex-wrap gap-2"><Button variant="outline" onClick={onClose}>Fermer</Button><Button variant="outline" onClick={onPromise}><Handshake className="mr-1.5 h-4 w-4" />Il promet de payer</Button><Button disabled={!note.trim() || record.isPending} onClick={() => record.mutate({ customerId: entry.customerId, channel: "call", note: note.trim() })}>Noter l’appel</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function PauseDialog({ entry, onClose }: { entry: Due; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [until, setUntil] = useState(plusDays(7));
  const pause = trpc.customerReminders.pause.useMutation({ onSuccess: async () => { await utils.customerReminders.invalidate(); toast.success("Relances mises en pause."); onClose(); }, onError: error => toast.error(error.message) });
  return <Dialog open onOpenChange={value => { if (!value) onClose(); }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>Mettre en pause les relances</DialogTitle><DialogDescription>{entry.name} ne sera plus relancé pendant cette période. Rien ne change sur ses factures.</DialogDescription></DialogHeader>
      <div className="flex flex-wrap gap-2">{[7, 15, 30].map(days => <Button key={days} type="button" size="sm" variant={until === plusDays(days) ? "default" : "outline"} onClick={() => setUntil(plusDays(days))}>{days} jours</Button>)}</div>
      <div><Label htmlFor="pause-until" className="text-xs text-muted-foreground">Jusqu’au</Label><Input id="pause-until" type="date" value={until} onChange={event => setUntil(event.target.value)} /></div>
      <DialogFooter className="flex-wrap gap-2"><Button variant="ghost" className="text-destructive" onClick={() => pause.mutate({ customerId: entry.customerId, until: null, disabled: true })}>Ne plus jamais relancer</Button><Button variant="outline" onClick={onClose}>Annuler</Button><Button disabled={!until || pause.isPending} onClick={() => pause.mutate({ customerId: entry.customerId, until, disabled: false })}>Mettre en pause</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
