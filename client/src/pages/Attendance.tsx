import { useAuth } from "@/_core/hooks/useAuth";
import { currentGeo, KIND_BUTTON_LABELS, KIND_ICONS, KIND_TONES, PhotoCapture, STATE_LABELS, STATE_TONES } from "@/components/AttendanceCapture";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { ATTENDANCE_KIND_LABELS, ATTENDANCE_METHOD_LABELS, WEEKDAY_LABELS, allowedKinds, hoursLabel, recapSummary, recapText, type AttendanceDay, type AttendanceKind, type ShiftSlot } from "@shared/attendance";
import { whatsappLink } from "@/lib/quoteShare";
import { CalendarCheck, Clock3, Copy, Download, MessageCircle, Printer, MonitorSmartphone, Plus, Settings2, Trash2, UserPlus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Link, useSearch } from "wouter";

type Tab = "today" | "recap" | "report" | "members";
const STATUS_LABELS: Record<AttendanceDay["status"], string> = { present: "Présent", late: "En retard", absent: "Absent", off: "Repos", open: "En cours", incomplete: "Départ oublié" };
const STATUS_TONES: Record<AttendanceDay["status"], string> = { present: "text-success", late: "text-warning", absent: "text-destructive", off: "text-faint", open: "text-primary", incomplete: "text-warning" };

function useTime(timezone: string | undefined) {
  return useMemo(() => {
    const time = new Intl.DateTimeFormat("fr-FR", { timeZone: timezone || undefined, hour: "2-digit", minute: "2-digit" });
    const date = new Intl.DateTimeFormat("fr-FR", { timeZone: timezone || undefined, weekday: "short", day: "2-digit", month: "short" });
    return { time: (value: Date | string | null | undefined) => value ? time.format(new Date(value)) : "—", date: (value: Date | string) => date.format(new Date(value)) };
  }, [timezone]);
}
const monthStart = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`; };
const todayKey = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`; };

export default function Attendance() {
  const { user } = useAuth();
  const { data: settings, isLoading } = trpc.attendance.settings.useQuery();
  const search = useSearch();
  const recapParam = new URLSearchParams(search).get("recap");
  const [tab, setTab] = useState<Tab>(recapParam ? "recap" : "today");
  const [recapDay, setRecapDay] = useState(recapParam && /^\d{4}-\d{2}-\d{2}$/.test(recapParam) ? recapParam : todayKey());
  useEffect(() => { if (recapParam && /^\d{4}-\d{2}-\d{2}$/.test(recapParam)) { setTab("recap"); setRecapDay(recapParam); } }, [recapParam]);
  if (isLoading) return <p className="py-10 text-center text-sm text-faint">Chargement…</p>;
  if (!settings?.enabled) return <Card className="mx-auto max-w-xl gap-0 py-0"><CardContent className="p-6 text-sm text-muted-foreground">Le pointage n’est pas activé. {user?.role === "admin" && <>Activez-le dans <Link href="/parametres/modules" className="font-medium text-primary hover:underline">Paramètres › Modules</Link>.</>}</CardContent></Card>;
  const tabs: Array<{ id: Tab; label: string }> = settings.canReport ? [{ id: "today", label: "Aujourd’hui" }, { id: "recap", label: "Récapitulatif" }, { id: "report", label: "Rapport" }, ...(settings.canManage ? [{ id: "members" as const, label: "Membres et horaires" }] : [])] : [];
  return <div className="space-y-6">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 max-w-2xl"><h1 className="text-[22px] font-bold tracking-tight">Pointage</h1><p className="mt-1 text-sm text-muted-foreground">Arrivées, pauses et départs de l’équipe, comparés aux horaires prévus.</p></div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {settings.kioskEnabled && settings.scope && <Button asChild variant="outline"><Link href="/pointage/borne"><MonitorSmartphone className="h-4 w-4" />Ouvrir la borne</Link></Button>}
        {settings.canManage && <Button asChild variant="outline"><Link href="/parametres/modules/pointage"><Settings2 className="h-4 w-4" />Réglages</Link></Button>}
      </div>
    </div>
    {settings.selfEnabled && <MyAttendance timezone={settings.timezone} hideIfNotMember={settings.canReport} />}
    {tabs.length > 0 && <>
      <div className="flex gap-1 border-b border-border">{tabs.map(item => <button key={item.id} type="button" onClick={() => setTab(item.id)} className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === item.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{item.label}</button>)}</div>
      {tab === "today" && <TodayTab timezone={settings.timezone} gps={settings.gpsMode !== "off"} />}
      {tab === "report" && <ReportTab timezone={settings.timezone} />}
      {tab === "recap" && <RecapTab day={recapDay} onDay={setRecapDay} />}
      {tab === "members" && <MembersTab />}
    </>}
    {!tabs.length && !settings.selfEnabled && <Card className="gap-0 py-0"><CardContent className="p-6 text-sm text-muted-foreground">Aucune action de pointage n’est ouverte à votre compte.</CardContent></Card>}
  </div>;
}

