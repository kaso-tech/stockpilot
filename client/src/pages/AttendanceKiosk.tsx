import { KIND_BUTTON_LABELS, KIND_ICONS, KIND_TONES, PhotoCapture, STATE_LABELS, STATE_TONES } from "@/components/AttendanceCapture";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { ATTENDANCE_KIND_LABELS, allowedKinds, type AttendanceKind } from "@shared/attendance";
import { CheckCircle2, Delete, Maximize2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "wouter";

/** Borne partagée : chacun touche son nom, tape son code PIN et pointe. Plein écran sur tablette ou caisse. */
export default function AttendanceKiosk() {
  const { data: settings } = trpc.attendance.settings.useQuery();
  const { data: sites = [] } = trpc.attendance.sites.useQuery();
  const [warehouseId, setWarehouseId] = useState<number | null>(() => { const saved = localStorage.getItem("attendance-kiosk-site"); return saved ? Number(saved) : null; });
  const { data, error, refetch } = trpc.attendance.kiosk.useQuery({ warehouseId }, { refetchInterval: 30_000, enabled: Boolean(settings?.enabled && settings.kioskEnabled) });
  const [selected, setSelected] = useState<{ id: number; name: string; state: "out" | "in" | "break"; hasPin: boolean } | null>(null);
  const [done, setDone] = useState<{ name: string; kind: AttendanceKind; at: Date } | null>(null);
  const [now, setNow] = useState(new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(timer); }, []);
  useEffect(() => { if (!done) return; const timer = setTimeout(() => setDone(null), 3500); return () => clearTimeout(timer); }, [done]);
  const zone = settings?.timezone || undefined;
  const clock = new Intl.DateTimeFormat("fr-FR", { timeZone: zone, hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(now);
  const date = new Intl.DateTimeFormat("fr-FR", { timeZone: zone, weekday: "long", day: "numeric", month: "long" }).format(now);
  const chooseSite = (value: number | null) => { setWarehouseId(value); if (value) localStorage.setItem("attendance-kiosk-site", String(value)); else localStorage.removeItem("attendance-kiosk-site"); };
  return <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-background">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
      <div><p className="text-4xl font-bold tabular-nums tracking-tight">{clock}</p><p className="text-sm capitalize text-muted-foreground">{date}</p></div>
      <div className="flex items-center gap-2">
        {sites.length > 1 && <select aria-label="Site de la borne" className="h-10 rounded-md border border-border bg-background px-3 text-sm" value={warehouseId ?? ""} onChange={event => chooseSite(event.target.value ? Number(event.target.value) : null)}><option value="">Tous les sites</option>{sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}</select>}
        <Button variant="outline" size="icon" aria-label="Plein écran" onClick={() => void document.documentElement.requestFullscreen?.().catch(() => {})}><Maximize2 className="h-4 w-4" /></Button>
        <Button asChild variant="ghost"><Link href="/pointage"><X className="h-4 w-4" />Quitter</Link></Button>
      </div>
    </header>
    <main className="flex-1 overflow-y-auto p-6">
      {settings && (!settings.enabled || !settings.kioskEnabled) ? <p className="text-center text-muted-foreground">La borne de pointage n’est pas activée (Paramètres › Modules › Pointage).</p>
        : error ? <p className="text-center text-destructive">{error.message}</p>
        : !data ? <p className="text-center text-faint">Chargement…</p>
        : !data.members.length ? <p className="text-center text-muted-foreground">Aucun membre suivi sur ce site.</p>
        : <><p className="mb-4 text-center text-lg font-medium">Touchez votre nom pour pointer</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{data.members.map(member => <button key={member.id} type="button" onClick={() => setSelected(member)} className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-xl border border-border bg-card p-4 text-center shadow-sm transition hover:border-primary active:scale-[0.98]">
            <span className="text-base font-semibold leading-tight">{member.name}</span><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATE_TONES[member.state]}`}>{STATE_LABELS[member.state]}</span>
          </button>)}</div></>}
    </main>
    {selected && data && <PinPad member={selected} photoMode={data.photoMode} onClose={() => setSelected(null)} onDone={(kind, at) => { setDone({ name: selected.name, kind, at }); setSelected(null); void refetch(); }} />}
    {done && <div className="absolute inset-0 z-10 flex items-center justify-center bg-background" onClick={() => setDone(null)}><div className="text-center"><CheckCircle2 className="mx-auto h-20 w-20 text-success" /><p className="mt-4 text-3xl font-bold">{done.kind === "in" ? "Bonjour" : done.kind === "out" ? "Au revoir" : "Merci"}, {done.name}</p><p className="mt-2 text-xl text-muted-foreground">{ATTENDANCE_KIND_LABELS[done.kind]} à {new Intl.DateTimeFormat("fr-FR", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(done.at)}</p></div></div>}
  </div>;
}

function PinPad({ member, photoMode, onClose, onDone }: { member: { id: number; name: string; state: "out" | "in" | "break"; hasPin: boolean }; photoMode: "off" | "optional" | "required"; onClose: () => void; onDone: (kind: AttendanceKind, at: Date) => void }) {
  const [pin, setPin] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const clock = trpc.attendance.kioskClock.useMutation({ onSuccess: result => onDone(result.kind, new Date(result.at)), onError: error => { setMessage(error.message); setPin(""); } });
  const press = (digit: string) => { setMessage(null); setPin(current => current.length < 6 ? current + digit : current); };
  const ready = pin.length >= 4 && (photoMode !== "required" || photo);
  return <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
    <div className="w-full max-w-sm rounded-2xl bg-card p-6 shadow-xl" onClick={event => event.stopPropagation()} role="dialog" aria-label={`Pointage de ${member.name}`}>
      <div className="flex items-start justify-between"><div><p className="text-xl font-bold">{member.name}</p><p className="text-sm text-muted-foreground">{STATE_LABELS[member.state]}</p></div><button type="button" aria-label="Fermer" onClick={onClose}><X className="h-5 w-5 text-muted-foreground" /></button></div>
      {!member.hasPin ? <p className="mt-6 text-center text-sm text-muted-foreground">Aucun code PIN défini : demandez-le à l’administrateur.</p> : <>
        <div className="mt-5 flex justify-center gap-3" aria-label="Code saisi">{Array.from({ length: Math.max(4, pin.length) }, (_, index) => <span key={index} className={`h-4 w-4 rounded-full ${index < pin.length ? "bg-foreground" : "border-2 border-border"}`} />)}</div>
        {message && <p className="mt-3 text-center text-sm font-medium text-destructive">{message}</p>}
        <div className="mt-5 grid grid-cols-3 gap-2">{["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(digit => <button key={digit} type="button" className="h-14 rounded-xl bg-muted text-2xl font-semibold active:bg-muted/60" onClick={() => press(digit)}>{digit}</button>)}
          <span /><button type="button" className="h-14 rounded-xl bg-muted text-2xl font-semibold active:bg-muted/60" onClick={() => press("0")}>0</button><button type="button" aria-label="Effacer" className="flex h-14 items-center justify-center rounded-xl text-muted-foreground" onClick={() => setPin(current => current.slice(0, -1))}><Delete className="h-6 w-6" /></button></div>
        {photoMode !== "off" && <div className="mt-4 flex justify-center"><PhotoCapture value={photo} onChange={setPhoto} required={photoMode === "required"} size="lg" /></div>}
        <div className="mt-5 grid gap-2">{allowedKinds(member.state).map(kind => { const Icon = KIND_ICONS[kind]; return <Button key={kind} size="lg" className={`h-14 text-lg ${KIND_TONES[kind]}`} disabled={!ready || clock.isPending} onClick={() => clock.mutate({ memberId: member.id, pin, kind, photo })}><Icon className="h-5 w-5" />{KIND_BUTTON_LABELS[kind]}</Button>; })}</div>
      </>}
    </div>
  </div>;
}
