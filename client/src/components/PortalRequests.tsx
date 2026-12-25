import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { formatCurrency } from "@/lib/format";
import { whatsappLink } from "@/lib/quoteShare";
import { trpc } from "@/lib/trpc";
import { plural } from "@shared/packaging";
import { formatQuantity } from "@shared/quantity";
import type { inferRouterOutputs } from "@trpc/server";
import { Check, Globe, MessageCircle, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import type { AppRouter } from "../../../server/routers";

type PortalRequest = inferRouterOutputs<AppRouter>["customerPortal"]["requests"][number];

/** Commandes › demandes envoyées par les clients depuis leur portail : à transformer en commande ou à refuser. */
export function PortalRequests() {
  const { data: requests = [] } = trpc.customerPortal.requests.useQuery(undefined, { refetchInterval: 60_000 });
  const [accepting, setAccepting] = useState<PortalRequest | null>(null);
  const [declining, setDeclining] = useState<PortalRequest | null>(null);
  if (!requests.length) return null;
  return <Card id="portail" className="gap-0 border-warning/40 bg-card py-0 shadow-none"><CardContent className="space-y-3 p-5">
    <div className="flex items-center gap-2"><Globe className="h-4 w-4 text-warning" /><h2 className="font-semibold text-foreground">Demandes en ligne</h2><Badge className="border-0 bg-warning-soft text-warning">{requests.length}</Badge></div>
    <p className="text-xs text-muted-foreground">Envoyées par les clients depuis leur portail. Acceptez pour créer la commande (les prix sont recalculés selon vos tarifs), ou refusez en indiquant pourquoi : le client verra la réponse sur son portail.</p>
    <div className="divide-y divide-border rounded-xl border border-border">{requests.map(request => <div key={request.id} className="space-y-2 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-medium text-foreground">{request.customerName}</p><p className="text-xs text-muted-foreground">Reçue le {new Date(request.createdAt).toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} · {request.items.length} article(s) · {formatCurrency(request.totalCents)} indicatif</p></div>
        <div className="flex flex-wrap gap-2">{request.customerPhone && <Button size="sm" variant="ghost" asChild><a href={whatsappLink(request.customerPhone, `Bonjour ${request.customerName}, nous avons bien reçu votre demande de commande.`)} target="_blank" rel="noreferrer" aria-label="Écrire au client sur WhatsApp"><MessageCircle className="h-4 w-4" /></a></Button>}<Button size="sm" variant="outline" onClick={() => setDeclining(request)}><X className="h-4 w-4" />Refuser</Button><Button size="sm" onClick={() => setAccepting(request)}><Check className="h-4 w-4" />Créer la commande</Button></div></div>
      <ul className="space-y-0.5 text-xs text-muted-foreground">{request.items.map(item => <li key={item.productId}>{formatQuantity(item.quantity)} {item.unit ? plural(item.unit, item.quantity) : ""} · {item.productName}</li>)}</ul>
      {request.note && <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-foreground">« {request.note} »</p>}
    </div>)}</div>
    {accepting && <AcceptDialog request={accepting} onClose={() => setAccepting(null)} />}
    {declining && <DeclineDialog request={declining} onClose={() => setDeclining(null)} />}
  </CardContent></Card>;
}

function AcceptDialog({ request, onClose }: { request: PortalRequest; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [, setLocation] = useLocation();
  const { warehouses, activeWarehouseId } = useActiveWarehouse();
  const [warehouseId, setWarehouseId] = useState<number | null>(activeWarehouseId ?? warehouses[0]?.id ?? null);
  const [expectedDate, setExpectedDate] = useState("");
  const accept = trpc.customerPortal.acceptRequest.useMutation({ onSuccess: result => { toast.success(`Commande ${result.orderNumber} créée.`); void utils.customerPortal.requests.invalidate(); void utils.customerOrders.invalidate(); void utils.notifications.list.invalidate(); onClose(); setLocation(`/commandes/${result.orderId}`); }, onError: error => toast.error(error.message) });
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>Créer la commande de {request.customerName}</DialogTitle><DialogDescription>Choisissez l’entrepôt qui livrera. Vous pourrez modifier la commande ensuite.</DialogDescription></DialogHeader>
      <div className="space-y-3">
        <div className="space-y-1.5"><Label htmlFor="portal-warehouse">Entrepôt</Label><select id="portal-warehouse" value={warehouseId ?? ""} onChange={event => setWarehouseId(Number(event.target.value) || null)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm">{warehouses.map(warehouse => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}</select></div>
        <div className="space-y-1.5"><Label htmlFor="portal-date">Livraison prévue (facultatif)</Label><Input id="portal-date" type="date" value={expectedDate} onChange={event => setExpectedDate(event.target.value)} /></div>
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button disabled={!warehouseId || accept.isPending} onClick={() => warehouseId && accept.mutate({ id: request.id, warehouseId, expectedDate: expectedDate || null })}>Créer la commande</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function DeclineDialog({ request, onClose }: { request: PortalRequest; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [reason, setReason] = useState("");
  const decline = trpc.customerPortal.declineRequest.useMutation({ onSuccess: () => { toast.success("Demande refusée."); void utils.customerPortal.requests.invalidate(); void utils.notifications.list.invalidate(); onClose(); }, onError: error => toast.error(error.message) });
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>Refuser la demande ?</DialogTitle><DialogDescription>Le motif s’affiche sur le portail de {request.customerName}.</DialogDescription></DialogHeader>
      <div className="space-y-1.5"><Label htmlFor="portal-reason">Motif</Label><Input id="portal-reason" value={reason} maxLength={300} placeholder="Ex. : produit en rupture, appelez-nous" onChange={event => setReason(event.target.value)} /></div>
      <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button variant="destructive" disabled={reason.trim().length < 2 || decline.isPending} onClick={() => decline.mutate({ id: request.id, reason: reason.trim() })}>Refuser</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