/** Mon pointage : pour les membres qui pointent eux-mêmes. */
function MyAttendance({ timezone, hideIfNotMember }: { timezone: string; hideIfNotMember: boolean }) {
  const utils = trpc.useUtils();
  const { data } = trpc.attendance.me.useQuery(undefined, { refetchInterval: 60_000 });
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clock = trpc.attendance.clockSelf.useMutation();
  const format = useTime(timezone);
  if (!data) return null;
  if (!data.member) return hideIfNotMember ? null : <Card className="gap-0 py-0"><CardContent className="p-5 text-sm text-muted-foreground">Vous n’êtes pas encore inscrit au pointage : demandez à l’administrateur de vous ajouter.</CardContent></Card>;
  const submit = async (kind: AttendanceKind) => {
    setBusy(true);
    try {
      const geo = data.gpsMode !== "off" ? await currentGeo() : null;
      if (data.gpsMode === "required" && !geo) { toast.error("Activez la localisation du téléphone pour pointer."); return; }
      const result = await clock.mutateAsync({ kind, geo, photo });
      toast.success(`${ATTENDANCE_KIND_LABELS[kind]} pointée à ${format.time(result.at)}.`);
      setPhoto(null); await utils.attendance.invalidate();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Pointage impossible."); }
    finally { setBusy(false); }
  };
  const photoMissing = data.photoMode === "required" && !photo;
  return <Card className="gap-0 py-0"><CardContent className="space-y-4 p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="text-sm text-muted-foreground">Mon pointage · {data.member.scheduleLabel}</p><p className="mt-1 flex items-center gap-2 text-lg font-semibold">{data.member.name}<span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATE_TONES[data.state]}`}>{STATE_LABELS[data.state]}</span></p></div>
      {data.today && <div className="text-right text-sm"><p className="text-muted-foreground">Aujourd’hui</p><p className="font-semibold">{hoursLabel(data.today.workedMinutes)}{data.today.lateMinutes > 0 && <span className="ml-2 text-warning">retard {data.today.lateMinutes} min</span>}</p></div>}
    </div>
    {data.photoMode !== "off" && <PhotoCapture value={photo} onChange={setPhoto} required={data.photoMode === "required"} />}
    <div className="flex flex-wrap gap-2">{allowedKinds(data.state).map(kind => { const Icon = KIND_ICONS[kind]; return <Button key={kind} size="lg" className={KIND_TONES[kind]} disabled={busy || photoMissing} onClick={() => void submit(kind)}><Icon className="h-5 w-5" />{KIND_BUTTON_LABELS[kind]}</Button>; })}</div>
    {data.entries.length > 0 && <p className="text-xs text-muted-foreground">{data.entries.map(entry => `${ATTENDANCE_KIND_LABELS[entry.kind]} ${format.time(entry.at)}`).join(" · ")}</p>}
    {data.summary && <p className="text-xs text-muted-foreground">Ce mois : {data.summary.presentDays} jour(s) de présence · {hoursLabel(data.summary.workedMinutes)} · {data.summary.lateDays} retard(s) · {data.summary.absentDays} absence(s)</p>}
  </CardContent></Card>;
}

function SiteFilter({ value, onChange }: { value: number | null; onChange: (value: number | null) => void }) {
  const { data: sites = [] } = trpc.attendance.sites.useQuery();
  if (sites.length < 2) return null;
  return <select aria-label="Site" className="h-9 rounded-md border border-border bg-background px-2 text-sm" value={value ?? ""} onChange={event => onChange(event.target.value ? Number(event.target.value) : null)}><option value="">Tous les sites</option>{sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}</select>;
}

/** Présence du jour, et pointage par le responsable (le plus utilisé). */
function TodayTab({ timezone, gps }: { timezone: string; gps: boolean }) {
  const utils = trpc.useUtils();
  const [warehouseId, setWarehouseId] = useState<number | null>(null);
  const { data } = trpc.attendance.today.useQuery({ warehouseId }, { refetchInterval: 60_000 });
  const clock = trpc.attendance.clockFor.useMutation();
  const [pending, setPending] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ id: number; name: string } | null>(null);
  const format = useTime(timezone);
  const submit = async (memberId: number, name: string, kind: AttendanceKind) => {
    setPending(memberId);
    try {
      const geo = gps ? await currentGeo(4000) : null;
      const result = await clock.mutateAsync({ memberId, kind, geo });
      toast.success(`${name} : ${ATTENDANCE_KIND_LABELS[kind].toLowerCase()} à ${format.time(result.at)}.`);
      await utils.attendance.today.invalidate();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Pointage impossible."); }
    finally { setPending(null); }
  };
  const counts = data?.counts;
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
      {[{ label: "Présents", value: counts?.present, tone: "text-success" }, { label: "En pause", value: counts?.onBreak, tone: "text-warning" }, { label: "En retard", value: counts?.late, tone: "text-warning" }, { label: "Non pointés", value: counts?.missing, tone: "text-destructive" }, { label: "Absents", value: counts ? `${counts.absent} / ${counts.expected}` : undefined, tone: "text-destructive" }].map(tile => <Card key={tile.label} className="gap-0 py-0"><CardContent className="p-4"><p className="text-xs text-muted-foreground">{tile.label}</p><p className={`mt-1 text-2xl font-bold ${tile.tone}`}>{tile.value ?? "–"}</p></CardContent></Card>)}
    </div>
    <Card className="gap-0 py-0"><CardContent className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3"><p className="text-sm font-semibold capitalize">{data ? format.date(`${data.day}T12:00:00`) : ""}</p><SiteFilter value={warehouseId} onChange={setWarehouseId} /></div>
      {!data ? <p className="px-4 py-8 text-center text-sm text-faint">Chargement…</p> : !data.rows.length ? <p className="px-4 py-8 text-center text-sm text-muted-foreground">Aucun membre suivi. Ajoutez l’équipe dans l’onglet « Membres et horaires ».</p>
        : <div className="divide-y divide-border">{data.rows.map(row => <div key={row.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <button type="button" className="min-w-0 text-left" onClick={() => setDetail({ id: row.id, name: row.name })}>
            <p className="flex flex-wrap items-center gap-2 font-medium">{row.name}{!row.missing && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATE_TONES[row.state]}`}>{STATE_LABELS[row.state]}</span>}{row.day.lateMinutes > 0 && <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning">retard {row.day.lateMinutes < 60 ? `${row.day.lateMinutes} min` : hoursLabel(row.day.lateMinutes)}</span>}{row.missing ? <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">non pointé · prévu à {row.missing.startLabel} (+{row.missing.lateMinutes < 60 ? `${row.missing.lateMinutes} min` : hoursLabel(row.missing.lateMinutes)})</span> : row.day.status === "absent" && row.state === "out" && <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">absent</span>}</p>
            <p className="text-xs text-muted-foreground">{row.scheduleLabel}{row.day.firstIn ? ` · arrivé à ${format.time(row.day.firstIn)}` : ""}{row.day.workedMinutes > 0 ? ` · ${hoursLabel(row.day.workedMinutes)}` : ""}{row.lastEntry ? ` · ${ATTENDANCE_METHOD_LABELS[row.lastEntry.method].toLowerCase()}` : ""}</p>
          </button>
          {(row.canClock || (row.missing && row.phone)) && <div className="flex flex-wrap gap-2">{row.missing && row.phone && <Button asChild size="sm" variant="outline"><a href={whatsappLink(row.phone, `Bonjour ${row.name}, vous n’avez pas encore pointé votre arrivée (prévue à ${row.missing.startLabel}). Tout va bien ?`)} target="_blank" rel="noreferrer" aria-label={`Écrire à ${row.name} sur WhatsApp`}><MessageCircle className="h-4 w-4" />WhatsApp</a></Button>}{row.canClock && allowedKinds(row.state).map(kind => { const Icon = KIND_ICONS[kind]; return <Button key={kind} size="sm" className={KIND_TONES[kind]} disabled={pending === row.id} aria-label={`${KIND_BUTTON_LABELS[kind]} de ${row.name}`} onClick={() => void submit(row.id, row.name, kind)}><Icon className="h-4 w-4" />{KIND_BUTTON_LABELS[kind]}</Button>; })}</div>}
        </div>)}</div>}
    </CardContent></Card>
    {detail && <EntriesDialog member={detail} from={todayKey()} to={todayKey()} timezone={timezone} onClose={() => setDetail(null)} />}
  </div>;
}

const RECAP_STATUS: Record<AttendanceDay["status"], { label: string; tone: string }> = { present: { label: "Présent", tone: "text-success" }, late: { label: "En retard", tone: "text-warning" }, absent: { label: "Absent", tone: "text-destructive" }, off: { label: "Repos", tone: "text-faint" }, open: { label: "Encore sur place", tone: "text-primary" }, incomplete: { label: "Départ non pointé", tone: "text-warning" } };
const RECAP_ORDER: Record<AttendanceDay["status"], number> = { absent: 0, late: 1, incomplete: 2, open: 3, present: 4, off: 5 };

/** Récapitulatif de présence d'une journée, à partager le soir (WhatsApp, copie, impression). */
function RecapTab({ day, onDay }: { day: string; onDay: (day: string) => void }) {
  const [warehouseId, setWarehouseId] = useState<number | null>(null);
  const { data, error } = trpc.attendance.recap.useQuery({ day, warehouseId }, { enabled: /^\d{4}-\d{2}-\d{2}$/.test(day) });
  const dayLabel = useMemo(() => new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${day}T12:00:00`)), [day]);
  const text = data ? recapText({ title: `Présence${data.companyName ? ` · ${data.companyName}` : ""}${data.site ? ` · ${data.site}` : ""}`, dayLabel, rows: data.rows }) : "";
  const rows = data ? [...data.rows].sort((a, b) => RECAP_ORDER[a.status] - RECAP_ORDER[b.status] || a.name.localeCompare(b.name, "fr")) : [];
  const copy = async () => { try { await navigator.clipboard.writeText(text); toast.success("Récapitulatif copié."); } catch { toast.error("Copie impossible sur cet appareil."); } };
  const print = () => {
    const popup = window.open("", "_blank", "width=720,height=900");
    if (!popup) return toast.error("Autorisez les fenêtres pour imprimer.");
    const escape = (value: string) => value.replace(/[&<>]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!);
    popup.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Présence ${day}</title><style>body{font:14px/1.5 system-ui,sans-serif;margin:32px;color:#111}pre{white-space:pre-wrap;font:inherit}</style></head><body><pre>${escape(text).replace(/\*([^*\n]+)\*/g, "<strong>$1</strong>")}</pre></body></html>`);
    popup.document.close(); popup.focus(); popup.print();
  };
  const counts = data?.counts;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-end gap-3">
      <div className="space-y-1"><Label htmlFor="recap-day">Journée</Label><Input id="recap-day" type="date" value={day} max={todayKey()} onChange={event => event.target.value && onDay(event.target.value)} /></div>
      <SiteFilter value={warehouseId} onChange={setWarehouseId} />
      <div className="flex flex-wrap gap-2">
        <Button asChild disabled={!data}><a href={whatsappLink(null, text)} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4" />Partager sur WhatsApp</a></Button>
        <Button variant="outline" disabled={!data} onClick={() => void copy()}><Copy className="h-4 w-4" />Copier</Button>
        <Button variant="outline" disabled={!data} onClick={print}><Printer className="h-4 w-4" />Imprimer</Button>
      </div>
    </div>
    {error && <p className="text-sm text-destructive">{error.message}</p>}
    <Card className="gap-0 py-0"><CardContent className="p-0">
      <div className="border-b border-border px-4 py-3"><p className="flex items-center gap-2 font-semibold capitalize"><CalendarCheck className="h-4 w-4 text-primary" />{dayLabel}</p>{counts && <p className="mt-0.5 text-sm text-muted-foreground">{recapSummary(counts)}</p>}</div>
      {!data ? <p className="px-4 py-8 text-center text-sm text-faint">Chargement…</p> : !rows.length ? <p className="px-4 py-8 text-center text-sm text-muted-foreground">Aucun membre attendu ce jour.</p>
        : <div className="divide-y divide-border">{rows.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
          <div className="min-w-0"><p className="font-medium">{row.name}</p><p className={`text-xs font-medium ${RECAP_STATUS[row.status].tone}`}>{row.status === "off" && row.planned ? `Horaire pas encore commencé${row.plannedStart ? ` (${row.plannedStart})` : ""}` : RECAP_STATUS[row.status].label}{row.lateMinutes > 0 ? ` · ${row.lateMinutes < 60 ? `${row.lateMinutes} min` : hoursLabel(row.lateMinutes)} de retard` : ""}{row.status === "absent" && row.plannedStart ? ` · début prévu à ${row.plannedStart}` : ""}</p></div>
          <div className="text-right"><p className="text-muted-foreground">{row.arrival ? `${row.arrival} – ${row.departure ?? "?"}` : "—"}</p>{row.workedMinutes > 0 && <p className="text-xs font-medium">{hoursLabel(row.workedMinutes)}</p>}</div>
        </div>)}</div>}
    </CardContent></Card>
  </div>;
}

function csvCell(value: string | number) { const text = String(value); return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; }

function ReportTab({ timezone }: { timezone: string }) {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayKey());
  const [warehouseId, setWarehouseId] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ id: number; name: string } | null>(null);
  const { data, error } = trpc.attendance.report.useQuery({ from, to, warehouseId }, { enabled: Boolean(from && to && from <= to) });
  const format = useTime(timezone);
  const exportCsv = () => {
    if (!data) return;
    const lines = [["Membre", "Date", "Statut", "Arrivée", "Départ", "Heures travaillées", "Pause (min)", "Retard (min)", "Heures sup. (min)", "Prévu (min)"].join(";")];
    for (const row of data.rows) for (const day of row.days) if (day.planned || day.firstIn) lines.push([row.name, day.day, STATUS_LABELS[day.status], format.time(day.firstIn), format.time(day.lastOut), (day.workedMinutes / 60).toFixed(2).replace(".", ","), day.breakMinutes, day.lateMinutes, day.overtimeMinutes, day.plannedMinutes].map(csvCell).join(";"));
    const blob = new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = `pointage-${from}-${to}.csv`; link.click(); URL.revokeObjectURL(link.href);
  };
  return <div className="space-y-4">
    <div className="flex flex-wrap items-end gap-3">
      <div className="space-y-1"><Label htmlFor="att-from">Du</Label><Input id="att-from" type="date" value={from} onChange={event => setFrom(event.target.value)} /></div>
      <div className="space-y-1"><Label htmlFor="att-to">Au</Label><Input id="att-to" type="date" value={to} onChange={event => setTo(event.target.value)} /></div>
      <SiteFilter value={warehouseId} onChange={setWarehouseId} />
      <Button variant="outline" disabled={!data?.rows.length} onClick={exportCsv}><Download className="h-4 w-4" />Exporter (CSV)</Button>
    </div>
    {error && <p className="text-sm text-destructive">{error.message}</p>}
    <Card className="gap-0 py-0"><CardContent className="overflow-x-auto p-0">
      <table className="w-full min-w-[720px] text-sm"><thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2 font-medium">Membre</th><th className="px-3 py-2 text-right font-medium">Présence</th><th className="px-3 py-2 text-right font-medium">Retards</th><th className="px-3 py-2 text-right font-medium">Absences</th><th className="px-3 py-2 text-right font-medium">Départs oubliés</th><th className="px-3 py-2 text-right font-medium">Heures</th><th className="px-4 py-2 text-right font-medium">Heures sup.</th></tr></thead>
        <tbody className="divide-y divide-border">{!data ? <tr><td colSpan={7} className="px-4 py-8 text-center text-faint">Chargement…</td></tr> : !data.rows.length ? <tr><td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">Aucun pointage sur la période.</td></tr>
          : data.rows.map(row => <tr key={row.id} className="cursor-pointer hover:bg-muted/40" onClick={() => setDetail({ id: row.id, name: row.name })}>
            <td className="px-4 py-2.5"><p className="font-medium">{row.name}</p><p className="text-xs text-muted-foreground">{row.scheduleLabel}</p></td>
            <td className="px-3 py-2.5 text-right">{row.summary.presentDays}{row.summary.plannedDays ? ` / ${row.summary.plannedDays} j` : " j"}</td>
            <td className={`px-3 py-2.5 text-right ${row.summary.lateDays ? "text-warning" : ""}`}>{row.summary.lateDays}{row.summary.lateMinutes ? ` · ${row.summary.lateMinutes} min` : ""}</td>
            <td className={`px-3 py-2.5 text-right ${row.summary.absentDays ? "font-medium text-destructive" : ""}`}>{row.summary.absentDays}</td>
            <td className={`px-3 py-2.5 text-right ${row.summary.incompleteDays ? "text-warning" : ""}`}>{row.summary.incompleteDays}</td>
            <td className="px-3 py-2.5 text-right font-medium">{hoursLabel(row.summary.workedMinutes)}</td>
            <td className="px-4 py-2.5 text-right">{row.summary.overtimeMinutes ? hoursLabel(row.summary.overtimeMinutes) : "—"}</td>
          </tr>)}</tbody></table>
    </CardContent></Card>
    {detail && <EntriesDialog member={detail} from={from} to={to} timezone={timezone} days={data?.rows.find(row => row.id === detail.id)?.days} onClose={() => setDetail(null)} />}
  </div>;
}

