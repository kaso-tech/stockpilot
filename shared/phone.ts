/** Indicatifs téléphoniques des pays proposés pour l'entreprise. */
export const COUNTRY_DIAL_CODES: Record<string, string> = {
  BF: "226", BJ: "229", CI: "225", GW: "245", ML: "223", NE: "227", SN: "221", TG: "228", CM: "237", CF: "236", CG: "242", GA: "241", GQ: "240", TD: "235",
  GN: "224", CD: "243", KM: "269", MR: "222", MA: "212", TN: "216", DZ: "213", NG: "234", GH: "233", FR: "33", BE: "32", CH: "41", CA: "1",
};

/** Pays où le 0 initial fait partie du numéro, y compris à l'international (Côte d'Ivoire, Congo). */
const KEEPS_LEADING_ZERO = new Set(["CI", "CG"]);

/**
 * Numéro au format international sans « + » (attendu par wa.me), à partir d'un numéro saisi librement.
 * « +226 70 11 22 33 », « 00226… » et « 22670112233 » restent tels quels ; un numéro local (« 70 11 22 33 »,
 * « 06 12 34 56 78 ») reçoit l'indicatif du pays de l'entreprise, sans le 0 initial. null si inexploitable.
 */
export function internationalPhone(phone: string | null | undefined, countryCode?: string | null): string | null {
  const raw = (phone ?? "").trim();
  if (!raw) return null;
  const international = raw.startsWith("+") || raw.startsWith("00");
  let digits = raw.replace(/\D/g, "");
  if (raw.startsWith("00")) digits = digits.slice(2);
  if (digits.length < 6) return null;
  if (international) return digits.length >= 8 && digits.length <= 15 ? digits : null;
  const dial = countryCode ? COUNTRY_DIAL_CODES[countryCode] : undefined;
  if (!dial) return digits.length >= 8 && digits.length <= 15 ? digits : null;
  // Déjà précédé de l'indicatif (« 22670112233 ») : un numéro local n'est jamais aussi long.
  if (digits.startsWith(dial) && digits.length >= dial.length + 8) return digits;
  const local = KEEPS_LEADING_ZERO.has(countryCode!) ? digits : digits.replace(/^0+/, "");
  const full = `${dial}${local}`;
  return full.length >= 8 && full.length <= 15 ? full : null;
}
