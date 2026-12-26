import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { formatCurrency, currencyLabel } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { BookOpenCheck, ChevronLeft, RotateCcw, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Link } from "wouter";
import { Restricted } from "./AuditLog";

/** Finances avancées : circuit d’approbation des paiements et plan de comptes des exports (grandes entreprises). */
export default function SettingsFinance() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const utils = trpc.useUtils();
  const { data } = trpc.finance.settings.useQuery(undefined, { enabled: isAdmin });
  const [advanced, setAdvanced] = useState(false);
  const [approval, setApproval] = useState(false);
  const [threshold, setThreshold] = useState("");
  const [codes, setCodes] = useState<Record<string, string>>({});
  useEffect(() => { if (!data) return; setAdvanced(data.advancedMode); setApproval(data.approvalEnabled); setThreshold(data.approvalThresholdCents ? String(data.approvalThresholdCents / 100) : ""); setCodes(Object.fromEntries(Object.entries(data.accounts).map(([key, value]) => [key, value.number]))); }, [data]);
  const save = trpc.finance.saveSettings.useMutation({ onSuccess: () => { void utils.finance.invalidate(); toast.success("Réglages financiers enregistrés."); }, onError: error => toast.error(error.message) });
  if (!isAdmin) return <Restricted title="Finances avancées" description="Ces réglages sont réservés aux administrateurs." />;
  if (!data) return <div className="py-20 text-center text-sm text-faint">Chargement…</div>;
  const thresholdCents = Math.round(Number(threshold.replace(/\s/g, "").replace(",", ".") || 0) * 100);
  const submit = () => {
    if (advanced && approval && thresholdCents <= 0) return toast.error("Indiquez le montant à partir duquel un paiement doit être approuvé.");
    const invalid = Object.entries(codes).find(([, number]) => !/^\d{3,12}$/.test(number));
    if (invalid) return toast.error(`Compte « ${data.defaults[invalid[0] as keyof typeof data.defaults].label} » : 3 à 12 chiffres.`);
    save.mutate({ advancedMode: advanced, approvalEnabled: advanced && approval, approvalThresholdCents: Math.max(0, thresholdCents), accountCodes: codes });
  };
  return <div className="mx-auto max-w-4xl space-y-5">
    <Link href="/parametres" className="inline-flex items-center gap-1 text-sm text-primary hover:underline"><ChevronLeft className="h-4 w-4" />Retour aux paramètres</Link>
    <header><h1 className="text-[22px] font-bold tracking-tight text-foreground">Finances avancées</h1><p className="mt-1 text-sm text-muted-foreground">Pour les entreprises qui veulent contrôler les paiements et transmettre une comptabilité à leur expert-comptable.</p></header>
    <Card><CardContent className="flex items-start justify-between gap-4 p-5"><div className="flex gap-3"><SlidersHorizontal className="mt-0.5 h-5 w-5 shrink-0 text-primary" /><div><p className="font-semibold text-foreground">Mode avancé</p><p className="mt-1 text-sm text-muted-foreground">Active le circuit d’approbation des paiements et la personnalisation du plan de comptes. Les petites entreprises peuvent le laisser désactivé : rien ne change pour elles.</p></div></div><Switch aria-label="Mode avancé" checked={advanced} onCheckedChange={setAdvanced} /></CardContent></Card>
    <Card className={advanced ? "" : "opacity-60"}><CardContent className="space-y-4 p-5"><div className="flex items-start justify-between gap-4"><div className="flex gap-3"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" /><div><p className="font-semibold text-foreground">Approbation des paiements</p><p className="mt-1 text-sm text-muted-foreground">Au-dessus d’un montant, un gérant ou un comptable ne paie pas directement : il envoie une demande, et le paiement est enregistré dès qu’un administrateur l’approuve. Concerne les charges, les factures fournisseurs et la paie.</p></div></div><Switch aria-label="Approbation des paiements" disabled={!advanced} checked={advanced && approval} onCheckedChange={setApproval} /></div>
      {advanced && approval && <label className="grid max-w-xs gap-1.5 text-sm"><span className="font-medium">Approuver les paiements à partir de ({currencyLabel()})</span><Input inputMode="decimal" value={threshold} onChange={event => setThreshold(event.target.value)} placeholder="Ex. 100000" />{thresholdCents > 0 && <span className="text-xs text-muted-foreground">Paiements de {formatCurrency(thresholdCents)} ou plus : approbation requise (sauf pour les administrateurs).</span>}</label>}
    </CardContent></Card>
    <Card className={advanced ? "" : "opacity-60"}><CardContent className="space-y-4 p-5"><div className="flex items-start justify-between gap-3"><div className="flex gap-3"><BookOpenCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" /><div><p className="font-semibold text-foreground">Plan de comptes (SYSCOHADA)</p><p className="mt-1 text-sm text-muted-foreground">Comptes utilisés par l’export « Journal des décaissements et achats » (page Comptabilité). Adaptez-les au plan de votre comptable si besoin.</p></div></div><Button size="sm" variant="ghost" disabled={!advanced} onClick={() => setCodes(Object.fromEntries(Object.entries(data.defaults).map(([key, value]) => [key, value.number])))}><RotateCcw className="h-3.5 w-3.5" />Valeurs par défaut</Button></div>
      <div className="grid gap-5 sm:grid-cols-2">{data.groups.map(group => <div key={group.label} className="space-y-2"><p className="text-xs font-semibold uppercase tracking-wide text-faint">{group.label}</p>{group.keys.map(key => <label key={key} className="flex items-center justify-between gap-3 text-sm"><span className="text-muted-foreground">{data.defaults[key].label}</span><Input aria-label={`Compte ${data.defaults[key].label}`} disabled={!advanced} inputMode="numeric" value={codes[key] ?? ""} onChange={event => setCodes(current => ({ ...current, [key]: event.target.value.replace(/\D/g, "").slice(0, 12) }))} className="h-9 w-28 text-right font-mono" /></label>)}</div>)}</div>
    </CardContent></Card>
    <div className="flex justify-end"><Button disabled={save.isPending} onClick={submit} className="bg-primary text-primary-foreground hover:bg-primary/90">Enregistrer</Button></div>
  </div>;
}
