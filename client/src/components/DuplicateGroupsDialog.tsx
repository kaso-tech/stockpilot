import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import type { PartyKind } from "@shared/duplicates";
import { CopyCheck, GitMerge } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { legalTerms } from "@/lib/country";

type Group = { reasons: string[]; records: Array<{ id: number; name: string; phone: string | null; email: string | null; taxNumber: string | null; address: string | null; documents: number }> };

/** Bouton « Doublons possibles » (administrateur) : compte les groupes et ouvre la fusion. */
export function DuplicateGroupsButton({ kind }: { kind: PartyKind }) {
  const [open, setOpen] = useState(false);
  const { data: groups = [] } = trpc.duplicates.groups.useQuery({ kind });
  if (!groups.length) return null;
  return <>
    <Button type="button" variant="outline" onClick={() => setOpen(true)} className="border-warning/40 text-warning hover:bg-warning-soft hover:text-warning"><CopyCheck className="h-4 w-4" />Doublons possibles ({groups.length})</Button>
    <DuplicateGroupsDialog kind={kind} open={open} onOpenChange={setOpen} groups={groups} />
  </>;
}

function DuplicateGroupsDialog({ kind, open, onOpenChange, groups }: { kind: PartyKind; open: boolean; onOpenChange: (open: boolean) => void; groups: Group[] }) {
  const label = kind === "customer" ? "clients" : "fournisseurs";
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
    <DialogHeader><DialogTitle>Doublons possibles</DialogTitle><DialogDescription>{groups.length} groupe{groups.length > 1 ? "s" : ""} de {label} qui se ressemblent. Choisissez la fiche à garder : les documents des autres fiches y sont transférés, puis les doublons sont supprimés.</DialogDescription></DialogHeader>
    <div className="space-y-4">{groups.map(group => <GroupCard key={group.records.map(record => record.id).join("-")} kind={kind} group={group} />)}</div>
  </DialogContent></Dialog>;
}

function GroupCard({ kind, group }: { kind: PartyKind; group: Group }) {
  const utils = trpc.useUtils();
  const [keepId, setKeepId] = useState(group.records[0].id);
  const [selected, setSelected] = useState<number[]>(group.records.slice(1).map(record => record.id));
  const [confirming, setConfirming] = useState(false);
  const mergeIds = selected.filter(id => id !== keepId);
  const keep = group.records.find(record => record.id === keepId)!;
  const docsLabel = kind === "customer" ? "facture(s), devis et ticket(s)" : "bon(s) de commande et produit(s)";
  const merge = trpc.duplicates.merge.useMutation({
    onSuccess: async result => {
      await Promise.all([utils.duplicates.groups.invalidate(), kind === "customer" ? utils.commerce.customers.list.invalidate() : utils.suppliers.list.invalidate()]);
      toast.success(`${result.merged} fiche(s) fusionnée(s) dans « ${keep.name} ».`);
      setConfirming(false);
    },
    onError: error => toast.error(error.message),
  });
  const dismiss = trpc.duplicates.dismiss.useMutation({ onSuccess: async () => { await utils.duplicates.groups.invalidate(); toast.success("Groupe écarté : ces fiches ne seront plus proposées."); }, onError: error => toast.error(error.message) });
  const choose = (id: number) => { setKeepId(id); setSelected(group.records.filter(record => record.id !== id).map(record => record.id)); };
  return <section className="rounded-xl border border-border p-3">
    <p className="mb-2 text-xs font-semibold text-warning">{group.reasons.join(" · ") || "Fiches très proches"}</p>
    <ul className="space-y-2">{group.records.map(record => { const isKeep = record.id === keepId; return <li key={record.id} className={`flex items-start gap-3 rounded-lg border p-3 ${isKeep ? "border-primary bg-primary/[0.06]" : "border-border"}`}>
      <input type="radio" name={`keep-${group.records[0].id}`} checked={isKeep} onChange={() => choose(record.id)} aria-label={`Garder ${record.name}`} className="mt-1 h-4 w-4 accent-[var(--primary)]" />
      <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-foreground">{record.name}{isKeep && <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">Fiche gardée</span>}</p><p className="truncate text-xs text-muted-foreground">{[record.phone, record.email, record.taxNumber && `${legalTerms().taxIdLabel} ${record.taxNumber}`, record.address].filter(Boolean).join(" · ") || "Coordonnées à compléter"}</p><p className="text-[11px] text-faint">{record.documents} document{record.documents > 1 ? "s" : ""} rattaché{record.documents > 1 ? "s" : ""}</p></div>
      {!isKeep && <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"><Checkbox checked={selected.includes(record.id)} onCheckedChange={value => setSelected(current => value === true ? [...current, record.id] : current.filter(id => id !== record.id))} aria-label={`Fusionner ${record.name}`} />Fusionner</label>}
    </li>; })}</ul>
    <div className="mt-3 flex flex-wrap justify-end gap-2"><Button type="button" size="sm" variant="ghost" disabled={dismiss.isPending} onClick={() => dismiss.mutate({ kind, ids: group.records.map(record => record.id) })} className="text-muted-foreground">Ce ne sont pas des doublons</Button><Button type="button" size="sm" disabled={!mergeIds.length || merge.isPending} onClick={() => setConfirming(true)}><GitMerge className="h-4 w-4" />Fusionner {mergeIds.length ? `${mergeIds.length} fiche(s)` : ""}</Button></div>
    <AlertDialog open={confirming} onOpenChange={setConfirming}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Fusionner dans « {keep.name} » ?</AlertDialogTitle><AlertDialogDescription>Les {docsLabel} de {mergeIds.length} fiche(s) seront rattachés à « {keep.name} », ses champs vides seront complétés, puis les doublons seront supprimés. Cette action est tracée dans le journal et ne peut pas être annulée.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Annuler</AlertDialogCancel><AlertDialogAction disabled={merge.isPending} onClick={event => { event.preventDefault(); merge.mutate({ kind, keepId, mergeIds }); }}>{merge.isPending ? "Fusion…" : "Fusionner"}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </section>;
}