/** Détail d'un membre : jours, pointages, corrections et annulations (motif obligatoire, journal). */
function EntriesDialog({ member, from, to, timezone, days, onClose }: { member: { id: number; name: string }; from: string; to: string; timezone: string; days?: AttendanceDay[]; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data } = trpc.attendance.entries.useQuery({ memberId: member.id, from, to });
  const format = useTime(timezone);
  const [kind, setKind] = useState<AttendanceKind>("out");
  const [at, setAt] = useState("");
  const [note, setNote] = useState("");
  const refresh = async () => { await utils.attendance.invalidate(); };
  const add = trpc.attendance.addCorrection.useMutation({ onSuccess: async () => { toast.success("Correction enregistrée."); setAt(""); setNote(""); await refresh(); }, onError: error => toast.error(error.message) });
  const cancel = trpc.attendance.cancelEntry.useMutation({ onSuccess: async () => { toast.success("Pointage annulé."); await refresh(); }, onError: error => toast.error(error.message) });
  const shown = (days ?? []).filter(day => day.planned || day.firstIn);
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
    <DialogHeader><DialogTitle>{member.name}</DialogTitle><DialogDescription>Pointages du {format.date(`${from}T12:00:00`)} au {format.date(`${to}T12:00:00`)} — une erreur s’annule avec un motif ; un oubli s’ajoute en correction.</DialogDescription></DialogHeader>
    {shown.length > 0 && <div className="max-h-48 overflow-y-auto rounded-md border border-border text-sm"><table className="w-full"><tbody className="divide-y divide-border">{shown.map(day => <tr key={day.day}><td className="px-3 py-1.5 capitalize">{format.date(`${day.day}T12:00:00`)}</td><td className={`px-3 py-1.5 ${STATUS_TONES[day.status]}`}>{STATUS_LABELS[day.status]}{day.lateMinutes ? ` (${day.lateMinutes} min)` : ""}</td><td className="px-3 py-1.5 text-right text-muted-foreground">{format.time(day.firstIn)} – {format.time(day.lastOut)}</td><td className="px-3 py-1.5 text-right font-medium">{hoursLabel(day.workedMinutes)}</td></tr>)}</tbody></table></div>}
    <div className="divide-y divide-border rounded-md border border-border text-sm">{!data ? <p className="p-3 text-faint">Chargement…</p> : !data.entries.length ? <p className="p-3 text-muted-foreground">Aucun pointage.</p> : data.entries.map(entry => <div key={entry.id} className={`flex items-start justify-between gap-2 px-3 py-2 ${entry.cancelledAt ? "opacity-60" : ""}`}>
      <div className="min-w-0"><p className={entry.cancelledAt ? "line-through" : "font-medium"}>{ATTENDANCE_KIND_LABELS[entry.kind]} · <span className="capitalize">{format.date(entry.at)}</span> {format.time(entry.at)}</p>
        <p className="text-xs text-muted-foreground">{ATTENDANCE_METHOD_LABELS[entry.method]}{entry.recordedBy ? ` · ${entry.recordedBy}` : ""}{entry.distanceMeters != null ? ` · à ${entry.distanceMeters} m du site` : entry.latitude != null ? " · position enregistrée" : ""}{entry.note ? ` · ${entry.note}` : ""}</p>
        {entry.cancelledAt && <p className="text-xs text-destructive">Annulé{entry.cancelledBy ? ` par ${entry.cancelledBy}` : ""} : {entry.cancelReason}</p>}</div>
      <div className="flex shrink-0 items-center gap-2">{entry.photoUrl && <a href={entry.photoUrl} target="_blank" rel="noreferrer"><img src={entry.photoUrl} alt="Photo" className="h-10 w-10 rounded object-cover" /></a>}
        {data.canCorrect && !entry.cancelledAt && <Button size="icon" variant="ghost" aria-label="Annuler ce pointage" onClick={() => { const reason = window.prompt("Motif de l’annulation :"); if (reason && reason.trim().length >= 3) cancel.mutate({ entryId: entry.id, reason: reason.trim() }); }}><Trash2 className="h-4 w-4 text-destructive" /></Button>}</div>
    </div>)}</div>
    {data?.canCorrect && <div className="space-y-2 rounded-md border border-dashed border-border p-3">
      <p className="text-sm font-medium">Ajouter un pointage oublié</p>
      <div className="flex flex-wrap gap-2"><select aria-label="Type de pointage" className="h-9 rounded-md border border-border bg-background px-2 text-sm" value={kind} onChange={event => setKind(event.target.value as AttendanceKind)}>{(["in", "break_start", "break_end", "out"] as const).map(value => <option key={value} value={value}>{ATTENDANCE_KIND_LABELS[value]}</option>)}</select><Input aria-label="Date et heure" type="datetime-local" className="w-auto" value={at} onChange={event => setAt(event.target.value)} /></div>
      <Input aria-label="Motif de la correction" placeholder="Motif (obligatoire) : oubli de pointage, panne…" value={note} onChange={event => setNote(event.target.value)} />
      <div className="flex justify-end"><Button size="sm" disabled={!at || note.trim().length < 3 || add.isPending} onClick={() => add.mutate({ memberId: member.id, kind, at: new Date(at), note: note.trim() })}><Plus className="h-4 w-4" />Ajouter la correction</Button></div>
    </div>}
    <DialogFooter><Button variant="outline" onClick={onClose}>Fermer</Button></DialogFooter>
  </DialogContent></Dialog>;
}

