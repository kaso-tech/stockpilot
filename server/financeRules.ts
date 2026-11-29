/** Plan de comptes SYSCOHADA par défaut pour les décaissements (modifiable dans Finances avancées). */
export const DEFAULT_ACCOUNT_CODES = {
  rent: { number: "622200", label: "Locations de bâtiments" },
  energy: { number: "605200", label: "Eau, électricité" },
  connection: { number: "628100", label: "Frais de télécommunications" },
  salary: { number: "661100", label: "Appointements et salaires" },
  marketing: { number: "627100", label: "Publicité" },
  supplies: { number: "604700", label: "Fournitures de bureau" },
  taxes: { number: "641000", label: "Impôts et taxes directs" },
  food: { number: "663800", label: "Indemnités et avantages divers" },
  other: { number: "658000", label: "Charges diverses" },
  payroll: { number: "661100", label: "Rémunérations du personnel" },
  allowance: { number: "663800", label: "Indemnités du personnel" },
  purchases: { number: "601100", label: "Achats de marchandises" },
  suppliers: { number: "401100", label: "Fournisseurs" },
  cash: { number: "571100", label: "Caisse" },
  mobile: { number: "521300", label: "Mobile money" },
  bank: { number: "521100", label: "Banque" },
} as const;
export type AccountKey = keyof typeof DEFAULT_ACCOUNT_CODES;
export const ACCOUNT_GROUPS: Array<{ label: string; keys: AccountKey[] }> = [
  { label: "Charges", keys: ["rent", "energy", "connection", "marketing", "supplies", "taxes", "food", "other"] },
  { label: "Personnel", keys: ["payroll", "salary", "allowance"] },
  { label: "Achats et fournisseurs", keys: ["purchases", "suppliers"] },
  { label: "Trésorerie", keys: ["cash", "mobile", "bank"] },
];

/** Plan de comptes effectif : valeurs par défaut, remplacées par les numéros personnalisés valides (chiffres, 3 à 12). */
export function resolveAccountCodes(json: string | null | undefined) {
  let custom: Record<string, unknown> = {};
  try { custom = json ? JSON.parse(json) : {}; } catch { custom = {}; }
  return Object.fromEntries(Object.entries(DEFAULT_ACCOUNT_CODES).map(([key, value]) => { const number = typeof custom[key] === "string" && /^\d{3,12}$/.test(custom[key] as string) ? custom[key] as string : value.number; return [key, { number, label: value.label }]; })) as Record<AccountKey, { number: string; label: string }>;
}

/** Un paiement doit-il être approuvé ? Seulement si le circuit est actif, au-dessus du seuil, et pour un non-administrateur. */
export function paymentNeedsApproval(settings: { advancedMode: boolean; approvalEnabled: boolean; approvalThresholdCents: number } | null | undefined, role: string, amountCents: number) {
  if (!settings?.advancedMode || !settings.approvalEnabled || role === "admin") return false;
  return amountCents >= Math.max(1, settings.approvalThresholdCents);
}

export function treasuryAccountFor(method: string | null | undefined): AccountKey {
  if (method === "mobile_money") return "mobile";
  if (method === "bank_transfer" || method === "card") return "bank";
  return "cash";
}

export type JournalLine = { date: string; journal: "ACH" | "TRE"; piece: string; account: string; accountLabel: string; label: string; debitCents: number; creditCents: number };

/**
 * Écritures des décaissements et achats : dépenses (charge / trésorerie), paie (personnel / caisse),
 * factures fournisseurs (achats / fournisseur) et leurs règlements (fournisseur / trésorerie). Chaque pièce est équilibrée.
 */
export function disbursementJournal(input: {
  codes: Record<AccountKey, { number: string; label: string }>;
  expenses: Array<{ id: number; date: string; category: string; description: string; amountCents: number }>;
  payroll: Array<{ id: number; date: string; kind: string; beneficiary: string; periodLabel: string | null; amountCents: number }>;
  bills: Array<{ id: number; date: string; supplier: string; label: string; reference: string | null; amountCents: number }>;
  billPayments: Array<{ id: number; date: string; supplier: string; label: string; method: string; amountCents: number }>;
}): JournalLine[] {
  const { codes } = input; const lines: JournalLine[] = [];
  const pair = (date: string, journal: JournalLine["journal"], piece: string, label: string, debit: AccountKey, credit: AccountKey, cents: number) => {
    if (cents <= 0) return;
    lines.push({ date, journal, piece, account: codes[debit].number, accountLabel: codes[debit].label, label, debitCents: cents, creditCents: 0 });
    lines.push({ date, journal, piece, account: codes[credit].number, accountLabel: codes[credit].label, label, debitCents: 0, creditCents: cents });
  };
  for (const row of input.expenses) pair(row.date, "TRE", `DEP-${row.id}`, row.description, (row.category in codes ? row.category : "other") as AccountKey, "cash", row.amountCents);
  for (const row of input.payroll) pair(row.date, "TRE", `PAIE-${row.id}`, `${row.kind === "food_allowance" ? "Indemnité" : "Paie"} ${row.periodLabel ?? ""} · ${row.beneficiary}`.replace(/\s+/g, " ").trim(), row.kind === "food_allowance" ? "allowance" : "payroll", "cash", row.amountCents);
  for (const row of input.bills) pair(row.date, "ACH", `FF-${row.id}`, `${row.supplier} · ${row.label}${row.reference ? ` (facture ${row.reference})` : ""}`, "purchases", "suppliers", row.amountCents);
  for (const row of input.billPayments) pair(row.date, "TRE", `RF-${row.id}`, `Règlement ${row.supplier} · ${row.label}`, "suppliers", treasuryAccountFor(row.method), row.amountCents);
  return lines.sort((a, b) => a.date.localeCompare(b.date) || a.piece.localeCompare(b.piece));
}
