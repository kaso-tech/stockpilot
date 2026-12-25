/**
 * Relances de paiement : calendrier par rapport à l'échéance la plus ancienne due, ton du message,
 * modèles personnalisables, pauses et promesses de paiement.
 */
export type ReminderTone = "friendly" | "firm" | "final";
export type ReminderStep = { offsetDays: number; tone: ReminderTone };
export type ReminderTemplates = Record<ReminderTone, string>;

export const DEFAULT_STEPS: ReminderStep[] = [
  { offsetDays: -3, tone: "friendly" },
  { offsetDays: 0, tone: "friendly" },
  { offsetDays: 7, tone: "firm" },
  { offsetDays: 15, tone: "firm" },
  { offsetDays: 30, tone: "final" },
];

export const TONE_LABELS: Record<ReminderTone, string> = { friendly: "Courtois", firm: "Ferme", final: "Dernier rappel" };

export const DEFAULT_TEMPLATES: ReminderTemplates = {
  friendly: "Bonjour {client},\nPetit rappel de {entreprise} : {etat}.\n{factures}\nTotal : {montant}.\nMerci et bonne journée.",
  firm: "Bonjour {client},\nSauf erreur de notre part, {etat}.\n{factures}\nTotal dû : {montant}.\nMerci de régulariser rapidement ou de nous indiquer votre date de règlement.\n{entreprise} {telephone}",
  final: "Bonjour {client},\nMalgré nos rappels, {etat}.\n{factures}\nTotal dû : {montant}.\nSans règlement de votre part, nous devrons suspendre les ventes à crédit sur votre compte.\nContactez-nous : {entreprise} {telephone}",
};

export const TEMPLATE_VARIABLES = ["{client}", "{montant}", "{factures}", "{etat}", "{entreprise}", "{telephone}"] as const;

/** Étapes valides, sans doublon, triées ; à défaut le calendrier par défaut. */
export function normalizeSteps(value: unknown): ReminderStep[] {
  const list = Array.isArray(value) ? value : [];
  const seen = new Set<number>();
  const steps = list
    .map(item => ({ offsetDays: Math.round(Number((item as ReminderStep)?.offsetDays)), tone: (item as ReminderStep)?.tone }))
    .filter(item => Number.isFinite(item.offsetDays) && item.offsetDays >= -30 && item.offsetDays <= 365 && (item.tone === "friendly" || item.tone === "firm" || item.tone === "final"))
    .filter(item => (seen.has(item.offsetDays) ? false : (seen.add(item.offsetDays), true)))
    .sort((a, b) => a.offsetDays - b.offsetDays);
  return steps.length ? steps.slice(0, 10) : DEFAULT_STEPS;
}

export function normalizeTemplates(value: unknown): ReminderTemplates {
  const source = (value && typeof value === "object" ? value : {}) as Partial<ReminderTemplates>;
  const pick = (tone: ReminderTone) => (typeof source[tone] === "string" && source[tone]!.trim() ? source[tone]!.slice(0, 1500) : DEFAULT_TEMPLATES[tone]);
  return { friendly: pick("friendly"), firm: pick("firm"), final: pick("final") };
}

export function stepLabel(offsetDays: number) {
  if (offsetDays < 0) return `${-offsetDays} jour${offsetDays < -1 ? "s" : ""} avant l’échéance`;
  if (offsetDays === 0) return "Jour de l’échéance";
  return `${offsetDays} jour${offsetDays > 1 ? "s" : ""} de retard`;
}

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
export const daysBetween = (from: string, to: string) => Math.round(dayNumber(to) - dayNumber(from));

export type ReminderInput = {
  today: string;
  steps: ReminderStep[];
  minAmountCents: number;
  /** Factures dues avec leur échéance (déjà calculée, ou date de vente + délai). */
  items: Array<{ owedCents: number; dueDate: string }>;
  pausedUntil?: string | null;
  disabled?: boolean;
  /** Promesse en cours : date promise. */
  openPromiseDate?: string | null;
  /** Étapes déjà faites pour l'échéance de référence. */
  doneOffsets: number[];
};

export type ReminderState =
  | { due: false; reason: "nothing_owed" | "below_minimum" | "not_yet" | "disabled" | "paused" | "promise" | "done"; anchorDue: string | null; nextOn: string | null; step: ReminderStep | null }
  | { due: true; anchorDue: string; step: ReminderStep; daysFromDue: number; owedCents: number; brokenPromise: boolean };

