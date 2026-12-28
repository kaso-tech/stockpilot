import { storedFileUrl } from "@/lib/storedFileUrl";
import { ROLE_LABELS, type Role } from "@shared/permissions";
import { MOBILE_NAV_PADDING, MobileBottomNav } from "@/components/MobileBottomNav";
import { hidesMobileNav, mobileNavItems } from "@/lib/mobileNav";
import { formatCurrency } from "@/lib/format";
import { initialCompanyCode, normalizeCompanyCodeInput, storeCompanyCode } from "@/lib/companyCode";
import { OfflineBanner } from "@/components/OfflineBanner";
import { PlanBanner } from "@/components/PlanBanner";
import { useAuth } from "@/_core/hooks/useAuth";
import { can } from "@shared/permissions";
import { canOpenRoute } from "@shared/routePermissions";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DocumentVatRateSelector } from "@/components/DocumentVatRateSelector";
import {
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getPasswordStrength } from "@/lib/passwordStrength";
import { trpc } from "@/lib/trpc";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { useIsMobile } from "@/hooks/useMobile";
import { usePreferences } from "@/contexts/PreferencesContext";
import { useTheme } from "@/contexts/ThemeContext";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { useOffline } from "@/contexts/OfflineContext";
import {
  ArrowLeftRight,
  Archive,
  Bell,
  Globe,
  CalendarX2,
  PackageX,
  PiggyBank,
  ShieldAlert,
  Boxes,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  CalendarClock,
  Layers,
  ScanBarcode,
  Tags,
  CircleHelp,
  CloudOff,
  CloudUpload,
  ClipboardList,
  ClipboardCheck,
  CreditCard,
  FileText,
  DatabaseBackup,
  Eye,
  EyeOff,
  Loader2,
  WalletCards,
  Wallet,
  LayoutDashboard,
  LogOut,
  Mail,
  MonitorCog,
  Moon,
  Package,
  PackageSearch,
  ReceiptText,
  Ruler,
  Search,
  ShoppingCart,
  Sun,
  UsersRound,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Truck,
  BellRing,
  Gift,
  Tag,
  TrendingUp,
  TriangleAlert,
  UserRound,
  Warehouse,
  Landmark,
  Factory,
  HandCoins,
  Ticket,
  Clock3,
} from "lucide-react";
import { Link, useLocation } from "wouter";
import { useEffect, useState } from "react";
import { notifyDevice, playAlert } from "@/lib/notifySound";
import { toast } from "sonner";
import { DashboardLayoutSkeleton } from "./DashboardLayoutSkeleton";
import { DashboardHeaderTitle } from "./DashboardHeaderTitle";
import { COUNTRIES, COUNTRY_OPTIONS, DEFAULT_COUNTRY } from "@shared/countries";

type MenuItem = { icon: typeof LayoutDashboard; label: string; path: string };
type MenuSection = { label: string; items: MenuItem[] };

