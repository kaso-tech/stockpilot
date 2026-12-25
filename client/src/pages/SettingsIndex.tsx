import { useAuth } from "@/_core/hooks/useAuth";
import { matchesSearch } from "@/lib/search";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Bell, BellRing, Boxes, Building2, ChevronRight, CircleDollarSign, DatabaseBackup, Factory, Gift, HandCoins, History, KeyRound, Landmark, LayoutDashboard, Palette, Printer, Puzzle, Search, Settings2, ShieldCheck, Tags, Truck, UsersRound } from "lucide-react";
import { useModuleStates, type ModuleId } from "@/hooks/useModuleStates";
import type { LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { Restricted } from "./AuditLog";

export type SettingsLink = { href: string; label: string; icon: LucideIcon; keywords: string; description?: string; /** Lien montré seulement si l’un de ces modules est activé. */ modules?: ModuleId[] };
export type SettingsSection = { id: string; label: string; links: SettingsLink[] };

// Règle de rangement : on active un module dans « Modules », on le règle dans la page de son domaine, on travaille depuis le menu.
export const settingsSections: SettingsSection[] = [
  { id: "company", label: "Entreprise", links: [
    { href: "/parametres/identite", icon: Building2, label: "Informations de l’entreprise", keywords: "entreprise société coordonnées logo identité" },
    { href: "/parametres/devise", icon: CircleDollarSign, label: "Devise et affichage des prix", keywords: "monnaie prix FCFA USD EUR arrondi" },
    { href: "/parametres/fiscalite", icon: Tags, label: "TVA, taxes et livraison", keywords: "taxe tva fiscalité taux livraison" },
    { href: "/parametres/finances", icon: Landmark, label: "Finances avancées", keywords: "approbation validation paiement seuil plan de comptes comptabilité syscohada export mode avancé" },
  ] },
  { id: "modules", label: "Modules", links: [{ href: "/parametres/modules", icon: Puzzle, label: "Modules de l’application", description: "Activer ou désactiver les fonctions selon votre activité", keywords: "module activer désactiver fonction lot péremption série service variante réglementé consigne emballage production recette commande livraison tournée crédit créance relance promotion fidélité points" }] },
  { id: "catalog", label: "Catalogue et stock", links: [
    { href: "/parametres/types-produits", icon: Boxes, label: "Types de produits", keywords: "produit lot péremption date série service variante taille couleur caractéristiques catalogue" },
    { href: "/parametres/catalogue-stock", icon: Factory, label: "Produits réglementés, consignes et production", keywords: "réglementé autorisation ordonnance consigne emballage casier bouteille gaz production recette fabrication", modules: ["regulated", "containers", "production"] },
  ] },
  { id: "sales", label: "Vente et caisse", links: [
    { href: "/parametres/pos/rattachement", icon: UsersRound, label: "Rattachement des ventes", keywords: "agent caissier commission affectation" },
    { href: "/parametres/pos/paiements", icon: Settings2, label: "Moyens de paiement", keywords: "paiement encaissement cash carte mobile money" },
    { href: "/parametres/pos/actions-vendeurs", icon: ShieldCheck, label: "Autorisations des vendeurs", keywords: "vendeur sécurité permission remise remboursement prix" },
    { href: "/parametres/livraisons", icon: Truck, label: "Commandes et tournées de livraison", keywords: "commande client bon de livraison tournée livreur véhicule", modules: ["orders", "runs"] },
  ] },
  { id: "customers", label: "Clients et recouvrement", links: [
    { href: "/parametres/credit", icon: HandCoins, label: "Crédit clients", keywords: "crédit plafond délai paiement échéance créance", modules: ["credit"] },
    { href: "/parametres/relances", icon: BellRing, label: "Relances de paiement", keywords: "relance rappel impayé message modèle whatsapp sms e-mail automatique", modules: ["reminders"] },
  ] },
  { id: "loyalty", label: "Promotions et fidélité", links: [{ href: "/parametres/promotions-fidelite", icon: Gift, label: "Promotions et barème des points", keywords: "promotion remise fidélité points barème", modules: ["promotions", "loyalty"] }] },
  { id: "printing", label: "Impression", links: [{ href: "/parametres/impression", icon: Printer, label: "Documents, tickets et imprimante", keywords: "impression imprimante thermique ticket caisse reçu facture a4 signature" }] },
  { id: "notifications", label: "Notifications", links: [{ href: "/parametres/notifications", icon: Bell, label: "Alertes envoyées et préférences", keywords: "notification alerte cloche rôle son téléphone" }] },
  { id: "account", label: "Mon compte", links: [
    { href: "/parametres/apparence", icon: Palette, label: "Apparence", keywords: "thème couleur interface" },
    { href: "/parametres/tableau-de-bord", icon: LayoutDashboard, label: "Tableau de bord", keywords: "dashboard indicateur widget accueil" },
    { href: "/parametres/securite", icon: KeyRound, label: "Sécurité du compte", keywords: "sécurité session mot de passe compte" },
  ] },
  { id: "security", label: "Sécurité et traçabilité", links: [
    { href: "/parametres/utilisateurs", icon: UsersRound, label: "Utilisateurs et rôles", keywords: "équipe rôles droits permissions accès" },
    { href: "/parametres/historique", icon: History, label: "Historique des paramètres", keywords: "audit journal historique traçabilité" },
  ] },
  { id: "continuity", label: "Données et continuité", links: [{ href: "/sauvegardes", icon: DatabaseBackup, label: "Sauvegardes", keywords: "backup archive restauration export" }] },
];

/** Retire les liens des modules désactivés (et les sections devenues vides). */
export function visibleSettingsSections(states: Partial<Record<ModuleId, boolean>> | null, sections = settingsSections) {
  if (!states) return sections;
  return sections.map(section => ({ ...section, links: section.links.filter(link => !link.modules || link.modules.some(id => states[id])) })).filter(section => section.links.length > 0);
}

export function filterSettingsSections(query: string, sections = settingsSections) {
  if (!query.trim()) return sections;
  return sections.map(section => ({ ...section, links: section.links.filter(link => matchesSearch(query, section.label, link.label, link.keywords)) })).filter(section => section.links.length > 0);
}

export default function SettingsIndex() {
  const { user } = useAuth();
  const [query, setQuery] = useState("");
  const modules = useModuleStates(user?.role === "admin");
  const available = useMemo(() => visibleSettingsSections(modules.ready ? modules.states : null), [modules.ready, modules.states]);
  const filteredSections = useMemo(() => filterSettingsSections(query, available), [query, available]);
  if (user?.role !== "admin") return <Restricted title="Paramètres" description="La personnalisation de l’organisation est réservée aux administrateurs." />;
  return <div className="mx-auto max-w-5xl space-y-5">
    <header><h1 className="text-[22px] font-bold tracking-tight text-foreground">Paramètres</h1></header>
    <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-faint" /><Input value={query} onChange={event => setQuery(event.target.value)} placeholder="Rechercher un paramètre…" aria-label="Rechercher un paramètre" className="border-border bg-card pl-9 text-foreground placeholder:text-faint" /></div>
    {filteredSections.length ? <div className="space-y-4">{filteredSections.map(section => <section key={section.id} aria-labelledby={`settings-section-${section.id}`}><h2 id={`settings-section-${section.id}`} className="mb-1 px-1 text-sm font-semibold text-muted-foreground">{section.label}</h2><Card className="border-border bg-card gap-0 py-0"><CardContent className="divide-y divide-border p-1.5">{section.links.map(item => <Link key={item.href} href={item.href} className="group flex items-center gap-3 rounded-xl px-3.5 py-3 transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><item.icon className="h-4 w-4" /></span><span className="min-w-0 flex-1"><span className="block font-semibold text-foreground">{item.label}</span>{item.description && <span className="block text-xs text-muted-foreground">{item.description}</span>}</span><ChevronRight className="h-5 w-5 shrink-0 text-faint transition group-hover:translate-x-0.5 group-hover:text-primary" /></Link>)}</CardContent></Card></section>)}</div> : <Card className="border-border bg-card"><CardContent className="px-4 py-12 text-center text-sm text-muted-foreground">Aucun paramètre ne correspond à « {query} ».</CardContent></Card>}
  </div>;
}
