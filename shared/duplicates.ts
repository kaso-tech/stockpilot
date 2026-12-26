/**
 * Détection des doublons de clients et de fournisseurs, partagée par l'écran (alerte pendant la saisie)
 * et le serveur (contrôle à l'enregistrement, à l'import et à la synchronisation hors connexion).
 *
 * Trois niveaux :
 * - « blocking » : même IFU/RCCM ou même e-mail (et, pour un fournisseur, même nom) → enregistrement refusé ;
 * - « confirm » : même téléphone (8 derniers chiffres) → enregistrement possible après confirmation ;
 * - « similar » : nom très proche → simple avertissement.
 */
export type PartyKind = "customer" | "supplier";
export type PartyFields = { name: string; phone?: string | null; email?: string | null; taxNumber?: string | null };
export type PartyRecord = PartyFields & { id: number };
export type DuplicateLevel = "blocking" | "confirm" | "similar";
export type DuplicateReason = "taxNumber" | "email" | "phone" | "sameName" | "similarName";
export type DuplicateMatch = { id: number; name: string; phone: string | null; email: string | null; taxNumber: string | null; level: DuplicateLevel; reasons: DuplicateReason[]; /** Les deux fiches ont un téléphone, et il diffère. */ phoneConflict: boolean };

/** Téléphone comparable : les 8 derniers chiffres (« 70 11 22 33 », « +226 70112233 », « 0022670112233 »). */
export function phoneKey(value: string | null | undefined): string | null {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length >= 8 ? digits.slice(-8) : null;
}

export function emailKey(value: string | null | undefined): string | null {
  const email = (value ?? "").trim().toLowerCase();
  return email.includes("@") ? email : null;
}

/** IFU/RCCM comparable : lettres et chiffres seulement, en majuscules. */
export function taxKey(value: string | null | undefined): string | null {
  const key = (value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return key.length >= 4 ? key : null;
}

/** Formes juridiques et petits mots ignorés dans la comparaison des noms. */
const IGNORED_WORDS = new Set(["sarl", "sarlu", "sa", "sas", "sasu", "suarl", "snc", "gie", "ets", "ets.", "etablissement", "etablissements", "ste", "sté", "societe", "entreprise", "entreprises", "cie", "compagnie", "groupe", "group", "et", "de", "du", "des", "la", "le", "les", "l", "d", "chez"]);

function nameTokens(value: string): string[] {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(token => token && !IGNORED_WORDS.has(token));
}

/** Nom comparable : sans accents, majuscules, formes juridiques ni ordre des mots (« Zougrana Jonas » = « Jonas Zougrana »). */
export function nameKey(value: string | null | undefined): string {
  return nameTokens(value ?? "").sort().join(" ");
}

function levenshtein(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, current[j]);
    }
    if (rowMin > max) return max + 1;
    previous = current;
  }
  return previous[b.length];
}

/** Noms identiques une fois normalisés, ou à une faute de frappe près (2 lettres pour un nom long). */
export function namesSimilar(a: string, b: string): boolean {
  const left = nameKey(a); const right = nameKey(b);
  if (!left || !right) return false;
  if (left === right) return true;
  const length = Math.max(left.length, right.length);
  const tolerance = length >= 12 ? 2 : length >= 5 ? 1 : 0;
  return tolerance > 0 && levenshtein(left, right, tolerance) <= tolerance;
}

const LEVEL_ORDER: Record<DuplicateLevel, number> = { blocking: 0, confirm: 1, similar: 2 };