const menuSections: MenuSection[] = [
  { label: "Pilotage", items: [{ icon: LayoutDashboard, label: "Vue d’ensemble", path: "/" }, { icon: LayoutDashboard, label: "Pilotage consolidé", path: "/pilotage-entrepots" }, { icon: TrendingUp, label: "Rentabilité", path: "/rentabilite" }, { icon: TriangleAlert, label: "Alertes", path: "/alertes" }] },
  { label: "Ventes", items: [{ icon: ShoppingCart, label: "Vente Rapide", path: "/pos" }, { icon: ReceiptText, label: "Tickets", path: "/tickets" }, { icon: ReceiptText, label: "Factures", path: "/factures" }, { icon: FileText, label: "Devis", path: "/devis" }, { icon: Tag, label: "Promotions", path: "/promotions" }, { icon: Ticket, label: "Avoirs", path: "/avoirs" }] },
  { label: "Clients", items: [{ icon: UserRound, label: "Clients", path: "/clients" }, { icon: HandCoins, label: "Créances", path: "/creances" }, { icon: BellRing, label: "Relances", path: "/relances" }, { icon: Gift, label: "Fidélité", path: "/fidelite" }] },
  { label: "Livraisons", items: [{ icon: ClipboardList, label: "Commandes", path: "/commandes" }, { icon: Truck, label: "Tournées", path: "/tournees" }] },
  { label: "Catalogue", items: [{ icon: PackageSearch, label: "Produits", path: "/produits" }, { icon: Boxes, label: "Catégories", path: "/categories" }, { icon: Ruler, label: "Unités", path: "/unites" }, { icon: Tags, label: "Étiquettes", path: "/etiquettes" }, { icon: ShieldCheck, label: "Réglementations", path: "/reglementations" }, { icon: Factory, label: "Production", path: "/production" }] },
  { label: "Stock", items: [{ icon: Warehouse, label: "Entrepôts", path: "/entrepots" }, { icon: ArrowLeftRight, label: "Mouvements", path: "/mouvements" }, { icon: ArrowLeftRight, label: "Transferts", path: "/transferts-stock" }, { icon: ClipboardCheck, label: "Inventaires", path: "/inventaires" }, { icon: CalendarClock, label: "Péremptions", path: "/peremptions" }, { icon: ScanBarcode, label: "Numéros de série", path: "/numeros-serie" }, { icon: Layers, label: "Stock par variante", path: "/stock-variantes" }, { icon: Package, label: "Consignes", path: "/consignes" }] },
  { label: "Achats", items: [{ icon: Truck, label: "Fournisseurs", path: "/fournisseurs" }, { icon: FileText, label: "Bons de commande", path: "/bons-commande" }] },
  { label: "Équipe & finance", items: [{ icon: UsersRound, label: "Équipe & paie", path: "/agents" }, { icon: Clock3, label: "Pointage", path: "/pointage" }, { icon: WalletCards, label: "Dépenses", path: "/depenses" }, { icon: CalendarClock, label: "À payer", path: "/echeances" }, { icon: Landmark, label: "Trésorerie", path: "/tresorerie" }, { icon: WalletCards, label: "Caisse & comptabilité", path: "/comptabilite" }] },
  { label: "Administration", items: [{ icon: Archive, label: "Import & export", path: "/donnees" }, { icon: CloudUpload, label: "Synchronisation", path: "/synchronisation" }, { icon: DatabaseBackup, label: "Sauvegardes", path: "/sauvegardes" }, { icon: ClipboardList, label: "Journal", path: "/journal" }, { icon: SlidersHorizontal, label: "Paramètres", path: "/parametres" }] },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { loading, user } = useAuth();
  const utils = trpc.useUtils();
  const [publicLocation, setPublicLocation] = useLocation();
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [companyName, setCompanyName] = useState("");
  const [companyCountry, setCompanyCountry] = useState(guessCountry);
  const [administratorName, setAdministratorName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [emailToCheck, setEmailToCheck] = useState("");
  const [initialCode] = useState(() => initialCompanyCode());
  const [companyCode, setCompanyCode] = useState(initialCode.code);
  const [codeRemembered, setCodeRemembered] = useState(initialCode.remembered);
  const returnToDashboard = async () => { await utils.auth.me.invalidate(); setPublicLocation("/"); };
  const passwordLogin = trpc.auth.passwordLogin.useMutation({ onSuccess: async result => { storeCompanyCode(result.companyCode); await returnToDashboard(); }, onError: error => { if (/code entreprise/i.test(error.message)) setCodeRemembered(false); } });
  const registerCompany = trpc.auth.registerCompany.useMutation({ onSuccess: async result => { storeCompanyCode(result.companyCode); await utils.auth.me.invalidate(); setPublicLocation("/parametres/identite"); } });
  const emailLooksValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  useEffect(() => { const timer = window.setTimeout(() => setEmailToCheck(email.trim().toLowerCase()), 500); return () => window.clearTimeout(timer); }, [email]);
  const emailAvailability = trpc.auth.emailAvailability.useQuery({ email: emailToCheck || "invalide@example.test" }, { enabled: authMode === "register" && emailLooksValid && emailToCheck === email.trim().toLowerCase() });
  useEffect(() => { if (!user) setAuthMode(publicLocation === "/inscription" ? "register" : "login"); }, [publicLocation, user]);

  if (loading) return <DashboardLayoutSkeleton />;

  if (!user) {
    return (
      <div className="grid min-h-screen place-items-center bg-background px-6 text-foreground">
        <div className="w-full max-w-md rounded-3xl border border-border bg-card p-8 shadow-2xl ">
          <div className="mb-8 flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-2xl bg-primary text-primary-foreground">
              <Boxes className="h-6 w-6" />
            </div>
            <div>
              <p className="text-lg font-semibold tracking-tight">StockPilot</p>
              <p className="text-xs text-muted-foreground">Operations workspace</p>
            </div>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">{authMode === "login" ? "Accédez à votre espace commercial" : "Créez votre entreprise"}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{authMode === "login" ? "Saisissez le code de votre entreprise, votre e-mail ou identifiant et votre mot de passe." : "Créez le premier compte administrateur de votre espace StockPilot."}</p>
          {authMode === "login" && <LoginForm companyCode={companyCode} codeRemembered={codeRemembered} onCompanyCodeChange={value => setCompanyCode(normalizeCompanyCodeInput(value))} onChangeCompany={() => { setCodeRemembered(false); setCompanyCode(""); storeCompanyCode(null); }} email={email} password={password} rememberMe={rememberMe} pending={passwordLogin.isPending} error={passwordLogin.error?.message} onEmailChange={setEmail} onPasswordChange={setPassword} onRememberMeChange={setRememberMe} onSubmit={() => passwordLogin.mutate({ companyCode: companyCode || undefined, email, password, rememberMe })} onRegister={() => setPublicLocation("/inscription")} />}
          {authMode === "register" && <RegistrationForm companyName={companyName} companyCountry={companyCountry} onCompanyCountryChange={setCompanyCountry} administratorName={administratorName} email={email} password={password} passwordConfirmation={passwordConfirmation} rememberMe={rememberMe} emailLooksValid={emailLooksValid} emailAvailability={emailAvailability.data?.available} emailChecking={emailAvailability.isFetching || (emailLooksValid && emailToCheck !== email.trim().toLowerCase())} pending={registerCompany.isPending} error={registerCompany.error?.message} onCompanyNameChange={setCompanyName} onAdministratorNameChange={setAdministratorName} onEmailChange={setEmail} onPasswordChange={setPassword} onPasswordConfirmationChange={setPasswordConfirmation} onRememberMeChange={setRememberMe} onSubmit={() => registerCompany.mutate({ companyName, companyCountry, administratorName, email, password, rememberMe })} onBack={() => setPublicLocation("/")} />}
          <div className="hidden">
          {authMode === "login" ? <form onSubmit={event => { event.preventDefault(); passwordLogin.mutate({ email, password, rememberMe }); }} className="mt-6 space-y-3"><Input value={email} onChange={event => setEmail(event.target.value)} placeholder="E-mail ou identifiant" aria-label="E-mail ou identifiant" type="text" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" className="border-border bg-muted/50" /><Input value={password} onChange={event => setPassword(event.target.value)} placeholder="Mot de passe" type="password" autoComplete="current-password" className="border-border bg-muted/50" /><label htmlFor="remember-me" className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/50 px-3 py-2.5 text-left transition hover:border-primary/25"><Checkbox id="remember-me" checked={rememberMe} onCheckedChange={value => setRememberMe(value === true)} disabled={passwordLogin.isPending} className="mt-0.5 border-input" /><span><span className="block text-sm font-medium text-foreground">Se souvenir de moi</span><span className="mt-0.5 block text-xs text-muted-foreground">Prolonge la session sur cet appareil.</span></span></label><Button type="submit" disabled={passwordLogin.isPending || !email || !password} className="h-11 w-full bg-primary text-primary-foreground hover:bg-primary/90">{passwordLogin.isPending ? "Connexion…" : "Se connecter"}</Button>{passwordLogin.error && <p className="text-center text-xs text-destructive">{passwordLogin.error.message}</p>}<div className="relative py-1 text-center text-xs text-faint"><span className="relative z-10 bg-card px-3">Première utilisation ?</span><span className="absolute inset-x-0 top-1/2 border-t border-border" /></div><Button type="button" variant="outline" onClick={() => setPublicLocation("/inscription")} className="h-11 w-full border-primary/40 bg-primary/10 text-primary hover:bg-primary/20 hover:text-primary">Créer mon entreprise</Button></form> : <form onSubmit={event => { event.preventDefault(); if (password !== passwordConfirmation) return; registerCompany.mutate({ companyName, administratorName, email, password, rememberMe }); }} className="mt-6 space-y-3"><Input value={companyName} onChange={event => setCompanyName(event.target.value)} placeholder="Nom de l’entreprise" autoComplete="organization" className="border-border bg-muted/50" /><Input value={administratorName} onChange={event => setAdministratorName(event.target.value)} placeholder="Votre nom complet" autoComplete="name" className="border-border bg-muted/50" /><Input value={email} onChange={event => setEmail(event.target.value)} placeholder="Adresse e-mail professionnelle" type="email" autoComplete="email" className="border-border bg-muted/50" /><Input value={password} onChange={event => setPassword(event.target.value)} placeholder="Mot de passe (10 caractères minimum)" type="password" autoComplete="new-password" className="border-border bg-muted/50" /><Input value={passwordConfirmation} onChange={event => setPasswordConfirmation(event.target.value)} placeholder="Confirmer le mot de passe" type="password" autoComplete="new-password" className="border-border bg-muted/50" /><label htmlFor="remember-new-company" className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/50 px-3 py-2.5 text-left transition hover:border-primary/25"><Checkbox id="remember-new-company" checked={rememberMe} onCheckedChange={value => setRememberMe(value === true)} disabled={registerCompany.isPending} className="mt-0.5 border-input" /><span><span className="block text-sm font-medium text-foreground">Se souvenir de moi</span><span className="mt-0.5 block text-xs text-muted-foreground">Prolonge la session sur cet appareil.</span></span></label>{passwordConfirmation && password !== passwordConfirmation && <p className="text-xs text-destructive">Les mots de passe ne correspondent pas.</p>}<Button type="submit" disabled={registerCompany.isPending || !companyName || !administratorName || !email || password.length < 10 || password !== passwordConfirmation} className="h-11 w-full bg-primary text-primary-foreground hover:bg-primary/90">{registerCompany.isPending ? "Création…" : "Créer mon espace"}</Button>{registerCompany.error && <p className="text-center text-xs text-destructive">{registerCompany.error.message}</p>}<p className="px-1 text-center text-xs leading-5 text-muted-foreground">En créant votre espace, vous acceptez les <Link href="/conditions-utilisation" className="text-primary hover:underline">Conditions d’utilisation</Link> et reconnaissez avoir lu la <Link href="/politique-confidentialite" className="text-primary hover:underline">Politique de confidentialité</Link>.</p><button type="button" onClick={() => setPublicLocation("/")} className="w-full pt-1 text-sm font-medium text-primary hover:text-primary hover:underline">J’ai déjà un compte</button></form>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <SidebarProvider>
      <DashboardShell>{children}</DashboardShell>
    </SidebarProvider>
  );
}

function PasswordField({ value, onChange, placeholder, autoComplete, disabled = false }: { value: string; onChange: (value: string) => void; placeholder: string; autoComplete: string; disabled?: boolean }) {
  const [visible, setVisible] = useState(false);
  return <div className="relative"><Input value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} type={visible ? "text" : "password"} autoComplete={autoComplete} disabled={disabled} className="border-border bg-muted/50 pr-11" /><button type="button" onClick={() => setVisible(current => !current)} className="absolute inset-y-0 right-0 grid w-11 place-items-center text-muted-foreground transition hover:text-primary" aria-label={visible ? "Masquer le mot de passe" : "Afficher le mot de passe"}>{visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div>;
}

function PasswordStrength({ password }: { password: string }) {
  if (!password) return null;
  const { score, label } = getPasswordStrength(password);
  const state = label === "Faible" ? { tone: "bg-destructive", text: "text-destructive" } : label === "Moyen" ? { tone: "bg-warning", text: "text-warning" } : { tone: "bg-success", text: "text-success" };
  return <div className="px-1"><div className="flex items-center justify-between text-xs"><span className="text-muted-foreground">Force du mot de passe</span><span className={state.text}>{label}</span></div><div className="mt-1.5 grid grid-cols-5 gap-1">{Array.from({ length: 5 }, (_, index) => <span key={index} className={`h-1 rounded-full ${index < score ? state.tone : "bg-muted"}`} />)}</div><p className="mt-1.5 text-[11px] text-faint">Utilisez au moins 10 caractères, avec majuscule, minuscule, chiffre et symbole.</p></div>;
}

function LoginForm({ companyCode, codeRemembered, onCompanyCodeChange, onChangeCompany, email, password, rememberMe, pending, error, onEmailChange, onPasswordChange, onRememberMeChange, onSubmit, onRegister }: { companyCode: string; codeRemembered: boolean; onCompanyCodeChange: (value: string) => void; onChangeCompany: () => void; email: string; password: string; rememberMe: boolean; pending: boolean; error?: string; onEmailChange: (value: string) => void; onPasswordChange: (value: string) => void; onRememberMeChange: (value: boolean) => void; onSubmit: () => void; onRegister: () => void }) {
  return <form onSubmit={event => { event.preventDefault(); onSubmit(); }} className="mt-6 space-y-3">{codeRemembered && companyCode ? <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/50 px-3 py-2.5 text-sm"><span className="min-w-0"><span className="block text-xs text-muted-foreground">Entreprise</span><span className="block truncate font-mono font-semibold tracking-wide text-foreground">{companyCode}</span></span><button type="button" onClick={onChangeCompany} className="shrink-0 text-sm font-medium text-primary hover:underline">Changer</button></div> : <Input value={companyCode} onChange={event => onCompanyCodeChange(event.target.value)} placeholder="Code entreprise (ex. KASOTECH)" aria-label="Code entreprise" autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="organization" className="border-border bg-muted/50 font-mono uppercase tracking-wide placeholder:font-sans placeholder:normal-case placeholder:tracking-normal" />}<Input value={email} onChange={event => onEmailChange(event.target.value)} placeholder="E-mail ou identifiant" aria-label="E-mail ou identifiant" type="text" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" className="border-border bg-muted/50" /><PasswordField value={password} onChange={onPasswordChange} placeholder="Mot de passe" autoComplete="current-password" disabled={pending} /><label htmlFor="remember-me-main" className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/50 px-3 py-2.5 text-left transition hover:border-primary/25"><Checkbox id="remember-me-main" checked={rememberMe} onCheckedChange={value => onRememberMeChange(value === true)} disabled={pending} className="mt-0.5 border-input" /><span><span className="block text-sm font-medium text-foreground">Se souvenir de moi</span><span className="mt-0.5 block text-xs text-muted-foreground">Prolonge la session sur cet appareil.</span></span></label><Button type="submit" disabled={pending || !email || !password} className="h-11 w-full bg-primary text-primary-foreground hover:bg-primary/90">{pending ? "Connexion…" : "Se connecter"}</Button><Link href="/mot-de-passe-oublie" className="block min-h-11 py-3 text-right text-sm text-primary hover:underline">Mot de passe oublié ?</Link>{error && <p className="text-center text-xs text-destructive">{error}</p>}<div className="relative py-1 text-center text-xs text-faint"><span className="relative z-10 bg-card px-3">Première utilisation ?</span><span className="absolute inset-x-0 top-1/2 border-t border-border" /></div><Button type="button" variant="outline" onClick={onRegister} className="h-11 w-full border-primary/40 bg-primary/10 text-primary hover:bg-primary/20 hover:text-primary">Créer mon entreprise</Button></form>;
}

/** Pays proposé à l'inscription : déduit du fuseau horaire du navigateur, sinon le Burkina Faso. */
function guessCountry() {
  try { const zone = Intl.DateTimeFormat().resolvedOptions().timeZone; return COUNTRIES.find(country => country.timezone === zone)?.code ?? DEFAULT_COUNTRY; } catch { return DEFAULT_COUNTRY; }
}

function RegistrationForm({ companyName, companyCountry, onCompanyCountryChange, administratorName, email, password, passwordConfirmation, rememberMe, emailLooksValid, emailAvailability, emailChecking, pending, error, onCompanyNameChange, onAdministratorNameChange, onEmailChange, onPasswordChange, onPasswordConfirmationChange, onRememberMeChange, onSubmit, onBack }: { companyName: string; companyCountry: string; onCompanyCountryChange: (value: string) => void; administratorName: string; email: string; password: string; passwordConfirmation: string; rememberMe: boolean; emailLooksValid: boolean; emailAvailability: boolean | undefined; emailChecking: boolean; pending: boolean; error?: string; onCompanyNameChange: (value: string) => void; onAdministratorNameChange: (value: string) => void; onEmailChange: (value: string) => void; onPasswordChange: (value: string) => void; onPasswordConfirmationChange: (value: string) => void; onRememberMeChange: (value: boolean) => void; onSubmit: () => void; onBack: () => void }) {
  const emailState = !email ? null : !emailLooksValid ? "Adresse e-mail invalide" : emailChecking ? "Vérification de l’adresse…" : emailAvailability ? "Adresse e-mail disponible" : "Cette adresse e-mail est déjà utilisée";
  const emailTone = !email ? "" : !emailLooksValid || emailAvailability === false ? "text-destructive" : emailChecking ? "text-muted-foreground" : "text-success";
  const canSubmit = Boolean(companyName && administratorName && emailLooksValid && emailAvailability && !emailChecking && password.length >= 10 && password === passwordConfirmation);
  return <form onSubmit={event => { event.preventDefault(); if (canSubmit) onSubmit(); }} className="mt-6 space-y-3"><Input value={companyName} onChange={event => onCompanyNameChange(event.target.value)} placeholder="Nom de l’entreprise" autoComplete="organization" className="border-border bg-muted/50" /><select aria-label="Pays de l’entreprise" value={companyCountry} onChange={event => onCompanyCountryChange(event.target.value)} className="h-9 w-full rounded-md border border-border bg-muted/50 px-3 text-sm text-foreground">{COUNTRY_OPTIONS.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}</select><Input value={administratorName} onChange={event => onAdministratorNameChange(event.target.value)} placeholder="Votre nom complet" autoComplete="name" className="border-border bg-muted/50" /><div><Input value={email} onChange={event => onEmailChange(event.target.value)} placeholder="Adresse e-mail professionnelle" type="email" autoComplete="email" aria-invalid={Boolean(email && (!emailLooksValid || emailAvailability === false))} className="border-border bg-muted/50" />{emailState && <p className={`mt-1.5 px-1 text-xs ${emailTone}`}>{emailState}</p>}</div><PasswordField value={password} onChange={onPasswordChange} placeholder="Mot de passe (10 caractères minimum)" autoComplete="new-password" disabled={pending} /><PasswordStrength password={password} /><PasswordField value={passwordConfirmation} onChange={onPasswordConfirmationChange} placeholder="Confirmer le mot de passe" autoComplete="new-password" disabled={pending} />{passwordConfirmation && password !== passwordConfirmation && <p className="text-xs text-destructive">Les mots de passe ne correspondent pas.</p>}<label htmlFor="remember-new-company" className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/50 px-3 py-2.5 text-left transition hover:border-primary/25"><Checkbox id="remember-new-company" checked={rememberMe} onCheckedChange={value => onRememberMeChange(value === true)} disabled={pending} className="mt-0.5 border-input" /><span><span className="block text-sm font-medium text-foreground">Se souvenir de moi</span><span className="mt-0.5 block text-xs text-muted-foreground">Prolonge la session sur cet appareil.</span></span></label><Button type="submit" disabled={pending || !canSubmit} className="h-11 w-full bg-primary text-primary-foreground hover:bg-primary/90">{pending ? "Création…" : "Créer mon espace"}</Button>{error && <p className="text-center text-xs text-destructive">{error}</p>}<p className="px-1 text-center text-xs leading-5 text-muted-foreground">En créant votre espace, vous acceptez les <Link href="/conditions-utilisation" className="text-primary hover:underline">Conditions d’utilisation</Link> et reconnaissez avoir lu la <Link href="/politique-confidentialite" className="text-primary hover:underline">Politique de confidentialité</Link>.</p><button type="button" onClick={onBack} className="w-full pt-1 text-sm font-medium text-primary hover:text-primary hover:underline">J’ai déjà un compte</button></form>;
}

function DashboardShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const { currency } = usePreferences();
  const { activeWarehouseId, activeWarehouse, warehouses, isReady: warehouseReady, setActiveWarehouseId, singleWarehouse } = useActiveWarehouse();
  const { isOnline, pendingCount, sales: offlineSales, syncNow } = useOffline();
  const [location, setLocation] = useLocation();
  const { state, setOpenMobile } = useSidebar();
  const isCollapsed = state === "collapsed";
  const isMobile = useIsMobile();
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  useEffect(() => {
    const openNavigation = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setNavigationOpen(true);
      }
    };
    window.addEventListener("keydown", openNavigation);
    return () => window.removeEventListener("keydown", openNavigation);
  }, []);
  const platformAccess = trpc.platform.access.useQuery(undefined, { enabled: Boolean(user), retry: false });
  const isDocumentCreation = location === "/factures/nouvelle" || location === "/devis/nouveau";
  const { data: documentVatSettings } = trpc.commerce.settings.get.useQuery(undefined, { enabled: Boolean(user) && isDocumentCreation });
  const { data: vatRatePresets = [] } = trpc.vatRates.list.useQuery(undefined, { enabled: Boolean(user) && isDocumentCreation });
  // Le vendeur consulte toujours le catalogue (photos, prix, stock) ; les prix d’achat restent masqués sauf autorisation.
  const sellerAllowedPaths = new Set(["/", "/pos", "/tickets", "/factures", "/devis", "/commandes", "/tournees", "/clients", "/produits", "/synchronisation"]);
  // Mouvements de stock : réservés au gérant de dépôt et aux vendeurs autorisés à corriger le stock.
  const { data: sellerRules } = trpc.commerce.settings.get.useQuery(undefined, { enabled: user?.role === "seller", staleTime: 60_000 });
  // Vendeur gérant d’au moins un dépôt : accueil « Mon dépôt », alertes et transferts.
  const { data: managedDepots = [] } = trpc.depotSpace.managedWarehouses.useQuery(undefined, { enabled: user?.role === "seller" });
  const isDepotManager = user?.role === "seller" && managedDepots.length > 0;
  if (isDepotManager) { sellerAllowedPaths.add("/alertes"); sellerAllowedPaths.add("/transferts-stock"); sellerAllowedPaths.add("/peremptions"); }
  if (isDepotManager || sellerRules?.sellerCanCorrectStock) sellerAllowedPaths.add("/mouvements");
  // « Mes gains » : pour tout compte rattaché à une fiche de l’équipe (vendeur, agent, caissier, autre fonction).
  const { data: earningsSummary } = trpc.myEarnings.summary.useQuery(undefined, { enabled: Boolean(user), staleTime: 60_000 });
  const { data: attendanceSettings } = trpc.attendance.settings.useQuery(undefined, { enabled: Boolean(user), staleTime: 120_000, retry: false });
  const attendanceVisible = Boolean(attendanceSettings?.enabled && (attendanceSettings.canReport || attendanceSettings.canClockOthers || attendanceSettings.selfMember || (attendanceSettings.kioskEnabled && attendanceSettings.scope)));
  const earningsItem = { icon: Wallet, label: "Mes gains", path: "/mes-gains" };
  // Pointage : dans « Mon compte » pour les rôles à menu restreint (vendeur, caissier, agent) qui pointent ou font pointer.
  const limitedRole = user?.role === "seller" || user?.role === "cashier" || user?.role === "agent";
  const withEarnings = (sections: MenuSection[]): MenuSection[] => {
    const extra = [...(earningsSummary ? [earningsItem] : []), ...(limitedRole && attendanceVisible ? [{ icon: Clock3, label: "Pointage", path: "/pointage" }] : [])];
    if (!extra.length) return sections;
    const account = sections.find(section => section.label === "Mon compte");
    if (account) return sections.map(section => section === account ? { ...section, items: [...extra, ...section.items] } : section);
    return [...sections, { label: "Mon compte", items: extra }];
  };
  const sellerMenuSections: MenuSection[] = [
    ...menuSections.map(section => ({ ...section, items: section.items.filter(item => sellerAllowedPaths.has(item.path)).map(item => item.path === "/" ? { ...item, label: isDepotManager ? "Mon dépôt" : "Ma journée" } : item) })).filter(section => section.items.length > 0),
    // Les réglages du tableau de bord ne concernent pas l’accueil du vendeur (« Ma journée » / « Mon dépôt »).
    { label: "Mon compte", items: [{ icon: Settings2, label: "Apparence", path: "/parametres/apparence" }, { icon: ShieldCheck, label: "Sécurité", path: "/parametres/securite" }, { icon: Bell, label: "Notifications", path: "/parametres/notifications" }] },
  ];
  const roleMenuSections = menuSections.map(section => ({ ...section, items: section.items.filter(item => canOpenRoute(user?.role, item.path, user?.permissions)) })).filter(section => section.items.length)
  // Rôles sans accès aux Paramètres (gérant, comptable, magasinier…) : leurs réglages personnels dans « Mon compte ».
  if (user?.role !== "admin") roleMenuSections.push({ label: "Mon compte", items: [{ icon: Settings2, label: "Apparence", path: "/parametres/apparence" }, { icon: ShieldCheck, label: "Sécurité", path: "/parametres/securite" }, { icon: Bell, label: "Notifications", path: "/parametres/notifications" }] });
  // Agent commercial : son espace, ses clients, le catalogue et son compte.
  const agentMenuSections: MenuSection[] = [
    { label: "Mon activité", items: [{ icon: LayoutDashboard, label: "Mon espace", path: "/" }, { icon: UserRound, label: "Clients", path: "/clients" }, { icon: ClipboardList, label: "Commandes", path: "/commandes" }, { icon: PackageSearch, label: "Catalogue", path: "/produits" }] },
    { label: "Mon compte", items: [{ icon: Settings2, label: "Apparence", path: "/parametres/apparence" }, { icon: ShieldCheck, label: "Sécurité", path: "/parametres/securite" }, { icon: Bell, label: "Notifications", path: "/parametres/notifications" }] },
  ];
  // Caissier : sa caisse, la vente rapide, les clients et son compte.
  const cashierMenuSections: MenuSection[] = [
    { label: "Ma caisse", items: [{ icon: LayoutDashboard, label: "Encaissements", path: "/" }, { icon: ShoppingCart, label: "Vente rapide", path: "/pos" }, { icon: Truck, label: "Mes tournées", path: "/tournees" }, { icon: UserRound, label: "Clients", path: "/clients" }] },
    { label: "Mon compte", items: [{ icon: Settings2, label: "Apparence", path: "/parametres/apparence" }, { icon: ShieldCheck, label: "Sécurité", path: "/parametres/securite" }, { icon: Bell, label: "Notifications", path: "/parametres/notifications" }] },
  ];
  const baseMenuSections = withEarnings(user?.role === "cashier" ? cashierMenuSections : user?.role === "agent" ? agentMenuSections : user?.role === "seller" ? sellerMenuSections : roleMenuSections);
  // Entreprise à un seul entrepôt : transferts et comparaison entre entrepôts n’ont pas d’objet.
  // « Péremptions » n’apparaît que si l’entreprise suit des lots datés.
  const { data: expirySummary } = trpc.expiry.summary.useQuery(undefined, { enabled: Boolean(user) && canOpenRoute(user?.role, "/peremptions", user?.permissions) && user?.role !== "cashier" && user?.role !== "agent", refetchInterval: 300_000, staleTime: 60_000 });
  // « Stock par variante » : seulement si l’entreprise utilise des produits à variantes.
  const { data: containerSettings } = trpc.containers.settings.useQuery(undefined, { enabled: Boolean(user), staleTime: 120_000 });
  const { data: productionSettings } = trpc.production.settings.useQuery(undefined, { enabled: Boolean(user), staleTime: 120_000 });
  const { data: creditSettings } = trpc.customerCredit.settings.useQuery(undefined, { enabled: Boolean(user), staleTime: 120_000 });
  const { data: orderSettings } = trpc.customerOrders.settings.useQuery(undefined, { enabled: Boolean(user), staleTime: 120_000 });
  const { data: runSettings } = trpc.deliveryRuns.settings.useQuery(undefined, { enabled: Boolean(user), staleTime: 120_000 });
  const { data: reminderSettings } = trpc.customerReminders.settings.useQuery(undefined, { enabled: Boolean(user) && can(user?.role, "customers.view", user?.permissions), staleTime: 120_000, retry: false });
  const { data: promoSettings } = trpc.promotions.settings.useQuery(undefined, { enabled: Boolean(user), staleTime: 120_000, retry: false });
  const { data: voucherSettings } = trpc.changeVouchers.settings.useQuery(undefined, { enabled: Boolean(user), staleTime: 120_000, retry: false });
  const { data: authorizationSummary } = trpc.authorizations.summary.useQuery(undefined, { enabled: Boolean(user) && canOpenRoute(user?.role, "/reglementations", user?.permissions), refetchInterval: 600_000, staleTime: 120_000 });
  const { data: productTypeInfo } = trpc.productTypes.get.useQuery(undefined, { enabled: Boolean(user) && user?.role !== "cashier" && user?.role !== "agent", staleTime: 300_000 });
  const hiddenPaths = new Set([...(warehouseReady && singleWarehouse && warehouses.length === 1 ? ["/transferts-stock", "/pilotage-entrepots"] : []), ...(expirySummary?.enabled ? [] : ["/peremptions"]), ...(authorizationSummary?.enabled ? [] : ["/reglementations"]), ...(containerSettings?.enabled ? [] : ["/consignes"]), ...(productionSettings?.enabled ? [] : ["/production"]), ...(creditSettings?.enabled ? [] : ["/creances"]), ...(orderSettings?.enabled ? [] : ["/commandes"]), ...(runSettings?.enabled ? [] : ["/tournees"]), ...(reminderSettings?.enabled ? [] : ["/relances"]), ...(promoSettings?.promotionsEnabled ? [] : ["/promotions"]), ...(promoSettings?.loyalty.enabled ? [] : ["/fidelite"]), ...(voucherSettings?.enabled ? [] : ["/avoirs"]), ...(attendanceVisible ? [] : ["/pointage"]), ...(productTypeInfo?.variantsEnabled || productTypeInfo?.modelCount ? [] : ["/stock-variantes"]), ...(productTypeInfo?.enabled.includes("serial") || productTypeInfo?.usage?.serial ? [] : ["/numeros-serie"])]);
  const visibleMenuSections = hiddenPaths.size ? baseMenuSections.map(section => ({ ...section, items: section.items.filter(item => !hiddenPaths.has(item.path)) })).filter(section => section.items.length) : baseMenuSections;
  const visibleMenuItems = visibleMenuSections.flatMap(section => section.items);
  // Barre du bas (téléphone) : uniquement des pages que le menu du rôle autorise déjà.
  const menuPaths = new Set(visibleMenuItems.map(item => item.path));
  const canOpenFromNav = (path: string) => (menuPaths.has(path) || path.startsWith("/parametres") || path === "/mon-espace/devis/nouveau") && canOpenRoute(user?.role, path, user?.permissions) && (user?.role !== "seller" || sellerAllowedPaths.has(path) || path.startsWith("/parametres/"));
  const mobileNav = mobileNavItems({ role: user?.role, isDepotManager, canOpen: canOpenFromNav, hasEarnings: Boolean(earningsSummary) });
  const showMobileNav = isMobile && !hidesMobileNav(location);
  const navigateFromPalette = (path: string) => {
    setNavigationOpen(false);
    setLocation(path);
    if (isMobile) setOpenMobile(false);
  };
  const activeMenuItem = visibleMenuItems.find(item => item.path === location || (item.path === "/produits" && location.startsWith("/produits/")) || (item.path === "/clients" && location.startsWith("/clients/")) || (item.path === "/fournisseurs" && location.startsWith("/fournisseurs/")) || (item.path === "/bons-commande" && location.startsWith("/bons-commande/")) || (item.path === "/devis" && location.startsWith("/devis/")) || (item.path === "/tickets" && location.startsWith("/tickets/")) || (item.path !== "/" && location.startsWith(`${item.path}/`))) ?? visibleMenuItems[0];
  const initials = (user?.name || user?.email || "U").slice(0, 2).toUpperCase();
  // Même appellation que dans Équipe et paie et dans Utilisateurs et rôles.
  const accountRoleLabel = isDepotManager ? "Gérant" : user?.role === "custom" ? ((user as { customRoleName?: string | null }).customRoleName || "Rôle personnalisé") : user?.role ? ROLE_LABELS[user.role as Role] ?? "Utilisateur" : "Utilisateur";
  const isAdmin = can(user?.role, "finance.notifications", user?.permissions);
  // Changement d’entrepôt : dès que le compte a accès à plusieurs dépôts (administrateur, ou gérant de plusieurs dépôts).
  const canSwitchWarehouse = !singleWarehouse && warehouses.length > 1;
  const canRunBackup = user?.role === "admin" || user?.role === "seller";
  // Cloche : le serveur calcule les notifications du rôle (modules activés, dépôts gérés) et garde l'état « lu » par utilisateur, sur tous ses appareils.
  const utils = trpc.useUtils();
  const { data: notificationData } = trpc.notifications.list.useQuery(undefined, { enabled: Boolean(user) && isOnline, refetchInterval: 60_000, refetchOnWindowFocus: true, staleTime: 30_000, retry: false });
  const notifications = notificationData?.items ?? [];
  // Agent non pointé : son et notification de l'appareil une seule fois par alerte (la clé change si un autre agent s'ajoute).
  useEffect(() => {
    const fresh = notifications.filter(item => item.kind === "attendance" && !item.read);
    if (!fresh.length) return;
    let seen: string[] = [];
    try { seen = JSON.parse(sessionStorage.getItem("attendance-alerted") ?? "[]"); } catch { seen = []; }
    const unseen = fresh.filter(item => !seen.includes(item.key));
    if (!unseen.length) return;
    playAlert(unseen.some(item => !item.key.startsWith("attendance:recap:")) ? "warning" : "info");
    for (const item of unseen) notifyDevice(item.title, item.detail, item.key);
    try { sessionStorage.setItem("attendance-alerted", JSON.stringify([...seen, ...unseen.map(item => item.key)].slice(-50))); } catch { /* stockage indisponible */ }
  }, [notifications]);
  const markRead = trpc.notifications.markRead.useMutation({
    onMutate: async ({ keys }) => { await utils.notifications.list.cancel(); utils.notifications.list.setData(undefined, current => current ? { items: current.items.map(item => keys.includes(item.key) ? { ...item, read: true } : item), unreadCount: current.items.filter(item => !item.read && !keys.includes(item.key)).length } : current); },
    onSettled: () => { void utils.notifications.list.invalidate(); },
  });
  const runBackup = trpc.backups.runNow.useMutation({ onSuccess: archive => { toast.success(`Sauvegarde ${archive.filename} créée.`); void utils.notifications.list.invalidate(); }, onError: error => toast.error(error.message) });
  const openNotification = (item: { key: string; path: string; read: boolean }) => { if (!item.read) markRead.mutate({ keys: [item.key] }); setLocation(item.path); };
  const markAllNotificationsRead = () => { const keys = notifications.filter(item => !item.read).map(item => item.key); if (keys.length) markRead.mutate({ keys }); };

  return (
    <>
      <Sidebar collapsible="icon" className="border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
        <SidebarHeader className="h-18 justify-center border-b border-sidebar-border px-3">
          <button
            onClick={() => navigateFromPalette("/")}
            className="flex w-full items-center gap-3 rounded-xl p-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-primary"
            aria-label="Aller au tableau de bord"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-lg shadow-primary/20">
              <Boxes className="h-5 w-5" />
            </span>
            {!isCollapsed && (
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold tracking-tight text-foreground">StockPilot</span>
                <span className="block truncate text-[10px] font-medium uppercase tracking-[0.16em] text-primary/80">B2B Operations</span>
              </span>
            )}
          </button>
        </SidebarHeader>
        {canSwitchWarehouse && <div className="border-b border-sidebar-border px-3 py-3 sm:hidden">
          <p className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">Entrepôt actif</p>
          <Select value={activeWarehouseId ? String(activeWarehouseId) : ""} onValueChange={value => { setActiveWarehouseId(Number(value)); if (isMobile) setOpenMobile(false); }} disabled={!warehouseReady}>
            <SelectTrigger aria-label="Entrepôt actif" className="h-10 w-full min-w-0 overflow-hidden border-border bg-card text-foreground"><span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden"><Warehouse className="h-4 w-4 shrink-0 text-primary" /><span className="min-w-0 truncate"><SelectValue placeholder="Choisir un entrepôt" /></span></span></SelectTrigger>
            <SelectContent>{warehouses.map(warehouse => <SelectItem key={warehouse.id} value={String(warehouse.id)}>{warehouse.name}{warehouse.isDefault ? " · Principal" : ""}</SelectItem>)}</SelectContent>
          </Select>
        </div>}

        <SidebarContent className="px-3 py-5">
          <div className="space-y-4">{visibleMenuSections.map(section => <section key={section.label}>{!isCollapsed && <p className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">{section.label}</p>}<SidebarMenu className="gap-0.5">{section.items.map(item => { const isActive = location === item.path || (item.path === "/produits" && location.startsWith("/produits/")) || (item.path === "/clients" && location.startsWith("/clients/")) || (item.path === "/fournisseurs" && location.startsWith("/fournisseurs/")) || (item.path === "/bons-commande" && location.startsWith("/bons-commande/")) || (item.path === "/devis" && location.startsWith("/devis/")) || (item.path === "/tickets" && location.startsWith("/tickets/")) || (item.path === "/factures" && location.startsWith("/factures/")); return <SidebarMenuItem key={item.path}><SidebarMenuButton isActive={isActive} tooltip={item.label} onClick={() => navigateFromPalette(item.path)} className="relative h-9 rounded-lg px-3 text-muted-foreground hover:bg-accent hover:text-primary-foreground data-[active=true]:bg-primary-soft data-[active=true]:font-semibold data-[active=true]:text-primary data-[active=true]:before:absolute data-[active=true]:before:inset-y-2 data-[active=true]:before:left-0 data-[active=true]:before:w-[3px] data-[active=true]:before:rounded-r-full data-[active=true]:before:bg-primary"><item.icon className="h-[18px] w-[18px]" /><span className="font-medium">{item.label}</span></SidebarMenuButton></SidebarMenuItem>; })}</SidebarMenu></section>)}</div>
        </SidebarContent>

        <SidebarFooter className="border-t border-sidebar-border p-3">
          <DropdownMenu open={accountMenuOpen} onOpenChange={setAccountMenuOpen}>
            <DropdownMenuTrigger asChild>
              <button
                onPointerDown={event => event.preventDefault()}
                onClick={() => setAccountMenuOpen(current => !current)}
                className="flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Avatar className="h-8 w-8 shrink-0 border border-border">
                  {user?.avatarUrl && <AvatarImage src={storedFileUrl(user.avatarUrl) ?? undefined} alt="" className="object-cover" />}<AvatarFallback className="bg-muted text-[11px] font-semibold text-primary">{initials}</AvatarFallback>
                </Avatar>
                {!isCollapsed && (
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-foreground">{user?.name || "Utilisateur"}</span>
                    <span className="block truncate pt-0.5 text-[11px] text-faint">{user?.email || "Compte membre"}</span>
                  </span>
                )}
                {!isCollapsed && <ChevronDown className="h-3.5 w-3.5 text-faint" />}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side={isMobile ? "top" : "right"} sideOffset={8} className="w-56 border-border bg-popover text-popover-foreground">
              <DropdownMenuLabel className="font-normal">
                <p className="truncate text-sm font-medium">{user?.name || "Utilisateur"}</p>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">{user?.email}</p>
              </DropdownMenuLabel>
              <DropdownMenuSeparator className="bg-border" />
              <DropdownMenuItem className="cursor-default focus:bg-transparent">
                <Badge className="border-0 bg-primary-soft text-primary hover:bg-primary-soft">{accountRoleLabel}</Badge>
              </DropdownMenuItem>
              {isAdmin && <DropdownMenuSeparator className="bg-border" />}
              {isAdmin && <DropdownMenuItem onClick={() => navigateFromPalette("/aide")} className="cursor-pointer focus:bg-accent"><CircleHelp className="mr-2 h-4 w-4" />Aide</DropdownMenuItem>}
              {isAdmin && <DropdownMenuItem onClick={() => navigateFromPalette("/tarifs")} className="cursor-pointer focus:bg-accent"><WalletCards className="mr-2 h-4 w-4" />Tarification</DropdownMenuItem>}
              {isAdmin && <DropdownMenuItem onClick={() => navigateFromPalette("/abonnement")} className="cursor-pointer focus:bg-accent"><CreditCard className="mr-2 h-4 w-4" />Mon abonnement</DropdownMenuItem>}
              <DropdownMenuItem onClick={() => navigateFromPalette("/parametres/notifications")} className="cursor-pointer focus:bg-accent"><Bell className="mr-2 h-4 w-4" />Mes notifications</DropdownMenuItem>{isAdmin && <DropdownMenuItem onClick={() => navigateFromPalette("/politique-securite")} className="cursor-pointer focus:bg-accent"><ShieldCheck className="mr-2 h-4 w-4" />Politique de sécurité</DropdownMenuItem>}
              {isAdmin && <DropdownMenuItem onClick={() => navigateFromPalette("/contactez-nous")} className="cursor-pointer focus:bg-accent"><Mail className="mr-2 h-4 w-4" />Contactez-nous</DropdownMenuItem>}
              {isAdmin && <DropdownMenuItem onClick={() => navigateFromPalette("/conditions-utilisation")} className="cursor-pointer focus:bg-accent"><FileText className="mr-2 h-4 w-4" />Conditions d’utilisation</DropdownMenuItem>}
              {platformAccess.data?.platformRole && <DropdownMenuItem onClick={() => navigateFromPalette("/plateforme")} className="cursor-pointer focus:bg-accent"><MonitorCog className="mr-2 h-4 w-4" />Console plateforme</DropdownMenuItem>}
              <DropdownMenuSeparator className="bg-border" />
              <DropdownMenuItem onClick={logout} className="cursor-pointer text-destructive focus:bg-destructive-soft focus:text-destructive">
                <LogOut className="mr-2 h-4 w-4" /> Se déconnecter
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="min-w-0 bg-background text-foreground">
        <header className="app-header sticky top-0 z-40 flex h-16 items-center gap-3 border-b border-border bg-background/95 px-4 text-foreground shadow-sm backdrop-blur sm:px-6"><div className="lg:hidden"><SidebarTrigger className="h-9 w-9 rounded-lg border border-border bg-card text-muted-foreground hover:bg-accent" /></div><DashboardHeaderTitle activeMenuItem={activeMenuItem} /><Button type="button" variant="outline" onClick={() => setNavigationOpen(true)} className="ml-2 hidden h-9 min-w-36 justify-start gap-2 border-border bg-card px-3 text-muted-foreground shadow-none sm:flex" aria-label="Rechercher une page (Ctrl+K)"><Search className="h-4 w-4" /><span className="flex-1 text-left">Rechercher…</span><kbd className="rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-faint">⌘K</kbd></Button><Button type="button" variant="outline" size="icon" onClick={() => setNavigationOpen(true)} className="ml-1 h-9 w-9 border-border bg-card text-muted-foreground sm:hidden" aria-label="Rechercher une page"><Search className="h-4 w-4" /></Button>{canSwitchWarehouse && <div className="hidden min-w-0 sm:block"><Select value={activeWarehouseId ? String(activeWarehouseId) : ""} onValueChange={value => setActiveWarehouseId(Number(value))} disabled={!warehouseReady || !warehouses.length}><SelectTrigger aria-label="Entrepôt actif" className="h-9 min-w-[190px] border-border bg-card text-foreground"><span className="flex min-w-0 items-center gap-2"><Warehouse className="h-4 w-4 shrink-0 text-primary" /><SelectValue placeholder="Entrepôt actif" /></span></SelectTrigger><SelectContent>{warehouses.map(warehouse => <SelectItem key={warehouse.id} value={String(warehouse.id)}>{warehouse.name}{warehouse.isDefault ? " · Principal" : ""}</SelectItem>)}</SelectContent></Select></div>}<div className="ml-auto flex shrink-0 items-center gap-2"><ThemeHeaderToggle /><HeaderActions canRunBackup={canRunBackup} compact={isMobile} pending={runBackup.isPending} onBackup={() => runBackup.mutate()} notifications={notifications} onNotification={openNotification} onMarkAllNotificationsRead={markAllNotificationsRead} onSettings={() => setLocation("/parametres/notifications")} isOnline={isOnline} pendingOfflineSales={pendingCount} hasFailedOfflineSale={offlineSales.some(sale => sale.status === "failed")} onSync={() => void syncNow()} /></div></header>
        <main key={currency} className={`min-h-screen bg-background p-3 sm:p-5 lg:p-6 ${showMobileNav ? MOBILE_NAV_PADDING : ""}`}>{/* Contenu de chaque page en fondu, avec une légère montée. */}<OfflineBanner /><PlanBanner /><div key={location} className="animate-enter">{children}</div></main>
      </SidebarInset>
      {isMobile && <MobileBottomNav tabs={mobileNav.tabs} center={mobileNav.center} />}
      <CommandDialog open={navigationOpen} onOpenChange={setNavigationOpen} title="Rechercher dans StockPilot" description="Accéder à une page autorisée dans votre espace." className="sm:max-w-xl">
        <CommandInput placeholder="Rechercher une page…" />
        <CommandList className="max-h-[min(60vh,420px)] p-2">
          <CommandEmpty>Aucune page trouvée.</CommandEmpty>
          {visibleMenuSections.map(section => (
            <CommandGroup key={section.label} heading={section.label}>
              {section.items.map(item => (
                <CommandItem key={item.path} value={`${item.label} ${item.path}`} onSelect={() => navigateFromPalette(item.path)} className="rounded-md py-2.5">
                  <item.icon className="h-4 w-4" />
                  <span>{item.label}</span>
                  <span className="ml-auto text-xs text-faint">{item.path}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </CommandList>
      </CommandDialog>
    </>
  );
}

type BellNotification = { key: string; kind: string; title: string; detail: string; tone: "amber" | "violet" | "rose"; path: string; at: string; read: boolean };
const NOTIFICATION_ICONS: Record<string, typeof Bell> = { stock: PackageX, due: CalendarClock, backup: Archive, payroll: Wallet, budget: PiggyBank, expiry: CalendarX2, authorization: ShieldAlert, reminders: BellRing, orders: ClipboardList, runs: Truck, promotion: Tag, portal: Globe };
function timeAgo(iso: string) {
  // Alerte qui porte sur une journée (commandes du jour, tournée…) : « aujourd’hui », « hier », « il y a 3 j ».
  if (iso.endsWith("T00:00:00.000Z")) {
    const days = Math.round((Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(iso)) / 86_400_000);
    return days <= 0 ? "aujourd’hui" : days === 1 ? "hier" : `depuis ${days} j`;
  }
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return "à l’instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? "hier" : `il y a ${days} j`;
}

function HeaderActions({ canRunBackup, compact = false, pending, onBackup, notifications, onNotification, onMarkAllNotificationsRead, onSettings, isOnline, pendingOfflineSales, hasFailedOfflineSale, onSync }: { canRunBackup: boolean; compact?: boolean; pending: boolean; onBackup: () => void; notifications: BellNotification[]; onNotification: (notification: BellNotification) => void; onMarkAllNotificationsRead: () => void; onSettings: () => void; isOnline: boolean; pendingOfflineSales: number; hasFailedOfflineSale: boolean; onSync: () => void }) {
  const unreadCount = notifications.filter(notification => !notification.read).length;
  const urgentUnread = notifications.some(notification => !notification.read && notification.tone === "rose");
  const counter = unreadCount > 9 ? "9+" : String(unreadCount);
  const tones = { amber: "bg-warning-soft text-warning", violet: "bg-info-soft text-info", rose: "bg-destructive-soft text-destructive" };
  return <div className="flex items-center gap-2">{(!isOnline || pendingOfflineSales > 0) && <Button onClick={onSync} disabled={!isOnline} variant="outline" size={compact ? "icon" : "sm"} className={`h-9 border-border bg-card ${hasFailedOfflineSale ? "text-destructive" : !isOnline ? "text-warning" : "text-primary"}`} aria-label={!isOnline ? "Mode hors connexion" : `${pendingOfflineSales} vente(s) à synchroniser`}>{!isOnline ? <CloudOff className={`h-4 w-4 ${compact ? "" : "mr-2"}`} /> : <CloudUpload className={`h-4 w-4 ${compact ? "" : "mr-2"}`} />}{!compact && (!isOnline ? "Hors connexion" : `${pendingOfflineSales} à synchroniser`)}</Button>}{canRunBackup && <Button onClick={onBackup} disabled={pending} size={compact ? "icon" : "sm"} className="h-9 bg-primary text-primary-foreground hover:bg-primary/90" aria-label="Créer une sauvegarde maintenant">{pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Archive className={`h-4 w-4 ${compact ? "" : "mr-2"}`} />}{!compact && (pending ? "Sauvegarde…" : "Sauvegarder")}</Button>}<DropdownMenu><DropdownMenuTrigger asChild><Button size="icon" variant="outline" className="relative h-9 w-9 border-border bg-card text-foreground hover:bg-accent" aria-label={`${unreadCount} notification(s) non lue(s)`}><Bell className="h-4 w-4" />{unreadCount > 0 && <span className={`absolute -right-1.5 -top-1.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[9px] font-bold leading-none shadow-sm ${urgentUnread ? "bg-destructive text-destructive-foreground" : "bg-warning text-warning-foreground"}`}>{counter}</span>}</Button></DropdownMenuTrigger><DropdownMenuContent align="end" className="w-[min(360px,calc(100vw-1.5rem))] border-border bg-card p-0 text-foreground shadow-xl"><DropdownMenuLabel className="flex items-center justify-between gap-3 px-4 py-3"><span>Notifications{notifications.length ? <span className="ml-1.5 text-xs font-normal text-faint">{notifications.length}</span> : null}</span>{unreadCount > 0 ? <button type="button" onClick={onMarkAllNotificationsRead} className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"><CheckCheck className="h-3.5 w-3.5" />Tout marquer comme lu</button> : <span className="text-xs font-normal text-faint">Tout est à jour</span>}</DropdownMenuLabel><DropdownMenuSeparator className="bg-muted" />{notifications.length ? <div className="max-h-[min(420px,70vh)] overflow-y-auto py-1">{notifications.map(notification => { const Icon = NOTIFICATION_ICONS[notification.kind] ?? CircleAlert; return <DropdownMenuItem key={notification.key} onClick={() => onNotification(notification)} className={`cursor-pointer items-start gap-3 px-4 py-3 focus:bg-accent ${notification.read ? "" : "bg-primary/5"}`}><span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg ${tones[notification.tone]}`}><Icon className="h-4 w-4" /></span><span className="min-w-0 flex-1"><span className="flex items-center gap-2"><span className={`block text-sm text-foreground ${notification.read ? "font-medium" : "font-semibold"}`}>{notification.title}</span>{!notification.read && <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Non lue" />}</span><span className="mt-0.5 block text-xs leading-relaxed text-faint">{notification.detail}</span><span className="mt-1 block text-[11px] text-faint">{timeAgo(notification.at)}</span></span></DropdownMenuItem>; })}</div> : <div className="px-5 py-9 text-center"><Bell className="mx-auto h-5 w-5 text-muted-foreground" /><p className="mt-2 text-sm text-foreground">Aucune notification</p><p className="mt-1 text-xs text-faint">Les alertes importantes apparaîtront ici.</p></div>}<DropdownMenuSeparator className="my-0 bg-muted" /><DropdownMenuItem onClick={onSettings} className="cursor-pointer justify-center gap-1.5 px-4 py-2.5 text-xs font-medium text-primary focus:bg-accent"><Settings2 className="h-3.5 w-3.5" />Réglages des notifications</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div>;
}

function ThemeHeaderToggle() {
  const { theme, toggleTheme } = useTheme();
  if (!toggleTheme) return null;
  const isDark = theme === "dark";
  return <Button type="button" size="icon" variant="outline" onClick={toggleTheme} className="h-9 w-9 border-border bg-card text-foreground hover:bg-accent " aria-label={isDark ? "Passer au thème clair" : "Passer au thème sombre"} title={isDark ? "Passer au thème clair" : "Passer au thème sombre"}>{isDark ? <Sun className="h-4 w-4 text-primary" /> : <Moon className="h-4 w-4 text-primary" />}</Button>;
}
