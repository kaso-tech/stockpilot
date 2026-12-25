import { useAuth } from "@/_core/hooks/useAuth";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { DeviceAlertsButton } from "@/components/DeviceAlertsButton";
import { deviceAlertsEnabled, deviceAlertsSupported } from "@/lib/notifySound";
import { trpc } from "@/lib/trpc";
import { useModuleStates, type ModuleId } from "@/hooks/useModuleStates";
import { NOTIFICATION_KINDS } from "@shared/notificationKinds";
import { ROLE_LABELS, type Role } from "@shared/permissions";
import { BellOff, ChevronLeft, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Link } from "wouter";

// Alertes propres à un module : cachées tant que le module n’est pas activé.
const KIND_MODULE: Partial<Record<string, ModuleId>> = { expiry: "lot", authorization: "regulated", orders: "orders", runs: "runs", reminders: "reminders", promotion: "promotions", portal: "portal" };

/** Paramètres › Notifications : ce que l’entreprise envoie (par type et par rôle) et ce que chacun choisit de recevoir. */
export default function SettingsNotifications() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const utils = trpc.useUtils();
  const { data } = trpc.notifications.preferences.useQuery(undefined, { enabled: Boolean(user) });
  const refresh = () => { void utils.notifications.preferences.invalidate(); void utils.notifications.list.invalidate(); };
  const saveCompany = trpc.notifications.saveCompanyPreferences.useMutation({ onSuccess: () => { refresh(); toast.success("Alertes de l’entreprise enregistrées."); }, onError: error => toast.error(error.message) });
  const saveMine = trpc.notifications.saveMyPreferences.useMutation({ onSuccess: () => { refresh(); toast.success("Vos préférences sont enregistrées."); }, onError: error => toast.error(error.message) });
  const role = (user?.role ?? "viewer") as Role;
  const modules = useModuleStates(Boolean(user));
  const kinds = NOTIFICATION_KINDS.filter(item => { const module = KIND_MODULE[item.kind]; return !module || modules.states[module]; });
  const company = data?.company ?? [];
  const mine = data?.mine ?? [];
  const pending = saveCompany.isPending || saveMine.isPending;
  // Types que ce compte peut recevoir et que l’entreprise n’a pas coupés pour lui.
  const personalKinds = kinds.filter(item => (item.roles as readonly string[]).includes(role) && !company.includes(item.kind) && !company.includes(`${item.kind}@${role}`));
  const setCompany = (next: string[]) => saveCompany.mutate({ disabled: next });
  const toggleRule = (rule: string, on: boolean) => setCompany(on ? company.filter(item => item !== rule) : [...company, rule]);

  return <div className="mx-auto max-w-4xl space-y-6">
    <Link href={isAdmin ? "/parametres" : "/"} className="inline-flex items-center gap-1 text-sm text-primary hover:underline"><ChevronLeft className="h-4 w-4" />{isAdmin ? "Retour aux paramètres" : "Retour"}</Link>
    <header><h1 className="text-[22px] font-bold tracking-tight text-foreground">Notifications</h1><p className="mt-1 text-sm text-muted-foreground">La cloche ne montre que ce qui concerne chaque rôle et les modules activés. Vous pouvez en plus couper un type d’alerte.</p></header>

    <section aria-labelledby="mine" className="space-y-2">
      <h2 id="mine" className="px-1 text-sm font-semibold text-muted-foreground">Mes notifications</h2>
      <Card className="gap-0 py-0"><CardContent className="divide-y divide-border p-0">
        {personalKinds.length ? personalKinds.map(item => { const id = `mine-${item.kind}`; return <div key={item.kind} className="flex items-start justify-between gap-4 px-4 py-3">
          <div className="min-w-0"><label htmlFor={id} className="text-sm font-semibold text-foreground">{item.label}</label><p className="mt-0.5 text-xs text-muted-foreground">{item.description}</p></div>
          <Switch id={id} checked={!mine.includes(item.kind)} disabled={!data || pending} onCheckedChange={on => saveMine.mutate({ muted: on ? mine.filter(kind => kind !== item.kind) : [...mine, item.kind] })} />
        </div>; }) : <p className="px-4 py-6 text-center text-sm text-muted-foreground">Aucune alerte ne concerne votre rôle pour le moment.</p>}
        {deviceAlertsSupported() && <div className="flex items-start gap-3 px-4 py-3"><Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><div className="min-w-0 text-sm"><p className="font-semibold text-foreground">Alertes de l’appareil</p><p className="mt-0.5 text-xs text-muted-foreground">{deviceAlertsEnabled() ? "Activées sur cet appareil : nouveaux tickets en caisse et tickets payés vous sont signalés même application réduite." : "Pour être prévenu des tickets en caisse même quand l’application est réduite."}</p><DeviceAlertsButton label="Activer sur cet appareil" /></div></div>}
      </CardContent></Card>
    </section>

    {isAdmin && <section aria-labelledby="company" className="space-y-2">
      <h2 id="company" className="px-1 text-sm font-semibold text-muted-foreground">Alertes envoyées par l’entreprise</h2>
      <p className="px-1 text-xs text-muted-foreground">Coupez un type pour tout le monde, ou retirez-le d’un rôle en touchant son nom. Les rôles listés sont ceux qui peuvent recevoir l’alerte. Les alertes des modules désactivés n’apparaissent pas.</p>
      <Card className="gap-0 py-0"><CardContent className="divide-y divide-border p-0">{kinds.map(item => {
        const on = !company.includes(item.kind);
        const id = `company-${item.kind}`;
        return <div key={item.kind} className="space-y-2 px-4 py-3">
          <div className="flex items-start justify-between gap-4"><div className="min-w-0"><label htmlFor={id} className="text-sm font-semibold text-foreground">{item.label}</label><p className="mt-0.5 text-xs text-muted-foreground">{item.description}</p></div><Switch id={id} checked={on} disabled={!data || pending} onCheckedChange={value => toggleRule(item.kind, value)} /></div>
          {on ? item.roles.length > 1 && <div className="flex flex-wrap gap-1.5">{item.roles.map(target => { const rule = `${item.kind}@${target}`; const active = !company.includes(rule); return <button key={target} type="button" disabled={pending} aria-pressed={active} onClick={() => toggleRule(rule, !active)} className={`rounded-full border px-2.5 py-0.5 text-xs transition ${active ? "border-primary/30 bg-primary/10 font-medium text-primary" : "border-border bg-muted text-muted-foreground line-through"}`}>{target === "custom" ? "Rôles personnalisés" : ROLE_LABELS[target]}</button>; })}</div>
            : <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><BellOff className="h-3.5 w-3.5" />Coupée pour tout le monde.</p>}
        </div>;
      })}</CardContent></Card>
    </section>}
  </div>;
}
