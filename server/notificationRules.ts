/** Notification de la cloche, calculée par le serveur pour un utilisateur. */
export type AppNotification = {
  /** Identifiant stable : il change quand la situation change (nouvel échec, nouveau mois…), pour que la notification redevienne non lue. */
  key: string;
  kind: "stock" | "due" | "backup" | "payroll" | "budget" | "expiry" | "authorization" | "reminders" | "orders" | "runs" | "promotion" | "portal" | "attendance" | "installments" | "contracts";
  title: string;
  detail: string;
  /** rose : à traiter, amber : à surveiller, violet : information. */
  tone: "rose" | "amber" | "violet";
  path: string;
  /** Date ISO de l'événement (pour le tri et « il y a 2 h »). */
  at: string;
};

const TONE_ORDER = { rose: 0, amber: 1, violet: 2 } as const;

/** Urgentes d'abord, puis les plus récentes ; doublons de clé retirés. */
export function sortNotifications<T extends AppNotification>(items: T[]): T[] {
  const unique = Array.from(new Map(items.map(item => [item.key, item])).values());
  return unique.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone] || b.at.localeCompare(a.at) || a.key.localeCompare(b.key));
}