/**
 * Étape à faire aujourd'hui : la dernière étape atteinte depuis l'échéance la plus ancienne. Une étape plus avancée
 * déjà faite couvre les précédentes ; une promesse dont la date est passée relance au ton ferme au minimum.
 */
export function reminderState(input: ReminderInput): ReminderState {
  const owedCents = input.items.reduce((sum, item) => sum + item.owedCents, 0);
  const anchorDue = input.items.map(item => item.dueDate).sort()[0] ?? null;
  if (!anchorDue || owedCents <= 0) return { due: false, reason: "nothing_owed", anchorDue: null, nextOn: null, step: null };
  const daysFromDue = daysBetween(anchorDue, input.today);
  const reached = input.steps.filter(step => step.offsetDays <= daysFromDue);
  const step = reached[reached.length - 1] ?? null;
  const next = input.steps.find(item => item.offsetDays > daysFromDue) ?? null;
  const nextOn = next ? shiftDay(anchorDue, next.offsetDays) : null;
  if (input.disabled) return { due: false, reason: "disabled", anchorDue, nextOn: null, step };
  if (owedCents < input.minAmountCents) return { due: false, reason: "below_minimum", anchorDue, nextOn, step };
  if (input.pausedUntil && input.pausedUntil >= input.today) return { due: false, reason: "paused", anchorDue, nextOn: shiftDay(input.pausedUntil, 1), step };
  if (input.openPromiseDate && input.openPromiseDate >= input.today) return { due: false, reason: "promise", anchorDue, nextOn: shiftDay(input.openPromiseDate, 1), step };
  const brokenPromise = Boolean(input.openPromiseDate && input.openPromiseDate < input.today);
  if (!step) {
    if (brokenPromise) return { due: true, anchorDue, step: { offsetDays: daysFromDue, tone: "firm" }, daysFromDue, owedCents, brokenPromise };
    return { due: false, reason: "not_yet", anchorDue, nextOn, step: null };
  }
  const done = input.doneOffsets.some(offset => offset >= step.offsetDays);
  if (done && !brokenPromise) return { due: false, reason: "done", anchorDue, nextOn, step };
  const effective = brokenPromise && step.tone === "friendly" ? { ...step, tone: "firm" as const } : step;
  return { due: true, anchorDue, step: effective, daysFromDue, owedCents, brokenPromise };
}

export function shiftDay(day: string, days: number) {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, date! + days)).toISOString().slice(0, 10);
}

const frDay = (day: string) => day.split("-").reverse().join("/");

/** Message prêt à envoyer. */
export function renderReminder(template: string, input: { customerName: string; companyName: string; companyPhone?: string | null; today: string; items: Array<{ invoiceNumber: string; owedCents: number; dueDate: string }>; money: (cents: number) => string }) {
  const total = input.items.reduce((sum, item) => sum + item.owedCents, 0);
  const sorted = [...input.items].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const lines = sorted.slice(0, 10).map(item => {
    const late = daysBetween(item.dueDate, input.today);
    return `• ${item.invoiceNumber} : ${input.money(item.owedCents)} (${late > 0 ? `échue le ${frDay(item.dueDate)}, ${late} j de retard` : late === 0 ? "échéance aujourd’hui" : `échéance le ${frDay(item.dueDate)}`})`;
  });
  if (sorted.length > 10) lines.push(`… et ${sorted.length - 10} autre(s) facture(s)`);
  const oldest = sorted[0]!;
  const late = daysBetween(oldest.dueDate, input.today);
  const etat = late > 0 ? (sorted.length > 1 ? `${sorted.length} factures restent impayées, la plus ancienne depuis ${late} jour(s)` : `la facture ${oldest.invoiceNumber} reste impayée depuis ${late} jour(s)`)
    : late === 0 ? (sorted.length > 1 ? `${sorted.length} factures arrivent à échéance aujourd’hui` : `la facture ${oldest.invoiceNumber} arrive à échéance aujourd’hui`)
      : (sorted.length > 1 ? `${sorted.length} factures arrivent bientôt à échéance` : `la facture ${oldest.invoiceNumber} arrive à échéance le ${frDay(oldest.dueDate)}`);
  const values: Record<string, string> = { "{client}": input.customerName, "{montant}": input.money(total), "{factures}": lines.join("\n"), "{etat}": etat, "{entreprise}": input.companyName, "{telephone}": input.companyPhone ?? "" };
  return template.replace(/\{(client|montant|factures|etat|entreprise|telephone)\}/g, match => values[match] ?? match).replace(/[ \t]+\n/g, "\n").trim();
}
