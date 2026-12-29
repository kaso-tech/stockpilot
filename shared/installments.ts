/**
 * Vente à tempérament : le client emporte le produit et règle le reste en plusieurs fois,
 * selon un échéancier programmé (dates et montants) ou libre (à son rythme, avec une date limite facultative).
 */
export type InstallmentMode = "scheduled" | "free";
export type InstallmentFrequency = "weekly" | "biweekly" | "monthly";
export type InstallmentFeeMode = "none" | "percent" | "fixed";
export const INSTALLMENT_FREQUENCIES: InstallmentFrequency[] = ["weekly", "biweekly", "monthly"];
export const INSTALLMENT_FREQUENCY_LABELS: Record<InstallmentFrequency, string> = { weekly: "Chaque semaine", biweekly: "Toutes les 2 semaines", monthly: "Chaque mois" };
export const INSTALLMENT_FEE_MODES: InstallmentFeeMode[] = ["none", "percent", "fixed"];
export const MAX_INSTALLMENTS = 36;

export type DueItem = { dueDate: string; amountCents: number };

function addDays(day: string, days: number) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

/** Même jour du mois suivant (ramené au dernier jour du mois si besoin : 31 janvier → 28/29 février). */
function addMonths(day: string, months: number) {
  const [y, m, d] = day.split("-").map(Number);
  const target = new Date(Date.UTC(y!, m! - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d!, last));
  return target.toISOString().slice(0, 10);
}

export function nthDueDate(firstDueDate: string, frequency: InstallmentFrequency, index: number) {
  if (frequency === "monthly") return addMonths(firstDueDate, index);
  return addDays(firstDueDate, index * (frequency === "weekly" ? 7 : 14));
}

/** Échéances égales (arrondies à l'unité de monnaie), le reste d'arrondi sur la dernière. */
export function buildSchedule(input: { amountCents: number; count: number; frequency: InstallmentFrequency; firstDueDate: string; unitCents?: number }): DueItem[] {
  const count = Math.max(1, Math.min(MAX_INSTALLMENTS, Math.round(input.count)));
  const amount = Math.max(0, Math.round(input.amountCents));
  const unit = Math.max(1, input.unitCents ?? 100);
  const base = Math.floor(amount / count / unit) * unit;
  return Array.from({ length: count }, (_, index) => ({
    dueDate: nthDueDate(input.firstDueDate, input.frequency, index),
    amountCents: index === count - 1 ? amount - base * (count - 1) : base,
  }));
}

/** Frais de paiement échelonné (option de l'entreprise) : pourcentage du reste à payer (points de base) ou montant fixe. */
export function installmentFee(mode: InstallmentFeeMode, value: number, balanceCents: number) {
  if (mode === "percent") return Math.round((Math.max(0, balanceCents) * Math.max(0, value)) / 10_000);
  if (mode === "fixed") return Math.max(0, Math.round(value));
  return 0;
}

export type DueStatus = "paid" | "partial" | "late" | "due" | "upcoming";
export type DueProgress = DueItem & { seq: number; paidCents: number; status: DueStatus };

/**
 * Avancement de l'échéancier : les versements remplissent les échéances dans l'ordre.
 * `paidCents` = ce qui a été réglé depuis la création de l'échéancier.
 */
export function scheduleProgress(items: DueItem[], paidCents: number, today: string) {
  let remaining = Math.max(0, paidCents);
  const rows: DueProgress[] = [...items].sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map((item, index) => {
    const paid = Math.min(item.amountCents, remaining);
    remaining -= paid;
    const status: DueStatus = paid >= item.amountCents ? "paid" : item.dueDate < today ? "late" : item.dueDate === today ? "due" : paid > 0 ? "partial" : "upcoming";
    return { ...item, seq: index + 1, paidCents: paid, status };
  });
  const open = rows.filter(row => row.status !== "paid");
  const lateCents = rows.filter(row => row.status === "late").reduce((sum, row) => sum + row.amountCents - row.paidCents, 0);
  const next = open[0] ?? null;
  return {
    rows,
    paidCount: rows.length - open.length,
    lateCents,
    lateCount: rows.filter(row => row.status === "late").length,
    next: next ? { seq: next.seq, dueDate: next.dueDate, amountCents: next.amountCents - next.paidCents } : null,
    completed: open.length === 0,
  };
}

/** Contrôle d'un échéancier saisi à la main : la somme des échéances doit couvrir exactement le reste à payer. */
export function scheduleError(items: DueItem[], expectedCents: number, today: string): string | null {
  if (!items.length) return "Ajoutez au moins une échéance.";
  if (items.length > MAX_INSTALLMENTS) return `${MAX_INSTALLMENTS} échéances au maximum.`;
  if (items.some(item => !/^\d{4}-\d{2}-\d{2}$/.test(item.dueDate))) return "Chaque échéance doit avoir une date.";
  if (items.some(item => item.dueDate < today)) return "Une échéance ne peut pas être dans le passé.";
  if (items.some(item => !Number.isInteger(item.amountCents) || item.amountCents <= 0)) return "Chaque échéance doit avoir un montant.";
  const total = items.reduce((sum, item) => sum + item.amountCents, 0);
  if (total !== expectedCents) return `Les échéances totalisent ${total / 100} au lieu de ${expectedCents / 100}.`;
  return null;
}

/** Mise de côté : options proposées quand le client abandonne. */
export type LayawayOutcome = "refund" | "retain" | "voucher";
export const LAYAWAY_OUTCOMES: LayawayOutcome[] = ["refund", "retain", "voucher"];
export const LAYAWAY_OUTCOME_LABELS: Record<LayawayOutcome, { label: string; detail: string }> = {
  refund: { label: "Rembourser", detail: "Le client récupère tout ce qu’il a versé." },
  retain: { label: "Rembourser avec retenue", detail: "Une part des versements est gardée par l’entreprise." },
  voucher: { label: "Transformer en avoir", detail: "Les versements deviennent un avoir à utiliser plus tard." },
};

/** Options permises par l'entreprise (liste séparée par des virgules), dans l'ordre d'affichage. */
export function parseLayawayModes(value: string | null | undefined): LayawayOutcome[] {
  const chosen = new Set(String(value ?? "").split(",").map(item => item.trim()));
  const modes = LAYAWAY_OUTCOMES.filter(mode => chosen.has(mode));
  return modes.length ? modes : ["refund"];
}

/** Retenue sur abandon : part des versements réellement reçus (points de base), jamais plus que le versé. */
export function layawayRetention(paidCents: number, basisPoints: number) {
  return Math.min(Math.max(0, paidCents), Math.round((Math.max(0, paidCents) * Math.max(0, Math.min(10_000, basisPoints))) / 10_000));
}

/** Jours sans versement (depuis le dernier versement, ou la mise de côté). */
export function daysWithoutPayment(lastActivity: Date | string, today: Date = new Date()) {
  const from = new Date(lastActivity);
  return Math.max(0, Math.floor((today.getTime() - from.getTime()) / 86_400_000));
}
