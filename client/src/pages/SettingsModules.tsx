import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { SettingsPageHeader } from "@/components/settings/SettingsPageHeader";
import { useModuleStates, type ModuleId } from "@/hooks/useModuleStates";
import { usePlan } from "@/hooks/usePlan";
import { cheapestPlanFor } from "@shared/plans";
import { trpc } from "@/lib/trpc";
import { Lock, BellRing, CalendarClock, ChevronRight, ClipboardList, Factory, Gift, Globe, HandCoins, Layers, Package, ScanBarcode, Settings2, ShieldCheck, Tags, Ticket, Truck, Clock, FileSignature, Wrench, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Link } from "wouter";
import { Restricted } from "./AuditLog";

/** configure : page de réglage propre au module ; open : écran de travail du module (profils, emballages, recettes…). */
type ModuleInfo = { id: ModuleId; icon: LucideIcon; label: string; description: string; configure?: string; open?: { href: string; label: string } };
export const MODULE_FAMILIES: { label: string; modules: ModuleInfo[] }[] = [
  { label: "Catalogue et stock", modules: [
    { id: "lot", icon: CalendarClock, label: "Lots et péremption", description: "Numéro de lot et date de péremption à chaque entrée ; le plus ancien sort en premier.", configure: "/parametres/modules/lots", open: { href: "/peremptions", label: "Péremptions" } },
    { id: "serial", icon: ScanBarcode, label: "Numéros de série", description: "IMEI ou numéro de série par unité, garantie suivie à la vente.", open: { href: "/numeros-serie", label: "Numéros de série" } },
    { id: "service", icon: Wrench, label: "Services", description: "Prestations vendues sans stock : installation, réparation, livraison." },
    { id: "variants", icon: Layers, label: "Produits à variantes", description: "Tailles, couleurs, contenances : un stock et un prix par variante.", open: { href: "/stock-variantes", label: "Stock par variante" } },
    { id: "regulated", icon: ShieldCheck, label: "Produits réglementés", description: "Vente sur présentation d’une autorisation valable, registre des opérations.", open: { href: "/reglementations", label: "Profils et autorisations" } },
    { id: "containers", icon: Package, label: "Emballages consignés", description: "Casiers, bouteilles et bonbonnes suivis chez les clients et les fournisseurs.", open: { href: "/consignes", label: "Emballages et consignes" } },
    { id: "production", icon: Factory, label: "Recettes et production", description: "Recettes, fabrication et coût de revient ; ingrédients déduits à la vente.", open: { href: "/production", label: "Recettes et production" } },
  ] },
  { label: "Ventes et livraison", modules: [
    { id: "orders", icon: ClipboardList, label: "Commandes clients et bons de livraison", description: "Commandes au prix convenu, livrées en une ou plusieurs fois.", open: { href: "/commandes", label: "Commandes" } },
    { id: "runs", icon: Truck, label: "Tournées de livraison", description: "Feuille de route par livreur, encaissement chez le client, retour rapproché.", open: { href: "/tournees", label: "Tournées" } },
  ] },
  { label: "Clients et recouvrement", modules: [
    { id: "credit", icon: HandCoins, label: "Crédit clients", description: "Plafond et délai par client, échéances des factures et créances.", configure: "/parametres/modules/credit", open: { href: "/creances", label: "Créances" } },
    { id: "reminders", icon: BellRing, label: "Relances de paiement", description: "Clients à relancer chaque jour, messages prêts, promesses de paiement.", configure: "/parametres/modules/relances", open: { href: "/relances", label: "Relances du jour" } },
    { id: "portal", icon: Globe, label: "Portail client", description: "Lien personnel envoyé par WhatsApp : le client voit ses factures, ce qu’il doit, ses points, et passe commande si les commandes sont activées.", open: { href: "/clients", label: "Créer un lien depuis la fiche client" } },
  ] },
  { label: "Fidélisation", modules: [
    { id: "promotions", icon: Tags, label: "Promotions", description: "Remises datées appliquées d’office en caisse et sur les factures.", open: { href: "/promotions", label: "Promotions" } },
    { id: "loyalty", icon: Gift, label: "Fidélité", description: "Points gagnés à chaque achat payé, utilisés en remise.", configure: "/parametres/modules/fidelite", open: { href: "/fidelite", label: "Clients fidèles" } },
  ] },
  { label: "Caisse", modules: [
    { id: "vouchers", icon: Ticket, label: "Avoirs de monnaie", description: "Quand la caisse n’a pas la monnaie, le reste devient un bon (code et QR code) utilisable au prochain achat ; retours remboursables en avoir.", configure: "/parametres/modules/avoirs", open: { href: "/avoirs", label: "Avoirs" } },
  ] },
  { label: "Équipe", modules: [
    { id: "attendance", icon: Clock, label: "Pointage des agents", description: "Arrivées et départs pointés par un responsable, sur une borne avec code PIN ou depuis son téléphone ; retards, absences, heures et lien avec la paie.", configure: "/parametres/modules/pointage", open: { href: "/pointage", label: "Pointage" } },
    { id: "contracts", icon: FileSignature, label: "Contrats de l’équipe", description: "Type et durée du contrat de chaque membre dès sa création, période d’essai, préavis, indemnité de fin de contrat et durée de l’indemnité journalière ; alerte avant la fin, renouvellement.", configure: "/parametres/modules/contrats", open: { href: "/agents", label: "Équipe" } },
  ] },
];

