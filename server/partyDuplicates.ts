import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { duplicateMessage, findDuplicates, reusableDuplicate, type DuplicateMatch, type PartyFields, type PartyKind, type PartyRecord } from "@shared/duplicates";

/** Options de création : confirmation d'un téléphone partagé, et comportement à l'import / à la synchronisation. */
export const duplicateOptionsInput = {
  /** L'utilisateur a confirmé qu'il s'agit d'une autre personne malgré le même téléphone. */
  allowSharedPhone: z.boolean().optional(),
  /** Import ou synchronisation : réutiliser la fiche existante (skip) ou la compléter (complete) au lieu d'échouer. */
  onDuplicate: z.enum(["skip", "complete"]).optional(),
  /** Import : un même nom sans téléphone contradictoire désigne la même fiche. */
  matchSameName: z.boolean().optional(),
};
export type DuplicateOptions = { allowSharedPhone?: boolean; onDuplicate?: "skip" | "complete"; matchSameName?: boolean };

/** Sépare les options de doublon des champs à enregistrer. */
export function splitDuplicateOptions<T extends DuplicateOptions>(input: T): { options: DuplicateOptions; values: Omit<T, keyof DuplicateOptions> } {
  const { allowSharedPhone, onDuplicate, matchSameName, ...values } = input;
  return { options: { allowSharedPhone, onDuplicate, matchSameName }, values };
}

/** Refuse un doublon certain, et un téléphone déjà utilisé tant qu'il n'est pas confirmé. */
export function assertNoDuplicate(kind: PartyKind, matches: DuplicateMatch[], allowSharedPhone?: boolean) {
  const blocking = matches.find(match => match.level === "blocking");
  if (blocking) throw new TRPCError({ code: "CONFLICT", message: duplicateMessage(kind, blocking) });
  const sharedPhone = allowSharedPhone ? undefined : matches.find(match => match.level === "confirm");
  if (sharedPhone) throw new TRPCError({ code: "CONFLICT", message: duplicateMessage(kind, sharedPhone) });
}

export type CreationPlan = { reuse: DuplicateMatch } | { reuse: null };

/** Création : fiche à réutiliser (import, synchronisation) ou feu vert après contrôle. */
export function planCreation(kind: PartyKind, candidate: PartyFields, records: PartyRecord[], options: DuplicateOptions): CreationPlan {
  const matches = findDuplicates(kind, candidate, records, { limit: 50 });
  if (options.onDuplicate) {
    const reuse = reusableDuplicate(matches, options);
    if (reuse) return { reuse };
  }
  assertNoDuplicate(kind, matches, options.allowSharedPhone);
  return { reuse: null };
}

/**
 * Modification : seuls les champs changés sont contrôlés, pour qu'un doublon ancien n'empêche pas
 * de corriger une adresse ou une note.
 */
export function assertUpdateAllowed(kind: PartyKind, id: number, current: PartyFields, next: PartyFields, records: PartyRecord[], allowSharedPhone?: boolean) {
  const changed = (a?: string | null, b?: string | null) => (a ?? "").trim() !== (b ?? "").trim();
  const candidate: PartyFields = {
    name: changed(current.name, next.name) ? next.name : "",
    phone: changed(current.phone, next.phone) ? next.phone : null,
    email: changed(current.email, next.email) ? next.email : null,
    taxNumber: changed(current.taxNumber, next.taxNumber) ? next.taxNumber : null,
  };
  assertNoDuplicate(kind, findDuplicates(kind, candidate, records, { excludeId: id, limit: 50 }), allowSharedPhone);
}

/** Champs vides de la fiche existante que l'import peut compléter. */
export function missingFields<T extends Record<string, unknown>>(existing: T, incoming: Partial<T>, keys: Array<keyof T>): Partial<T> {
  const patch: Partial<T> = {};
  for (const key of keys) {
    const current = existing[key]; const value = incoming[key];
    if ((current === null || current === undefined || current === "") && value !== null && value !== undefined && value !== "") patch[key] = value;
  }
  return patch;
}
