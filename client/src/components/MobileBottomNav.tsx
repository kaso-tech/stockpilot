import { useEffect, useState } from "react";
import { FilePlus2, Home, PackageSearch, ReceiptText, Settings, ShoppingCart, Ticket, UserRound, Wallet, type LucideIcon } from "lucide-react";
import { useLocation } from "wouter";
import { hidesMobileNav, isActiveTab, type MobileNavIcon, type MobileNavItem } from "@/lib/mobileNav";
import { cn } from "@/lib/utils";

const ICONS: Record<MobileNavIcon, LucideIcon> = { home: Home, sales: ReceiptText, products: PackageSearch, customers: UserRound, settings: Settings, pos: ShoppingCart, quote: FilePlus2, earnings: Wallet, tickets: Ticket };

/** Un champ de saisie a le focus : le clavier du téléphone est ouvert, la barre s’efface pour lui laisser la place. */
function useTyping() {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const isField = (target: EventTarget | null) => target instanceof HTMLElement && target.matches("input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea, select, [contenteditable=true]");
    const onIn = (event: FocusEvent) => { if (isField(event.target)) setTyping(true); };
    const onOut = () => window.setTimeout(() => setTyping(isField(document.activeElement)), 50);
    document.addEventListener("focusin", onIn); document.addEventListener("focusout", onOut);
    return () => { document.removeEventListener("focusin", onIn); document.removeEventListener("focusout", onOut); };
  }, []);
  return typing;
}

/** Hauteur réservée en bas des pages quand la barre est visible (onglets + zone des gestes du téléphone). */
export const MOBILE_NAV_PADDING = "pb-[calc(4.75rem+env(safe-area-inset-bottom))]";

/**
 * Barre de navigation du bas, téléphone uniquement : les raccourcis du quotidien selon le rôle et un bouton central
 * pour l’action principale (vente rapide, nouveau devis). Le menu ☰ en haut reste le menu complet.
 */
export function MobileBottomNav({ tabs, center }: { tabs: MobileNavItem[]; center: MobileNavItem | null }) {
  const [location, setLocation] = useLocation();
  const typing = useTyping();
  if (hidesMobileNav(location) || typing || tabs.length + (center ? 1 : 0) < 2) return null;
  // Bouton central au milieu des onglets (2 avant, le reste après).
  const before = tabs.slice(0, 2); const after = tabs.slice(2);
  const Tab = ({ item }: { item: MobileNavItem }) => {
    const Icon = ICONS[item.icon]; const active = isActiveTab(item, location);
    return <button type="button" onClick={() => setLocation(item.path)} aria-current={active ? "page" : undefined} className={cn("flex min-w-0 flex-1 flex-col items-center justify-end gap-0.5 rounded-xl px-1 pb-1.5 text-[11px] font-medium transition active:scale-95", active ? "text-primary" : "text-muted-foreground hover:text-foreground")}>
      <span className={cn("grid h-7 w-12 place-items-center rounded-full transition", active && "bg-primary/12")}><Icon className="h-[19px] w-[19px]" strokeWidth={active ? 2.4 : 2} /></span>
      <span className="max-w-full truncate leading-tight">{item.label}</span>
    </button>;
  };
  return <nav aria-label="Navigation principale" className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(15,23,42,0.06)] backdrop-blur md:hidden">
    <div className="mx-auto flex h-16 max-w-lg items-stretch gap-1 px-2">
      {before.map(item => <Tab key={item.key} item={item} />)}
      {center && (() => { const Icon = ICONS[center.icon]; const active = isActiveTab(center, location); return <button type="button" onClick={() => setLocation(center.path)} aria-current={active ? "page" : undefined} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-0.5 pb-1.5 text-[11px] font-semibold text-primary active:scale-95">
        <span className="-mt-7 grid h-14 w-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/30 ring-4 ring-background"><Icon className="h-6 w-6" /></span>
        <span className="max-w-full truncate leading-tight">{center.label}</span>
      </button>; })()}
      {after.map(item => <Tab key={item.key} item={item} />)}
    </div>
  </nav>;
}
