import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { trpc } from "@/lib/trpc";
import { OPTIONAL_PRODUCT_TYPES, PRODUCT_TYPE_LABELS, type OptionalProductType } from "@shared/productTypes";
import { Boxes, CalendarClock, ChevronLeft, ChevronRight, ShieldCheck, Layers, Package, Save, ScanBarcode, Tags, Wrench, Factory, HandCoins, ClipboardList, Truck, BellRing, Gift } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Link } from "wouter";
import { Restricted } from "./AuditLog";

const ICONS = { standard: Package, lot: CalendarClock, serial: ScanBarcode, service: Wrench } as const;

/** Paramètres › Types de produits : seuls les profils activés sont proposés dans la fiche produit. */
export default function SettingsProductTypes() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const utils = trpc.useUtils();
  const { data } = trpc.productTypes.get.useQuery(undefined, { enabled: isAdmin });
  const [enabled, setEnabled] = useState<OptionalProductType[]>([]);
  const [alertDays, setAlertDays] = useState("30");
  const [variants, setVariants] = useState(false);
  useEffect(() => { if (data) { setEnabled(data.enabled); setAlertDays(String(data.expiryAlertDays)); setVariants(data.variantsEnabled); } }, [data]);
  const alertValue = Number(alertDays);
  const alertInvalid = !Number.isInteger(alertValue) || alertValue < 0 || alertValue > 365;
  const save = trpc.productTypes.save.useMutation({ onSuccess: async () => { await utils.productTypes.get.invalidate(); toast.success("Types de produits enregistrés."); void utils.expiry.invalidate(); }, onError: error => toast.error(error.message) });
  const dirty = Boolean(data) && ([...enabled].sort().join(",") !== [...(data?.enabled ?? [])].sort().join(",") || alertValue !== data?.expiryAlertDays || variants !== data?.variantsEnabled);
  if (!isAdmin) return <Restricted title="Types de produits" description="Ce réglage est réservé aux administrateurs." />;
  const toggle = (type: OptionalProductType, on: boolean) => setEnabled(current => on ? Array.from(new Set([...current, type])) : current.filter(item => item !== type));
  return <div className="mx-auto max-w-4xl space-y-6">
    <Link href="/parametres" className="inline-flex items-center gap-1 text-sm text-primary hover:underline"><ChevronLeft className="h-4 w-4" />Retour aux paramètres</Link>
    <header><h1 className="text-[22px] font-bold tracking-tight text-foreground">Types de produits</h1><p className="mt-1 text-sm text-muted-foreground">Activez seulement ce dont votre activité a besoin : les autres types restent cachés dans la fiche produit.</p></header>
    <Card><CardContent className="space-y-3 p-6">
      <div className="flex items-start gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Boxes className="h-5 w-5" /></span><div><h2 className="font-semibold text-card-foreground">Profils disponibles</h2><p className="mt-1 text-xs text-muted-foreground">Le type « Simple » est toujours disponible. Désactiver un type ne modifie pas les produits qui l’utilisent déjà.</p></div></div>
      <TypeRow type="standard" checked disabled count={data?.usage.standard} />
      {OPTIONAL_PRODUCT_TYPES.map(type => <TypeRow key={type} type={type} checked={enabled.includes(type)} count={data?.usage[type]} onChange={value => toggle(type, value)} />)}
      <div className="flex items-start justify-between gap-4 rounded-xl border border-border bg-muted/20 p-4">
        <div className="flex min-w-0 gap-3"><Layers className="mt-0.5 h-5 w-5 shrink-0 text-primary" /><div className="min-w-0"><label htmlFor="variants-enabled" className="text-sm font-semibold text-foreground">Produits à variantes</label><p className="mt-1 text-xs text-muted-foreground">Un modèle décliné en tailles, couleurs, pointures, contenances… Chaque variante a sa référence, son prix et son stock ; en caisse, une grille permet de choisir la taille et la couleur.</p><p className="mt-1 text-xs text-faint">Ex. : vêtements, chaussures, téléphones (mémoire), peinture (contenance){data?.modelCount ? ` · ${data.modelCount} modèle(s)` : ""}</p></div></div>
        <Switch id="variants-enabled" checked={variants} onCheckedChange={setVariants} />
      </div>
      {enabled.includes("lot") && <div className="flex flex-col gap-3 rounded-xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0"><label htmlFor="expiry-alert-days" className="text-sm font-semibold text-foreground">Alerte avant péremption</label><p className="mt-1 text-xs text-muted-foreground">Un lot passe « à écouler » ce nombre de jours avant sa date. Une catégorie peut avoir son propre délai (page Catégories).</p></div>
        <div className="flex items-center gap-2"><Input id="expiry-alert-days" type="number" inputMode="numeric" min={0} max={365} value={alertDays} onChange={event => setAlertDays(event.target.value)} className="w-24" aria-invalid={alertInvalid} /><span className="text-sm text-muted-foreground">jours</span></div>
      </div>}
      <div className="flex justify-end pt-2"><Button onClick={() => save.mutate({ enabled, variantsEnabled: variants, ...(alertInvalid ? {} : { expiryAlertDays: alertValue }) })} disabled={!dirty || alertInvalid || save.isPending}><Save className="h-4 w-4" />{save.isPending ? "Enregistrement…" : "Enregistrer"}</Button></div>
    </CardContent></Card>
    <RegulatedProductsCard />
    <ReturnableContainersCard />
    <ProductionCard />
    <CustomerCreditCard />
    <CustomerRemindersCard />
    <CustomerOrdersCard />
    <DeliveryRunsCard />
    <PromotionsLoyaltyCard />
    <Card><CardContent className="flex gap-3 p-5 text-sm text-muted-foreground"><Tags className="mt-0.5 h-5 w-5 shrink-0 text-primary" /><p>Pour demander des informations propres à un métier (marque, dosage, garantie, matière…), ajoutez des <strong className="text-foreground">caractéristiques</strong> à vos catégories dans <Link href="/categories" className="font-medium text-primary hover:underline">Catégories</Link>.</p></CardContent></Card>
  </div>;
}

