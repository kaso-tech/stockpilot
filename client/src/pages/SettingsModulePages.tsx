import { useAuth } from "@/_core/hooks/useAuth";
import { CustomerCreditCard, CustomerOrdersCard, DeliveryRunsCard, ProductionCard, PromotionsLoyaltyCard, RegulatedProductsCard, ReturnableContainersCard } from "@/components/settings/ModuleCards";
import { SettingsPageHeader } from "@/components/settings/SettingsPageHeader";
import type { ReactNode } from "react";
import { Link } from "wouter";
import { Restricted } from "./AuditLog";

function DomainPage({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== "admin") return <Restricted title={title} description="Ce réglage est réservé aux administrateurs." />;
  return <div className="mx-auto max-w-4xl space-y-6">
    <SettingsPageHeader title={title} description={description} />
    {children}
    <p className="text-xs text-muted-foreground">Tous les modules s’activent aussi depuis <Link href="/parametres/modules" className="font-medium text-primary hover:underline">Paramètres › Modules</Link>.</p>
  </div>;
}

/** Paramètres › Catalogue et stock : produits réglementés, emballages consignés, recettes et production. */
export function SettingsCatalogModules() {
  return <DomainPage title="Produits réglementés, consignes et production" description="Les modules qui changent la façon de gérer le catalogue et le stock."><RegulatedProductsCard /><ReturnableContainersCard /><ProductionCard /></DomainPage>;
}
/** Paramètres › Vente et caisse : commandes clients et tournées. */
export function SettingsDeliveries() {
  return <DomainPage title="Commandes et tournées de livraison" description="Prise de commande, bons de livraison et tournées des livreurs. La mise en page des bons se règle dans Impression."><CustomerOrdersCard /><DeliveryRunsCard /></DomainPage>;
}
/** Paramètres › Clients et recouvrement : crédit clients. */
export function SettingsCredit() {
  return <DomainPage title="Crédit clients" description="Délai de paiement par défaut et règle de blocage. Le plafond et le délai propres à un client se règlent dans sa fiche."><CustomerCreditCard /></DomainPage>;
}
/** Paramètres › Promotions et fidélité. */
export function SettingsLoyalty() {
  return <DomainPage title="Promotions et fidélité" description="Activation des promotions et barème des points. Les promotions elles-mêmes se créent dans le menu Ventes › Promotions."><PromotionsLoyaltyCard /></DomainPage>;
}