/** Paramètres › Modules : le seul endroit où l’on active ou désactive une fonction. Un module désactivé disparaît du menu et des réglages. */
export default function SettingsModules() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const utils = trpc.useUtils();
  const { ready, states, data } = useModuleStates(isAdmin);
  const { plan, allows } = usePlan(isAdmin);
  const done = (label: string, on: boolean) => toast.success(`${label} ${on ? "activé" : "désactivé"}.`);
  const fail = (error: { message: string }) => toast.error(error.message);
  const productTypes = trpc.productTypes.save.useMutation({ onSuccess: () => { void utils.productTypes.invalidate(); void utils.expiry.invalidate(); }, onError: fail });
  const regulated = trpc.authorizations.saveSettings.useMutation({ onSuccess: () => void utils.authorizations.invalidate(), onError: fail });
  const containers = trpc.containers.saveSettings.useMutation({ onSuccess: () => void utils.containers.invalidate(), onError: fail });
  const production = trpc.production.saveSettings.useMutation({ onSuccess: () => void utils.production.invalidate(), onError: fail });
  const orders = trpc.customerOrders.saveSettings.useMutation({ onSuccess: () => void utils.customerOrders.invalidate(), onError: fail });
  const runs = trpc.deliveryRuns.saveSettings.useMutation({ onSuccess: () => void utils.deliveryRuns.invalidate(), onError: fail });
  const credit = trpc.customerCredit.saveSettings.useMutation({ onSuccess: () => void utils.customerCredit.invalidate(), onError: fail });
  const reminders = trpc.customerReminders.saveSettings.useMutation({ onSuccess: result => { void utils.customerReminders.invalidate(); if (result.scheduleError) toast.warning(result.scheduleError); }, onError: fail });
  const portal = trpc.customerPortal.saveSettings.useMutation({ onSuccess: () => void utils.customerPortal.invalidate(), onError: fail });
  const promotions = trpc.promotions.saveSettings.useMutation({ onSuccess: () => void utils.promotions.invalidate(), onError: fail });
  const vouchers = trpc.changeVouchers.saveSettings.useMutation({ onSuccess: () => { void utils.changeVouchers.invalidate(); void utils.commerce.settings.invalidate(); }, onError: fail });
  const attendance = trpc.attendance.saveSettings.useMutation({ onSuccess: () => { void utils.attendance.invalidate(); }, onError: fail });
  const contracts = trpc.staffContracts.saveSettings.useMutation({ onSuccess: () => { void utils.staffContracts.invalidate(); }, onError: fail });
  const pending = [productTypes, regulated, containers, production, orders, runs, credit, reminders, promotions, portal, vouchers, attendance, contracts].some(mutation => mutation.isPending);
  if (!isAdmin) return <Restricted title="Modules" description="L’activation des modules est réservée aux administrateurs." />;

  const toggle = (module: ModuleInfo, on: boolean) => {
    const ok = { onSuccess: () => done(module.label, on) };
    const types = data.productTypes?.enabled ?? [];
    const promo = data.promotions;
    const promoCurrent = promo ? { promotionsEnabled: promo.promotionsEnabled, loyaltyEnabled: promo.loyalty.enabled, earnPerCents: promo.loyalty.earnPerCents, pointValueCents: promo.loyalty.pointValueCents, minRedeemPoints: promo.loyalty.minRedeemPoints } : null;
    switch (module.id) {
      case "lot": case "serial": case "service": return productTypes.mutate({ enabled: on ? Array.from(new Set([...types, module.id])) : types.filter(type => type !== module.id) }, ok);
      case "variants": return productTypes.mutate({ enabled: types, variantsEnabled: on }, ok);
      case "regulated": return regulated.mutate({ enabled: on }, ok);
      case "containers": return containers.mutate({ enabled: on }, ok);
      case "production": return production.mutate({ enabled: on }, ok);
      case "orders": return orders.mutate({ enabled: on }, ok);
      case "runs": return runs.mutate({ enabled: on }, ok);
      case "credit": { const current = data.credit; return credit.mutate({ enabled: on, defaultPaymentTermDays: current?.defaultPaymentTermDays ?? 30, blockCreditWhenOverdue: Boolean(current?.blockCreditWhenOverdue) }, ok); }
      case "reminders": return reminders.mutate({ enabled: on }, ok);
      case "portal": return portal.mutate({ enabled: on }, ok);
      case "promotions": return promoCurrent && promotions.mutate({ ...promoCurrent, promotionsEnabled: on }, ok);
      case "loyalty": return promoCurrent && promotions.mutate({ ...promoCurrent, loyaltyEnabled: on }, ok);
      case "vouchers": { const current = data.vouchers; return vouchers.mutate({ enabled: on, customerMode: current?.customerMode ?? "optional", expiryDays: current?.expiryDays ?? null, onReturns: current?.onReturns ?? true }, ok); }
      case "attendance": { const current = data.attendance; return attendance.mutate({ enabled: on, supervisorEnabled: current?.supervisorEnabled ?? true, managersCanClock: current?.managersCanClock ?? true, kioskEnabled: current?.kioskEnabled ?? false, selfEnabled: current?.selfEnabled ?? false, photoMode: current?.photoMode ?? "off", gpsMode: current?.gpsMode ?? "off", gpsRadiusMeters: current?.gpsRadiusMeters ?? null, lateToleranceMinutes: current?.lateToleranceMinutes ?? 10, autoCloseHours: current?.autoCloseHours ?? 14, payrollDeduction: current?.payrollDeduction ?? false }, ok); }
      case "contracts": { const current = data.contracts; return contracts.mutate({ enabled: on, alertDays: current?.alertDays ?? 30, noticeDays: current?.noticeDays ?? 15, indemnityMode: current?.indemnityMode ?? "none", indemnityValue: current?.indemnityValue ?? 0 }, ok); }
    }
  };
  const activeCount = Object.values(states).filter(Boolean).length;

  return <div className="mx-auto max-w-4xl space-y-6">
    <SettingsPageHeader title="Modules" description="Activez seulement ce dont votre activité a besoin. Un module désactivé n’apparaît ni dans le menu, ni dans les réglages, ni dans les écrans de vente ; ses données sont conservées." />
    {plan?.modules && <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">Offre {plan.name} : les modules marqués d’un cadenas sont inclus dans une offre supérieure. <Link href="/abonnement" className="font-medium text-primary hover:underline">Voir les offres</Link></p>}
    {ready && <p className="text-sm text-muted-foreground">{activeCount ? `${activeCount} module${activeCount > 1 ? "s" : ""} activé${activeCount > 1 ? "s" : ""}.` : "Aucun module activé : KasoCaisse fonctionne en mode simple."}</p>}
    {MODULE_FAMILIES.map(family => <section key={family.label} aria-labelledby={`family-${family.label}`}>
      <h2 id={`family-${family.label}`} className="mb-1 px-1 text-sm font-semibold text-muted-foreground">{family.label}</h2>
      <Card className="gap-0 py-0"><CardContent className="divide-y divide-border p-0">{family.modules.map(module => {
        const on = states[module.id];
        const id = `module-${module.id}`;
        const locked = !on && !allows(module.id);
        const upgrade = locked ? cheapestPlanFor(module.id) : null;
        return <div key={module.id} className="flex items-start gap-3 px-4 py-3.5">
          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${on ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}><module.icon className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2"><label htmlFor={id} className="font-semibold text-foreground">{module.label}</label>{ready && (locked ? <Link href="/abonnement"><Badge variant="outline" className="cursor-pointer border-0 bg-primary/10 text-primary"><Lock className="mr-1 h-3 w-3" />Offre {upgrade?.name ?? "supérieure"}</Badge></Link> : <Badge variant="outline" className={on ? "border-0 bg-success-soft text-success" : "border-0 bg-muted text-muted-foreground"}>{on ? "Activé" : "Désactivé"}</Badge>)}</div>
            <p className="mt-0.5 text-xs text-muted-foreground">{module.description}</p>
            {on && (module.configure || module.open) && <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">{module.configure && <Link href={module.configure} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"><Settings2 className="h-3.5 w-3.5" />Configurer</Link>}{module.open && <Link href={module.open.href} className="inline-flex items-center gap-0.5 text-xs font-medium text-muted-foreground hover:text-primary hover:underline">{module.open.label}<ChevronRight className="h-3.5 w-3.5" /></Link>}</div>}
          </div>
          <Switch id={id} checked={on} disabled={!ready || pending || locked} onCheckedChange={value => toggle(module, value)} />
        </div>;
      })}</CardContent></Card>
    </section>)}
  </div>;
}