function TypeRow({ type, checked, disabled = false, count, onChange }: { type: keyof typeof ICONS; checked: boolean; disabled?: boolean; count?: number; onChange?: (value: boolean) => void }) {
  const Icon = ICONS[type];
  const info = PRODUCT_TYPE_LABELS[type];
  const id = `product-type-${type}`;
  return <div className="flex items-start justify-between gap-4 rounded-xl border border-border bg-muted/20 p-4">
    <div className="flex min-w-0 gap-3"><Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" /><div className="min-w-0"><label htmlFor={id} className="text-sm font-semibold text-foreground">{info.label}</label><p className="mt-1 text-xs text-muted-foreground">{info.description}</p><p className="mt-1 text-xs text-faint">{info.examples}{count ? ` · ${count} produit${count > 1 ? "s" : ""}` : ""}</p></div></div>
    <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
  </div>;
}

/** Produits réglementés (matériel militaire, médicaments sur ordonnance…) : enregistré immédiatement, masqué par défaut. */
function RegulatedProductsCard() {
  const utils = trpc.useUtils();
  const { data } = trpc.authorizations.settings.useQuery();
  const save = trpc.authorizations.saveSettings.useMutation({ onSuccess: async result => { await Promise.all([utils.authorizations.settings.invalidate(), utils.authorizations.summary.invalidate()]); toast.success(result.enabled ? "Produits réglementés activés." : "Produits réglementés désactivés."); }, onError: error => toast.error(error.message) });
  return <Card><CardContent className="space-y-3 p-6">
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><ShieldCheck className="h-5 w-5" /></span><div className="min-w-0"><label htmlFor="regulated-enabled" className="font-semibold text-card-foreground">Produits réglementés</label><p className="mt-1 text-sm text-muted-foreground">Pour les produits soumis à autorisation : matériel militaire et de sécurité, médicaments sur ordonnance, boissons alcoolisées, produits phytosanitaires… Vente réservée aux acheteurs qui présentent un document valable, autorisation de l’entreprise suivie et registre des opérations.</p></div></div>
      <Switch id="regulated-enabled" checked={Boolean(data?.enabled)} disabled={!data || save.isPending} onCheckedChange={enabled => save.mutate({ enabled })} />
    </div>
    {data?.enabled && <Link href="/reglementations" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">Configurer les profils et autorisations<ChevronRight className="h-4 w-4" /></Link>}
  </CardContent></Card>;
}

/** Emballages consignés (casiers, bouteilles, gaz) : masqués par défaut. */
function ReturnableContainersCard() {
  const utils = trpc.useUtils();
  const { data } = trpc.containers.settings.useQuery();
  const save = trpc.containers.saveSettings.useMutation({ onSuccess: async result => { await utils.containers.invalidate(); toast.success(result.enabled ? "Emballages consignés activés." : "Emballages consignés désactivés."); }, onError: error => toast.error(error.message) });
  return <Card><CardContent className="space-y-3 p-6">
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Package className="h-5 w-5" /></span><div className="min-w-0"><label htmlFor="containers-enabled" className="font-semibold text-card-foreground">Emballages consignés</label><p className="mt-1 text-sm text-muted-foreground">Dépôts de boissons, de gaz ou d’eau : casiers, bouteilles et bonbonnes remis avec la marchandise. Suivi des emballages chez chaque client, de la consigne encaissée et remboursée, des vides en stock et des emballages dus aux fournisseurs.</p></div></div>
      <Switch id="containers-enabled" checked={Boolean(data?.enabled)} disabled={!data || save.isPending} onCheckedChange={enabled => save.mutate({ enabled })} />
    </div>
    {data?.enabled && <Link href="/consignes" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">Créer les emballages et suivre les consignes<ChevronRight className="h-4 w-4" /></Link>}
  </CardContent></Card>;
}

function ProductionCard() {
  const utils = trpc.useUtils();
  const { data } = trpc.production.settings.useQuery();
  const save = trpc.production.saveSettings.useMutation({ onSuccess: async result => { await utils.production.invalidate(); toast.success(result.enabled ? "Recettes et production activées." : "Recettes et production désactivées."); }, onError: error => toast.error(error.message) });
  return <Card><CardContent className="space-y-3 p-6">
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Factory className="h-5 w-5" /></span><div className="min-w-0"><label htmlFor="production-enabled" className="font-semibold text-card-foreground">Recettes et production</label><p className="mt-1 text-sm text-muted-foreground">Boulangeries, pâtisseries, savonneries, jus et yaourts, petits fabricants : la recette de chaque produit fabriqué, la production qui sort les ingrédients du stock et entre le produit fini, et son coût de revient réel. Restaurants et snacks : les ingrédients d’un plat ou d’un menu sortent du stock à chaque vente.</p></div></div>
      <Switch id="production-enabled" checked={Boolean(data?.enabled)} disabled={!data || save.isPending} onCheckedChange={enabled => save.mutate({ enabled })} />
    </div>
    {data?.enabled && <Link href="/production" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">Créer les recettes et produire<ChevronRight className="h-4 w-4" /></Link>}
  </CardContent></Card>;
}

function CustomerCreditCard() {
  const utils = trpc.useUtils();
  const { data } = trpc.customerCredit.settings.useQuery();
  const [term, setTerm] = useState<string | null>(null);
  const save = trpc.customerCredit.saveSettings.useMutation({ onSuccess: async result => { await utils.customerCredit.invalidate(); setTerm(null); toast.success(result.enabled ? "Comptes clients enregistrés." : "Comptes clients désactivés."); }, onError: error => toast.error(error.message) });
  const current = { enabled: Boolean(data?.enabled), defaultPaymentTermDays: data?.defaultPaymentTermDays ?? 30, blockCreditWhenOverdue: Boolean(data?.blockCreditWhenOverdue) };
  return <Card><CardContent className="space-y-3 p-6">
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><HandCoins className="h-5 w-5" /></span><div className="min-w-0"><label htmlFor="credit-enabled" className="font-semibold text-card-foreground">Comptes clients et crédit</label><p className="mt-1 text-sm text-muted-foreground">Grossistes et revendeurs : plafond de crédit et délai de paiement par client, échéances des factures, créances et relances, règlements répartis sur les factures, tarifs négociés par client.</p></div></div>
      <Switch id="credit-enabled" checked={current.enabled} disabled={!data || save.isPending} onCheckedChange={enabled => save.mutate({ ...current, enabled })} />
    </div>
    {current.enabled && <div className="space-y-3 border-t border-border pt-3">
      <div className="flex flex-wrap items-end gap-2"><div><Label htmlFor="credit-term" className="text-xs text-muted-foreground">Délai de paiement par défaut (jours)</Label><Input id="credit-term" inputMode="numeric" className="w-32" value={term ?? String(current.defaultPaymentTermDays)} onChange={event => setTerm(event.target.value.replace(/\D/g, ""))} /></div>{term !== null && term !== String(current.defaultPaymentTermDays) && <Button size="sm" disabled={!term || save.isPending} onClick={() => save.mutate({ ...current, defaultPaymentTermDays: Math.min(365, Number(term)) })}>Enregistrer</Button>}</div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={current.blockCreditWhenOverdue} disabled={save.isPending} onChange={event => save.mutate({ ...current, blockCreditWhenOverdue: event.target.checked })} /><span>Refuser un nouveau crédit au client qui a une facture échue impayée</span></label>
      <Link href="/creances" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">Voir les créances<ChevronRight className="h-4 w-4" /></Link>
    </div>}
  </CardContent></Card>;
}

function CustomerOrdersCard() {
  const utils = trpc.useUtils();
  const { data } = trpc.customerOrders.settings.useQuery();
  const save = trpc.customerOrders.saveSettings.useMutation({ onSuccess: async result => { await utils.customerOrders.invalidate(); toast.success(result.enabled ? "Commandes clients activées." : "Commandes clients désactivées."); }, onError: error => toast.error(error.message) });
  return <Card><CardContent className="space-y-3 p-6">
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><ClipboardList className="h-5 w-5" /></span><div className="min-w-0"><label htmlFor="orders-enabled" className="font-semibold text-card-foreground">Commandes clients et bons de livraison</label><p className="mt-1 text-sm text-muted-foreground">Enregistrez ce que le client commande (au prix convenu), livrez en une ou plusieurs fois : chaque livraison crée sa facture et son bon de livraison à faire signer. Les agents commerciaux peuvent prendre des commandes.</p></div></div>
      <Switch id="orders-enabled" checked={Boolean(data?.enabled)} disabled={!data || save.isPending} onCheckedChange={enabled => save.mutate({ enabled })} />
    </div>
    {data?.enabled && <Link href="/commandes" className="inline-flex items-center gap-1 border-t border-border pt-3 text-sm font-medium text-primary hover:underline">Voir les commandes<ChevronRight className="h-4 w-4" /></Link>}
  </CardContent></Card>;
}

function DeliveryRunsCard() {
  const utils = trpc.useUtils();
  const { data } = trpc.deliveryRuns.settings.useQuery();
  const save = trpc.deliveryRuns.saveSettings.useMutation({ onSuccess: async result => { await utils.deliveryRuns.invalidate(); toast.success(result.enabled ? "Tournées de livraison activées." : "Tournées de livraison désactivées."); }, onError: error => toast.error(error.message) });
  return <Card><CardContent className="space-y-3 p-6">
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Truck className="h-5 w-5" /></span><div className="min-w-0"><label htmlFor="runs-enabled" className="font-semibold text-card-foreground">Tournées de livraison</label><p className="mt-1 text-sm text-muted-foreground">Regroupez les factures à livrer par livreur et véhicule, imprimez la feuille de route et le chargement. Le livreur encaisse chez le client depuis son téléphone et note chaque arrêt ; au retour, les espèces sont rapprochées.</p></div></div>
      <Switch id="runs-enabled" checked={Boolean(data?.enabled)} disabled={!data || save.isPending} onCheckedChange={enabled => save.mutate({ enabled })} />
    </div>
    {data?.enabled && <Link href="/tournees" className="inline-flex items-center gap-1 border-t border-border pt-3 text-sm font-medium text-primary hover:underline">Voir les tournées<ChevronRight className="h-4 w-4" /></Link>}
  </CardContent></Card>;
}

function CustomerRemindersCard() {
  const utils = trpc.useUtils();
  const { data } = trpc.customerReminders.settings.useQuery();
  const save = trpc.customerReminders.saveSettings.useMutation({ onSuccess: async result => { await utils.customerReminders.invalidate(); if (result.scheduleError) toast.warning(result.scheduleError); else toast.success("Réglage enregistré."); }, onError: error => toast.error(error.message) });
  return <Card><CardContent className="space-y-3 p-6">
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><BellRing className="h-5 w-5" /></span><div className="min-w-0"><label htmlFor="reminders-enabled" className="font-semibold text-card-foreground">Relances de paiement</label><p className="mt-1 text-sm text-muted-foreground">Chaque jour, la liste des clients à relancer (avant l’échéance, le jour même, puis en retard) avec le message prêt pour WhatsApp, SMS ou e-mail. Promesses de paiement, pauses et e-mails envoyés automatiquement.</p></div></div>
      <Switch id="reminders-enabled" checked={Boolean(data?.enabled)} disabled={!data || save.isPending} onCheckedChange={enabled => save.mutate({ enabled })} />
    </div>
    {data?.enabled && <Link href="/relances" className="inline-flex items-center gap-1 border-t border-border pt-3 text-sm font-medium text-primary hover:underline">Relances du jour et réglages<ChevronRight className="h-4 w-4" /></Link>}
  </CardContent></Card>;
}

function PromotionsLoyaltyCard() {
  const utils = trpc.useUtils();
  const { data } = trpc.promotions.settings.useQuery();
  const [earn, setEarn] = useState("");
  const [value, setValue] = useState("");
  const [min, setMin] = useState("");
  useEffect(() => { if (data) { setEarn(String(data.loyalty.earnPerCents / 100)); setValue(String(data.loyalty.pointValueCents / 100)); setMin(String(data.loyalty.minRedeemPoints)); } }, [data]);
  const save = trpc.promotions.saveSettings.useMutation({ onSuccess: async () => { await utils.promotions.invalidate(); toast.success("Réglage enregistré."); }, onError: error => toast.error(error.message) });
  if (!data) return null;
  const rules = { earnPerCents: Math.round(Number(earn) * 100), pointValueCents: Math.round(Number(value) * 100), minRedeemPoints: Math.round(Number(min)) };
  const rulesValid = rules.earnPerCents >= 100 && rules.pointValueCents >= 1 && Number.isInteger(rules.minRedeemPoints) && rules.minRedeemPoints >= 0;
  const current = { promotionsEnabled: data.promotionsEnabled, loyaltyEnabled: data.loyalty.enabled, earnPerCents: data.loyalty.earnPerCents, pointValueCents: data.loyalty.pointValueCents, minRedeemPoints: data.loyalty.minRedeemPoints };
  const dirty = rulesValid && (rules.earnPerCents !== current.earnPerCents || rules.pointValueCents !== current.pointValueCents || rules.minRedeemPoints !== current.minRedeemPoints);
  const rate = rulesValid ? (rules.pointValueCents / rules.earnPerCents) * 100 : 0;
  return <Card><CardContent className="space-y-3 p-6">
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Tags className="h-5 w-5" /></span><div className="min-w-0"><label htmlFor="promotions-enabled" className="font-semibold text-card-foreground">Promotions</label><p className="mt-1 text-sm text-muted-foreground">Remises datées appliquées d’office en caisse et sur les factures : pourcentage, montant par unité ou « 10 achetés + 1 offert », par produit ou par catégorie.</p></div></div>
      <Switch id="promotions-enabled" checked={data.promotionsEnabled} disabled={save.isPending} onCheckedChange={enabled => save.mutate({ ...current, promotionsEnabled: enabled })} />
    </div>
    {data.promotionsEnabled && <Link href="/promotions" className="inline-flex items-center gap-1 border-t border-border pt-3 text-sm font-medium text-primary hover:underline">Gérer les promotions<ChevronRight className="h-4 w-4" /></Link>}
    <div className="flex items-start justify-between gap-4 border-t border-border pt-4">
      <div className="flex min-w-0 gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Gift className="h-5 w-5" /></span><div className="min-w-0"><label htmlFor="loyalty-enabled" className="font-semibold text-card-foreground">Fidélité</label><p className="mt-1 text-sm text-muted-foreground">Les clients enregistrés gagnent des points quand leurs ventes sont payées, et les utilisent en remise sur une facture.</p></div></div>
      <Switch id="loyalty-enabled" checked={data.loyalty.enabled} disabled={save.isPending} onCheckedChange={enabled => save.mutate({ ...current, loyaltyEnabled: enabled })} />
    </div>
    {data.loyalty.enabled && <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5"><Label htmlFor="loyalty-earn">1 point tous les (FCFA)</Label><Input id="loyalty-earn" type="number" min={1} inputMode="numeric" value={earn} onChange={event => setEarn(event.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="loyalty-value">Valeur d’un point (FCFA)</Label><Input id="loyalty-value" type="number" min={0.01} step="any" inputMode="decimal" value={value} onChange={event => setValue(event.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="loyalty-min">Utilisables dès (points)</Label><Input id="loyalty-min" type="number" min={0} inputMode="numeric" value={min} onChange={event => setMin(event.target.value)} /></div>
      </div>
      {rulesValid && <p className="text-xs text-muted-foreground">Le client récupère {rate.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} % de ce qu’il paie. Exemple : 100 000 F payés = {Math.floor(10_000_000 / rules.earnPerCents)} points = {(Math.floor(10_000_000 / rules.earnPerCents) * rules.pointValueCents / 100).toLocaleString("fr-FR")} F de remise.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2"><Link href="/fidelite" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">Clients fidèles<ChevronRight className="h-4 w-4" /></Link><Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate({ ...current, ...rules })}><Save className="h-4 w-4" />Enregistrer</Button></div>
    </div>}
  </CardContent></Card>;
}
