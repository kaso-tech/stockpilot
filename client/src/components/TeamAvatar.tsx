import { storedFileUrl } from "@/lib/storedFileUrl";
import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { compressAvatarImage } from "@/lib/productImage";
import { trpc } from "@/lib/trpc";

/** Initiales affichées quand le membre n’a pas de photo (ou qu’elle ne se charge pas). */
export function memberInitials(name: string | null | undefined) {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  return (words.length > 1 ? words[0][0] + words[words.length - 1][0] : words[0].slice(0, 2)).toUpperCase();
}

/** Photo de profil d’un membre, avec repli sur ses initiales. */
export function TeamAvatar({ name, url, className = "h-10 w-10 rounded-xl text-sm" }: { name: string; url?: string | null; className?: string }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);
  if (url && !broken) return <img src={storedFileUrl(url) ?? undefined} alt={`Photo de ${name}`} loading="lazy" decoding="async" onError={() => setBroken(true)} className={`shrink-0 bg-muted object-cover ${className}`} />;
  return <span aria-hidden="true" className={`grid shrink-0 place-items-center bg-primary/10 font-semibold text-primary ${className}`}>{memberInitials(name)}</span>;
}

/** Photo modifiable : touchez la photo pour la changer (galerie ou appareil photo), avec un bouton pour la retirer. */
export function TeamPhotoEditor({ beneficiaryType, id, name, url, size = "h-20 w-20 rounded-2xl text-2xl", compact = false, onChanged }: { beneficiaryType: "user" | "agent"; id: number; name: string; url?: string | null; size?: string; /** Photo seule (la pastille appareil photo suffit), sans boutons texte. */ compact?: boolean; onChanged?: (url: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();
  const [preparing, setPreparing] = useState(false);
  const [current, setCurrent] = useState<string | null>(url ?? null);
  useEffect(() => setCurrent(url ?? null), [url]);
  const refresh = (next: string | null) => {
    setCurrent(next); onChanged?.(next);
    void utils.commerce.invalidate(); void utils.payroll.invalidate(); void utils.auth.me.invalidate();
  };
  const upload = trpc.teamPhotos.set.useMutation({ onSuccess: result => { refresh(result.url); toast.success("Photo de profil enregistrée."); }, onError: error => toast.error(error.message) });
  const remove = trpc.teamPhotos.remove.useMutation({ onSuccess: () => { refresh(null); toast.success("Photo retirée."); }, onError: error => toast.error(error.message) });
  const busy = preparing || upload.isPending || remove.isPending;
  const choose = async (file?: File) => {
    if (!file) return;
    setPreparing(true);
    try { const image = await compressAvatarImage(file); upload.mutate({ beneficiaryType, id, image }); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Cette photo ne peut pas être utilisée."); }
    finally { setPreparing(false); if (input.current) input.current.value = ""; }
  };
  return <div className="flex items-center gap-3">
    <button type="button" disabled={busy} onClick={() => input.current?.click()} aria-label={current ? `Changer la photo de ${name}` : `Ajouter une photo pour ${name}`} title={current ? "Changer la photo" : "Ajouter une photo"} className="group relative shrink-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <TeamAvatar name={name} url={current} className={size} />
      <span className="absolute -bottom-1 -right-1 grid h-7 w-7 place-items-center rounded-full border-2 border-card bg-primary text-primary-foreground shadow-sm transition group-hover:scale-105">{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}</span>
    </button>
    <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={event => void choose(event.target.files?.[0])} />
    {!compact && <div className="flex flex-col items-start gap-1">
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => input.current?.click()} className="h-7 px-2 text-xs text-primary">{current ? "Changer la photo" : "Ajouter une photo"}</Button>
      {current && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => remove.mutate({ beneficiaryType, id })} className="h-7 px-2 text-xs text-destructive hover:text-destructive"><Trash2 className="h-3.5 w-3.5" />Retirer</Button>}
    </div>}
  </div>;
}