/** Fiches existantes qui ressemblent à la saisie, les plus sûres d'abord. */
export function findDuplicates(kind: PartyKind, candidate: PartyFields, records: PartyRecord[], options: { excludeId?: number | null; limit?: number } = {}): DuplicateMatch[] {
  const candidateTax = taxKey(candidate.taxNumber); const candidateEmail = emailKey(candidate.email); const candidatePhone = phoneKey(candidate.phone); const candidateName = nameKey(candidate.name);
  const matches: DuplicateMatch[] = [];
  for (const record of records) {
    if (options.excludeId && record.id === options.excludeId) continue;
    const reasons: DuplicateReason[] = [];
    if (candidateTax && taxKey(record.taxNumber) === candidateTax) reasons.push("taxNumber");
    if (candidateEmail && emailKey(record.email) === candidateEmail) reasons.push("email");
    const recordPhone = phoneKey(record.phone);
    if (candidatePhone && recordPhone === candidatePhone) reasons.push("phone");
    if (candidateName && nameKey(record.name) === candidateName) reasons.push("sameName");
    else if (candidateName.length >= 3 && namesSimilar(candidate.name, record.name)) reasons.push("similarName");
    if (!reasons.length) continue;
    const blocking = reasons.includes("taxNumber") || reasons.includes("email") || (kind === "supplier" && reasons.includes("sameName"));
    const level: DuplicateLevel = blocking ? "blocking" : reasons.includes("phone") ? "confirm" : "similar";
    matches.push({ id: record.id, name: record.name, phone: record.phone ?? null, email: record.email ?? null, taxNumber: record.taxNumber ?? null, level, reasons, phoneConflict: Boolean(candidatePhone && recordPhone && candidatePhone !== recordPhone) });
  }
  return matches.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.name.localeCompare(b.name)).slice(0, options.limit ?? 5);
}

/**
 * Fiche à réutiliser à l'import ou à la synchronisation : doublon certain, même téléphone (sauf autre
 * personne confirmée), ou — à l'import seulement — même nom sans téléphone contradictoire.
 */
export function reusableDuplicate(matches: DuplicateMatch[], options: { allowSharedPhone?: boolean; matchSameName?: boolean } = {}): DuplicateMatch | null {
  return matches.find(match => match.level === "blocking")
    ?? (options.allowSharedPhone ? null : matches.find(match => match.level === "confirm"))
    ?? (options.matchSameName ? matches.find(match => match.reasons.includes("sameName") && !match.phoneConflict) : undefined)
    ?? null;
}

const REASON_LABELS: Record<DuplicateReason, string> = { taxNumber: "même n° fiscal", email: "même e-mail", phone: "même téléphone", sameName: "même nom", similarName: "nom très proche" };
export function duplicateReasonLabel(match: DuplicateMatch): string { return match.reasons.map(reason => REASON_LABELS[reason]).join(" · "); }

/** Message clair pour un refus du serveur. */
export function duplicateMessage(kind: PartyKind, match: DuplicateMatch): string {
  const who = kind === "customer" ? "le client" : "le fournisseur";
  if (match.level === "blocking") return `Doublon : ${who} « ${match.name} » a déjà ${match.reasons.includes("taxNumber") ? "ce numéro fiscal" : match.reasons.includes("email") ? "cet e-mail" : "ce nom"}. Utilisez la fiche existante.`;
  return `Le numéro de téléphone est déjà utilisé par ${who} « ${match.name} ». Confirmez qu’il s’agit d’une autre ${kind === "customer" ? "personne" : "entreprise"}.`;
}

/** Fiches existantes qui se ressemblent entre elles (rubrique « Doublons possibles »), hors simples noms proches. */
export function duplicateGroups(kind: PartyKind, records: PartyRecord[]): PartyRecord[][] {
  const parent = new Map<number, number>(records.map(record => [record.id, record.id]));
  const find = (id: number): number => { let root = id; while (parent.get(root) !== root) root = parent.get(root)!; parent.set(id, root); return root; };
  const union = (a: number, b: number) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(Math.max(ra, rb), Math.min(ra, rb)); };
  const byKey = new Map<string, number>();
  for (const record of records) {
    const keys = [taxKey(record.taxNumber) && `t:${taxKey(record.taxNumber)}`, emailKey(record.email) && `e:${emailKey(record.email)}`, phoneKey(record.phone) && `p:${phoneKey(record.phone)}`, nameKey(record.name) && `n:${nameKey(record.name)}`].filter(Boolean) as string[];
    for (const key of keys) { const other = byKey.get(key); if (other === undefined) byKey.set(key, record.id); else union(other, record.id); }
  }
  const groups = new Map<number, PartyRecord[]>();
  for (const record of records) { const root = find(record.id); groups.set(root, [...(groups.get(root) ?? []), record]); }
  return Array.from(groups.values()).filter(group => group.length > 1).sort((a, b) => a[0].name.localeCompare(b[0].name));
}
