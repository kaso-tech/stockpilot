import { AnimatedNumber } from "@/components/AnimatedNumber";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrency } from "@/lib/format";
import type { CSSProperties, ReactNode } from "react";
import { usePreferences } from "@/contexts/PreferencesContext";
import { primaryForeground } from "@/lib/primaryColor";
import { heroPalette } from "@shared/heroStyles";
import { ArrowDownRight, ArrowUpRight, CalendarClock, CheckCircle2, Lock } from "lucide-react";

export type HeroStat = { label: string; value: string; note: string; warn?: boolean };
export type HeroBadge = { label: string; /** Version courte affichée sur téléphone. */ shortLabel?: string; tone: "up" | "down" | "neutral" | "ok"; icon?: "calendar" | "lock" | "check"; title?: string };

const BADGE_TONES: Record<HeroBadge["tone"], string> = { up: "text-(--hero-up)", down: "text-(--hero-down)", neutral: "text-(--hero-fg)/80", ok: "text-(--hero-up)" };

/**
 * Grand bloc d'indicateurs (accueil, Mon dépôt, Mes gains) : montant principal en grand, pastille, puis une rangée
 * de chiffres secondaires. Fond et couleurs selon le style choisi par l'entreprise (Apparence), exposés en variables
 * --hero-* pour le contenu libre (barre de progression…). Pas de text-white / border-white : les anciennes règles
 * du thème clair les réécrivent.
 */
export function HeroStats({ ariaLabel, eyebrow, amountCents, subline, badge, stats, loading, children }: { ariaLabel: string; eyebrow: ReactNode; amountCents: number; subline: string; badge?: HeroBadge | null; stats: HeroStat[]; loading: boolean; /** Contenu libre sous le montant (barre de progression…). */ children?: ReactNode }) {
  const { heroStyle, primaryColor } = usePreferences();
  const palette = heroPalette(heroStyle, primaryForeground(primaryColor) !== "#FFFFFF");
  const style = { background: palette.background, "--hero-fg": palette.fg, "--hero-up": palette.up, "--hero-down": palette.down, "--hero-warn": palette.warn, "--hero-pill": palette.pill } as CSSProperties;
  const BadgeIcon = badge ? badge.tone === "up" ? ArrowUpRight : badge.tone === "down" ? ArrowDownRight : badge.icon === "lock" ? Lock : badge.icon === "check" ? CheckCircle2 : CalendarClock : null;
  const badgeClass = (extra: string) => `items-center gap-1.5 rounded-full bg-(--hero-pill) font-semibold ${BADGE_TONES[badge?.tone ?? "neutral"]} ${extra}`;
  // Téléphone (< md) : format compact — pastille courte à côté du titre, montant plus petit avec la ligne d'appoint
  // à côté, notes des chiffres masquées sauf alerte. Ordinateur et tablette : format complet.
  return <section aria-label={ariaLabel} className="relative overflow-hidden rounded-2xl px-4 py-3.5 text-(--hero-fg) shadow-sm md:px-7 md:py-6" style={style} data-hero-style={heroStyle}>
    <span aria-hidden className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full border-[34px] border-(--hero-fg)/[0.06] md:-right-24 md:-top-28 md:h-80 md:w-80 md:border-[44px]" />
    <span aria-hidden className="pointer-events-none absolute -right-6 -top-14 hidden h-44 w-44 rounded-full border-2 border-(--hero-fg)/10 md:block" />
    <div className="relative flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 text-[10.5px] font-bold uppercase tracking-[0.14em] text-(--hero-fg)/70 md:text-xs md:tracking-[0.16em]">{eyebrow}</p>
          {!loading && badge && BadgeIcon && <span title={badge.title ?? badge.label} className={badgeClass("inline-flex shrink-0 px-2 py-0.5 text-[11px] md:hidden")}><BadgeIcon className="h-3.5 w-3.5" />{badge.shortLabel ?? badge.label}</span>}
        </div>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2 md:block md:mt-1.5">
          {loading ? <Skeleton className="mt-1 h-8 w-40 bg-(--hero-fg)/15 md:mt-2 md:h-10 md:w-44" /> : <p className="max-w-full truncate text-[26px] font-extrabold leading-tight tracking-tight md:text-[44px] md:leading-none"><AnimatedNumber value={amountCents} format={formatCurrency} /></p>}
          <p className="text-[11.5px] text-(--hero-fg)/70 md:mt-2 md:text-sm">{subline}</p>
        </div>
      </div>
      {!loading && badge && BadgeIcon && <span title={badge.title} className={badgeClass("hidden px-3 py-1.5 text-sm md:inline-flex")}><BadgeIcon className="h-4 w-4" />{badge.label}</span>}
    </div>
    {children && <div className="relative mt-3 md:mt-4">{children}</div>}
    <div className={`relative mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 border-t border-(--hero-fg)/15 pt-2.5 md:mt-6 md:gap-x-4 md:gap-y-4 md:pt-5 ${stats.length >= 4 ? "md:grid-cols-4" : "md:grid-cols-3"}`}>
      {stats.map(stat => <div key={stat.label} className="min-w-0">
        <p className="truncate text-[11.5px] font-medium text-(--hero-fg)/65 md:text-[13px]">{stat.label}</p>
        {loading ? <Skeleton className="mt-1 h-5 w-24 bg-(--hero-fg)/15 md:h-6" /> : <p className="truncate text-sm font-bold leading-tight md:mt-0.5 md:text-lg">{stat.value}</p>}
        <p className={`mt-0.5 line-clamp-2 text-[11px] md:text-xs ${stat.warn ? "font-semibold text-(--hero-warn)" : "hidden text-(--hero-fg)/60 md:block"}`}>{stat.note}</p>
      </div>)}
    </div>
  </section>;
}
