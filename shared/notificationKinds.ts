import type { Role } from "./permissions";

/** Types de notifications de la cloche, et rôles qui peuvent les recevoir (selon leurs droits et leurs pages). */
export const NOTIFICATION_KINDS = [
  { kind: "stock", label: "Ruptures et seuils de stock", description: "Produit sous son seuil d’alerte, puis seuil rétabli.", roles: ["admin", "manager", "seller", "storekeeper", "purchaser", "custom"] },
  { kind: "expiry", label: "Lots périmés et à écouler", description: "Lots périmés bloqués à la vente, lots proches de leur date.", roles: ["admin", "manager", "seller", "accountant", "viewer", "storekeeper", "purchaser", "custom"] },
  { kind: "authorization", label: "Autorisations réglementaires", description: "Autorisation de l’entreprise manquante, expirée ou à renouveler.", roles: ["admin", "manager", "purchaser", "custom"] },
  { kind: "orders", label: "Commandes clients à livrer", description: "Commandes prévues aujourd’hui ou en retard.", roles: ["admin", "manager", "seller", "custom"] },
  { kind: "portal", label: "Demandes du portail client", description: "Commande envoyée par un client depuis son lien personnel.", roles: ["admin", "manager", "seller", "custom"] },
  { kind: "runs", label: "Tournées de livraison", description: "Tournée à faire pour le livreur, tournée non clôturée pour les responsables.", roles: ["admin", "manager", "seller", "cashier", "custom"] },
  { kind: "reminders", label: "Relances et promesses de paiement", description: "Clients à relancer aujourd’hui, promesses non tenues.", roles: ["admin", "manager", "seller", "custom"] },
  { kind: "attendance", label: "Pointage des agents", description: "Agent attendu qui n’a pas pointé son arrivée ; récapitulatif de présence du soir ; rappel à l’agent qui pointe lui-même.", roles: ["admin", "manager", "seller", "cashier", "accountant", "storekeeper", "purchaser", "agent", "custom"] },
  { kind: "contracts", label: "Contrats de l’équipe", description: "Contrat qui se termine bientôt ou arrivé à son terme, fin de période d’essai, départ à enregistrer.", roles: ["admin", "manager", "accountant", "custom"] },
  { kind: "installments", label: "Paiements en plusieurs fois", description: "Échéances de clients à encaisser aujourd’hui ou en retard.", roles: ["admin", "manager", "seller", "cashier", "accountant", "custom"] },
  { kind: "promotion", label: "Promotions qui se terminent", description: "Promotion qui s’arrête dans les 3 jours.", roles: ["admin", "manager", "custom"] },
  { kind: "due", label: "Échéances à payer", description: "Loyer, factures fournisseurs et autres paiements à venir ou en retard.", roles: ["admin", "manager", "accountant", "custom"] },
  { kind: "budget", label: "Budgets des dépenses", description: "Seuil d’alerte atteint ou budget dépassé.", roles: ["admin", "manager", "accountant", "custom"] },
  { kind: "payroll", label: "Paie à régler", description: "Montant restant à payer à l’équipe pour le mois.", roles: ["admin", "manager", "accountant", "custom"] },
  { kind: "backup", label: "Sauvegardes", description: "Échec de la dernière sauvegarde.", roles: ["admin"] },
] as const satisfies ReadonlyArray<{ kind: string; label: string; description: string; roles: readonly Role[] }>;

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]["kind"];
export const NOTIFICATION_KIND_IDS = NOTIFICATION_KINDS.map(item => item.kind) as NotificationKind[];

/** Réglage de l’entreprise : « kind » coupe le type pour tous, « kind@role » le coupe pour un rôle. */
export function isValidCompanyRule(rule: string) {
  const [kind, role, extra] = rule.split("@");
  const info = NOTIFICATION_KINDS.find(item => item.kind === kind);
  return Boolean(info) && extra === undefined && (role === undefined || (info!.roles as readonly string[]).includes(role));
}

export function rolesForKind(kind: string): readonly Role[] {
  return NOTIFICATION_KINDS.find(item => item.kind === kind)?.roles ?? [];
}

/** Une notification est montrée si l’entreprise ne l’a pas coupée (pour tous ou pour ce rôle) et si l’utilisateur ne l’a pas masquée. */
export function notificationAllowed(kind: string, role: string, companyDisabled: readonly string[], userMuted: readonly string[]) {
  return !companyDisabled.includes(kind) && !companyDisabled.includes(`${kind}@${role}`) && !userMuted.includes(kind);
}
