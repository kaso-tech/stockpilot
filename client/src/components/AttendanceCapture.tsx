import { Button } from "@/components/ui/button";
import { compressAvatarImage } from "@/lib/productImage";
import { ATTENDANCE_KIND_LABELS, type AttendanceKind } from "@shared/attendance";
import { Camera, Coffee, LogIn, LogOut, Play, X } from "lucide-react";
import { useRef } from "react";
import { toast } from "sonner";

export type Geo = { latitude: number; longitude: number; accuracy?: number };

/** Position du téléphone (null si refusée, indisponible ou trop lente). */
export function currentGeo(timeout = 8000): Promise<Geo | null> {
  return new Promise(resolve => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(position => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy }), () => resolve(null), { enableHighAccuracy: true, timeout, maximumAge: 60_000 });
  });
}

export const KIND_ICONS: Record<AttendanceKind, typeof LogIn> = { in: LogIn, out: LogOut, break_start: Coffee, break_end: Play };
export const KIND_BUTTON_LABELS: Record<AttendanceKind, string> = { in: "Arrivée", out: "Départ", break_start: "Pause", break_end: "Reprise" };
export const KIND_TONES: Record<AttendanceKind, string> = { in: "bg-success text-white hover:bg-success/90", out: "bg-destructive text-white hover:bg-destructive/90", break_start: "bg-warning text-white hover:bg-warning/90", break_end: "bg-primary text-primary-foreground hover:bg-primary/90" };
export const STATE_LABELS = { out: "Non pointé", in: "Présent", break: "En pause" } as const;
export const STATE_TONES = { out: "bg-muted text-muted-foreground", in: "bg-success-soft text-success", break: "bg-warning-soft text-warning" } as const;
export { ATTENDANCE_KIND_LABELS };

/** Bouton photo : appareil photo frontal sur téléphone, photo compressée (carré 320 px). */
export function PhotoCapture({ value, onChange, required, size = "default" }: { value: string | null; onChange: (value: string | null) => void; required?: boolean; size?: "default" | "lg" }) {
  const input = useRef<HTMLInputElement>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    try { onChange(await compressAvatarImage(file)); } catch (error) { toast.error(error instanceof Error ? error.message : "Photo illisible."); }
  };
  return <div className="flex items-center gap-3">
    <input ref={input} type="file" accept="image/*" capture="user" className="hidden" aria-label="Photo de pointage" onChange={event => { void pick(event.target.files?.[0]); event.target.value = ""; }} />
    {value ? <><img src={value} alt="Photo de pointage" className={size === "lg" ? "h-20 w-20 rounded-lg object-cover" : "h-12 w-12 rounded-md object-cover"} /><Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}><X className="h-4 w-4" />Reprendre</Button></>
      : <Button type="button" variant="outline" size={size === "lg" ? "lg" : "sm"} onClick={() => input.current?.click()}><Camera className="h-4 w-4" />Photo{required ? " (obligatoire)" : " (facultative)"}</Button>}
  </div>;
}
