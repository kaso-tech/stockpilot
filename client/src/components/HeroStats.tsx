import { AnimatedNumber } from "@/components/AnimatedNumber";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrency } from "@/lib/format";
import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, CalendarClock, CheckCircle2, Lock } from "lucide-react";

export type HeroStat = { label: string; value: string; note: string; warn?: boolean };
export type HeroBadge = { label: string; tone: "up" | "down" | "neutral" | "ok"; icon?: "calendar" | "lock" | "check"; title?: string };

const BADGE_TONES: Record<HeroBadge["tone"], string> = { up: "text-[#a3e86f]", down: "text-[#ffb4a8]", neutral: "text-[#fff]/80", ok: "text-[#a3e86f]" };

/**
 * Grand bloc d'indicateurs (accueil, espace dépôt) : fond sombre dans la couleur principale de l'entreprise,
 * montant principal en grand, pastille, puis une rangée de chiffres secondaires.
 * Couleurs explicites (#fff) : les anciennes règles du thème clair réécrivent text-white / border-white.
 */
export function HeroStats({ ariaLabel, eyebrow, amountCents, subline, badge, stats, loading, children }: { ariaLabel: string; eyebrow: ReactNode; amountCents: number; subline: string; badge?: HeroBadge | null; stats: HeroStat[]; loading: boolean; /** Contenu libre sous le montant (barre de progression…). */ children?: ReactNode }) {
  const BadgeIcon = badge ? badge.tone === "up" ? ArrowUpRight : badge.tone === "down" ? ArrowDownRight : badge.icon === "lock" ? Lock : badge.icon === "check" ? CheckCircle2 : CalendarClock : null;
  return <section aria-label={ariaLabel} className="relative overflow-hidden rounded-2xl px-5 py-5 text-[#fff] shadow-sm sm:px-7 sm:py-6" style={{ background: "linear-gradient(120deg, color-mix(in oklab, var(--primary) 78%, black) 0%, color-mix(in oklab, var(--primary) 42%, black) 55%, color-mix(in oklab, var(--primary) 18%, black) 100%)" }}>
    <span aria-hidden className="pointer-events-none absolute -right-24 -top-28 h-80 w-80 rounded-full border-[44px] border-[#fff]/[0.06]" />
    <span aria-hidden className="pointer-events-none absolute -right-6 -top-14 h-44 w-44 rounded-full border-2 border-[#fff]/10" />
    <div className="relative flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#fff]/70 sm:text-xs">{eyebrow}</p>
        {loading ? <Skeleton className="mt-2 h-10 w-44 bg-[#fff]/15" /> : <p className="mt-1.5 truncate text-[34px] font-extrabold leading-none tracking-tight sm:text-[44px]"><AnimatedNumber value={amountCents} format={formatCurrency} /></p>}
        <p className="mt-2 text-xs text-[#fff]/70 sm:text-sm">{subline}</p>
      </div>
      {!loading && badge && BadgeIcon && <span title={badge.title} className={`inline-flex items-center gap-1.5 rounded-full bg-black/25 px-3 py-1.5 text-xs font-semibold sm:text-sm ${BADGE_TONES[badge.tone]}`}><BadgeIcon className="h-4 w-4" />{badge.label}</span>}
    </div>
    {children && <div className="relative mt-4">{children}</div>}
    <div className={`relative mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-[#fff]/15 pt-4 sm:mt-6 sm:pt-5 ${stats.length >= 4 ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
      {stats.map(stat => <div key={stat.label} className="min-w-0">
        <p className="truncate text-xs font-medium text-[#fff]/65 sm:text-[13px]">{stat.label}</p>
        {loading ? <Skeleton className="mt-1 h-6 w-24 bg-[#fff]/15" /> : <p className="mt-0.5 truncate text-base font-bold leading-tight sm:text-lg">{stat.value}</p>}
        <p className={`mt-0.5 line-clamp-2 text-[11px] sm:text-xs ${stat.warn ? "font-semibold text-[#ffd27a]" : "text-[#fff]/60"}`}>{stat.note}</p>
      </div>)}
    </div>
  </section>;
}
