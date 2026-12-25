import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/_core/hooks/useAuth";
import { whatsappLink } from "@/lib/quoteShare";
import { trpc } from "@/lib/trpc";
import { can } from "@shared/permissions";
import { Copy, Globe, Link2Off, MessageCircle, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

const dateLabel = (value: Date | string | null) => value ? new Date(value).toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric" }) : "—";

/** Fiche client : lien personnel du portail (créer, envoyer par WhatsApp, désactiver). Caché si le module est désactivé. */
export function CustomerPortalCard({ customerId, customerName, phone }: { customerId: number; customerName: string; phone: string | null }) {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const { data } = trpc.customerPortal.link.useQuery({ customerId }, { retry: false });
  const [created, setCreated] = useState<{ url: string } | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const canManage = can(user?.role, "customers.manage", user?.permissions);
  const create = trpc.customerPortal.createLink.useMutation({ onSuccess: result => { setCreated({ url: `${window.location.origin}${result.path}` }); void utils.customerPortal.link.invalidate({ customerId }); }, onError: error => toast.error(error.message) });
  const revoke = trpc.customerPortal.revokeLink.useMutation({ onSuccess: () => { setConfirmRevoke(false); toast.success("Lien désactivé : il ne fonctionne plus."); void utils.customerPortal.link.invalidate({ customerId }); }, onError: error => toast.error(error.message) });
  if (!data?.enabled) return null;
  const link = data.link;
  const message = (url: string) => `Bonjour ${customerName},\nRetrouvez vos factures, votre solde et passez vos commandes à tout moment sur votre espace client :\n${url}\nCe lien vous est personnel, ne le partagez pas.`;
  const copy = async (url: string) => { try { await navigator.clipboard.writeText(url); toast.success("Lien copié."); } catch { toast.error("Copie impossible : sélectionnez le lien et copiez-le."); } };

  return <Card className="gap-0 border-border bg-card py-0 shadow-none"><CardContent className="space-y-3 p-5 sm:p-6">
    <div className="flex items-start gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Globe className="h-5 w-5" /></span><div className="min-w-0"><h2 className="font-semibold text-card-foreground">Portail client</h2><p className="mt-0.5 text-sm text-muted-foreground">{link ? `Lien actif depuis le ${dateLabel(link.createdAt)} · ${link.viewCount ? `consulté ${link.viewCount} fois, la dernière le ${dateLabel(link.lastSeenAt)}` : "pas encore consulté"}.` : "Un lien personnel pour que le client consulte ses factures, son solde et ses points, et passe commande."}</p></div></div>
    {canManage && <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={create.isPending} onClick={() => create.mutate({ customerId })}>{link ? <RefreshCw className="h-4 w-4" /> : <Globe className="h-4 w-4" />}{link ? "Nouveau lien" : "Créer le lien"}</Button>
      {link && <Button size="sm" variant="outline" onClick={() => setConfirmRevoke(true)}><Link2Off className="h-4 w-4" />Désactiver</Button>}
    </div>}
    {link && canManage && <p className="text-xs text-muted-foreground">Par sécurité, le lien n’est affiché qu’à sa création. Pour le renvoyer, créez un nouveau lien : l’ancien cesse de fonctionner.</p>}

    <Dialog open={Boolean(created)} onOpenChange={open => { if (!open) setCreated(null); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Lien du portail de {customerName}</DialogTitle><DialogDescription>Envoyez-le maintenant : il ne sera plus affiché ensuite. Toute personne qui a ce lien voit le compte du client.</DialogDescription></DialogHeader>
        {created && <div className="space-y-3">
          <Input readOnly value={created.url} onFocus={event => event.currentTarget.select()} aria-label="Lien du portail" />
          <div className="flex flex-wrap gap-2">
            <Button asChild><a href={whatsappLink(phone, message(created.url))} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4" />Envoyer par WhatsApp</a></Button>
            <Button variant="outline" onClick={() => void copy(created.url)}><Copy className="h-4 w-4" />Copier</Button>
          </div>
        </div>}
        <DialogFooter><Button variant="ghost" onClick={() => setCreated(null)}>Fermer</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={confirmRevoke} onOpenChange={setConfirmRevoke}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Désactiver le lien ?</DialogTitle><DialogDescription>Le client ne pourra plus ouvrir son portail avec ce lien. Vous pourrez en créer un nouveau à tout moment.</DialogDescription></DialogHeader>
        <DialogFooter><Button variant="outline" onClick={() => setConfirmRevoke(false)}>Annuler</Button><Button variant="destructive" disabled={revoke.isPending} onClick={() => revoke.mutate({ customerId })}>Désactiver</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </CardContent></Card>;
}