const DEFAULT_SLOT: ShiftSlot = { days: [1, 2, 3, 4, 5, 6], start: "08:00", end: "17:00" };

function MembersTab() {
  const utils = trpc.useUtils();
  const { data } = trpc.attendance.members.useQuery();
  const { data: sites = [] } = trpc.attendance.sites.useQuery();
  const [editing, setEditing] = useState<{ id?: number; memberType: "user" | "agent"; memberId: number; name: string; warehouseId: number | null; schedule: ShiftSlot[]; active: boolean; hasPin: boolean } | null>(null);
  const [adding, setAdding] = useState("");
  const [supervisor, setSupervisor] = useState({ userId: "", warehouseId: "" });
  const refresh = () => utils.attendance.invalidate();
  const addSupervisor = trpc.attendance.addSupervisor.useMutation({ onSuccess: async () => { toast.success("Pointeur ajouté."); setSupervisor({ userId: "", warehouseId: "" }); await refresh(); }, onError: error => toast.error(error.message) });
  const removeSupervisor = trpc.attendance.removeSupervisor.useMutation({ onSuccess: refresh, onError: error => toast.error(error.message) });
  const siteName = (id: number | null) => id == null ? "Tous les sites" : sites.find(site => site.id === id)?.name ?? "Site";
  if (!data) return <p className="py-8 text-center text-sm text-faint">Chargement…</p>;
  const startAdd = () => {
    const candidate = data.candidates.find(item => `${item.memberType}:${item.memberId}` === adding);
    if (candidate) setEditing({ memberType: candidate.memberType, memberId: candidate.memberId, name: candidate.name, warehouseId: sites.length === 1 ? sites[0]!.id : null, schedule: [DEFAULT_SLOT], active: true, hasPin: false });
  };
  return <div className="space-y-6">
    <Card className="gap-0 py-0"><CardContent className="p-0">
      <div className="flex flex-col gap-2 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between"><p className="font-semibold">Membres suivis ({data.members.filter(member => member.active).length})</p>
        {data.candidates.length > 0 && <div className="flex gap-2"><select aria-label="Personne à ajouter" className="h-9 min-w-0 rounded-md border border-border bg-background px-2 text-sm" value={adding} onChange={event => setAdding(event.target.value)}><option value="">Ajouter une personne…</option>{data.candidates.map(item => <option key={`${item.memberType}:${item.memberId}`} value={`${item.memberType}:${item.memberId}`}>{item.name} · {item.detail}</option>)}</select><Button size="sm" disabled={!adding} onClick={startAdd}><UserPlus className="h-4 w-4" />Ajouter</Button></div>}
      </div>
      {!data.members.length ? <p className="px-4 py-8 text-center text-sm text-muted-foreground">Ajoutez les membres de l’équipe à suivre. Les fiches de l’équipe (Équipe & paie) et les comptes de connexion sont proposés.</p>
        : <div className="divide-y divide-border">{data.members.map(member => <button key={member.id} type="button" className={`flex w-full flex-col gap-1 px-4 py-3 text-left hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between ${member.active ? "" : "opacity-60"}`} onClick={() => setEditing({ id: member.id, memberType: member.memberType, memberId: member.memberId, name: member.name, warehouseId: member.warehouseId, schedule: member.schedule, active: member.active, hasPin: member.hasPin })}>
          <span><span className="font-medium">{member.name}</span>{!member.active && <span className="ml-2 text-xs text-muted-foreground">(suivi arrêté)</span>}<span className="block text-xs text-muted-foreground">{member.scheduleLabel}{sites.length > 1 ? ` · ${siteName(member.warehouseId)}` : ""}</span></span>
          <span className="text-xs text-muted-foreground">{member.hasPin ? "Code PIN défini" : "Sans code PIN"}</span>
        </button>)}</div>}
    </CardContent></Card>

    <Card className="gap-0 py-0"><CardContent className="space-y-3 p-4">
      <div><p className="font-semibold">Pointeurs désignés</p><p className="text-xs text-muted-foreground">Comptes qui pointent l’arrivée et le départ des autres (gérant de dépôt, chef d’équipe…), pour tous les sites ou un seul. L’administrateur le peut toujours.</p></div>
      {data.supervisors.length > 0 && <div className="divide-y divide-border rounded-md border border-border text-sm">{data.supervisors.map(row => <div key={row.id} className="flex items-center justify-between px-3 py-2"><span><span className="font-medium">{row.name}</span> · {siteName(row.warehouseId)}</span><Button size="icon" variant="ghost" aria-label={`Retirer ${row.name}`} onClick={() => removeSupervisor.mutate({ id: row.id })}><Trash2 className="h-4 w-4 text-destructive" /></Button></div>)}</div>}
      <div className="flex flex-wrap gap-2"><select aria-label="Compte du pointeur" className="h-9 rounded-md border border-border bg-background px-2 text-sm" value={supervisor.userId} onChange={event => setSupervisor(current => ({ ...current, userId: event.target.value }))}><option value="">Choisir un compte…</option>{data.users.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</select>
        {sites.length > 1 && <select aria-label="Site du pointeur" className="h-9 rounded-md border border-border bg-background px-2 text-sm" value={supervisor.warehouseId} onChange={event => setSupervisor(current => ({ ...current, warehouseId: event.target.value }))}><option value="">Tous les sites</option>{sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}</select>}
        <Button size="sm" variant="outline" disabled={!supervisor.userId || addSupervisor.isPending} onClick={() => addSupervisor.mutate({ userId: Number(supervisor.userId), warehouseId: supervisor.warehouseId ? Number(supervisor.warehouseId) : null })}><Plus className="h-4 w-4" />Ajouter</Button></div>
    </CardContent></Card>
    {editing && <MemberDialog member={editing} sites={sites} onClose={() => setEditing(null)} />}
  </div>;
}

function MemberDialog({ member, sites, onClose }: { member: { id?: number; memberType: "user" | "agent"; memberId: number; name: string; warehouseId: number | null; schedule: ShiftSlot[]; active: boolean; hasPin: boolean }; sites: Array<{ id: number; name: string }>; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [warehouseId, setWarehouseId] = useState<number | null>(member.warehouseId);
  const [schedule, setSchedule] = useState<ShiftSlot[]>(member.schedule);
  const [active, setActive] = useState(member.active);
  const [pin, setPin] = useState("");
  const save = trpc.attendance.saveMember.useMutation();
  const setPinMutation = trpc.attendance.setPin.useMutation();
  const [busy, setBusy] = useState(false);
  const valid = schedule.every(slot => slot.days.length && slot.start !== slot.end) && (!pin || /^\d{4,6}$/.test(pin));
  const submit = async () => {
    setBusy(true);
    try {
      const saved = await save.mutateAsync({ id: member.id, memberType: member.memberType, memberId: member.memberId, warehouseId, schedule, active });
      if (pin) await setPinMutation.mutateAsync({ id: saved.id, pin });
      toast.success(`${member.name} enregistré.`); await utils.attendance.invalidate(); onClose();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Enregistrement impossible."); }
    finally { setBusy(false); }
  };
  const updateSlot = (index: number, patch: Partial<ShiftSlot>) => setSchedule(current => current.map((slot, position) => position === index ? { ...slot, ...patch } : slot));
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
    <DialogHeader><DialogTitle>{member.name}</DialogTitle><DialogDescription>Horaire prévu (retards, absences, heures supplémentaires), site et code PIN de la borne.</DialogDescription></DialogHeader>
    <div className="space-y-4">
      {sites.length > 1 && <div className="space-y-1.5"><Label htmlFor="member-site">Site</Label><select id="member-site" className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm" value={warehouseId ?? ""} onChange={event => setWarehouseId(event.target.value ? Number(event.target.value) : null)}><option value="">Aucun site précis</option>{sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}</select></div>}
      <div className="space-y-2"><p className="text-sm font-medium">Horaire</p>
        {schedule.map((slot, index) => <div key={index} className="space-y-2 rounded-md border border-border p-3">
          <div className="flex flex-wrap gap-1">{WEEKDAY_LABELS.map((label, position) => { const day = position + 1; const on = slot.days.includes(day); return <button key={label} type="button" aria-pressed={on} onClick={() => updateSlot(index, { days: on ? slot.days.filter(value => value !== day) : [...slot.days, day].sort() })} className={`h-8 w-11 rounded-md border text-xs font-medium ${on ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground"}`}>{label}</button>; })}</div>
          <div className="flex flex-wrap items-center gap-2 text-sm"><Input aria-label="Début" type="time" className="w-28" value={slot.start} onChange={event => updateSlot(index, { start: event.target.value })} /><span>à</span><Input aria-label="Fin" type="time" className="w-28" value={slot.end} onChange={event => updateSlot(index, { end: event.target.value })} />{slot.end < slot.start && <span className="text-xs text-muted-foreground">(finit le lendemain)</span>}<Button size="icon" variant="ghost" aria-label="Retirer ce créneau" onClick={() => setSchedule(current => current.filter((_, position) => position !== index))}><Trash2 className="h-4 w-4" /></Button></div>
        </div>)}
        <Button size="sm" variant="outline" disabled={schedule.length >= 14} onClick={() => setSchedule(current => [...current, current.length ? { ...current[current.length - 1]!, days: [] } : DEFAULT_SLOT])}><Clock3 className="h-4 w-4" />Ajouter un créneau</Button>
        <p className="text-xs text-muted-foreground">Sans créneau : présence et heures suivies, sans retard ni absence. Journée coupée (10h–14h puis 18h–23h) : deux créneaux.</p>
      </div>
      <div className="space-y-1.5"><Label htmlFor="member-pin">Code PIN de la borne {member.hasPin && <span className="font-normal text-muted-foreground">(déjà défini, laissez vide pour le garder)</span>}</Label><Input id="member-pin" inputMode="numeric" autoComplete="off" maxLength={6} className="w-32 tracking-widest" placeholder="4 à 6 chiffres" value={pin} onChange={event => setPin(event.target.value.replace(/\D/g, ""))} /></div>
      {member.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={active} onChange={event => setActive(event.target.checked)} />Suivi au pointage</label>}
    </div>
    <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button disabled={!valid || busy} onClick={() => void submit()}>Enregistrer</Button></DialogFooter>
  </DialogContent></Dialog>;
}
