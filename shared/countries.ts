/**
 * Pays de l'entreprise : noms des identifiants légaux, mentions obligatoires sur les factures,
 * monnaie et fuseau conseillés. Tout reste modifiable par l'entreprise ; « Autre pays » donne des
 * intitulés génériques.
 */
export const CURRENCIES = ["XOF", "XAF", "GNF", "CDF", "KMF", "MRU", "MAD", "TND", "DZD", "NGN", "GHS", "EUR", "CHF", "CAD", "USD"] as const;
export type CurrencyCode = (typeof CURRENCIES)[number];
/** Monnaies sans subdivision utilisée : montants affichés sans décimales. */
export const ZERO_DECIMAL_CURRENCIES: readonly CurrencyCode[] = ["XOF", "XAF", "GNF", "CDF", "KMF"];
export const CURRENCY_NAMES: Record<CurrencyCode, string> = {
  XOF: "Franc CFA (UEMOA)", XAF: "Franc CFA (CEMAC)", GNF: "Franc guinéen", CDF: "Franc congolais", KMF: "Franc comorien", MRU: "Ouguiya", MAD: "Dirham marocain",
  TND: "Dinar tunisien", DZD: "Dinar algérien", NGN: "Naira", GHS: "Cedi", EUR: "Euro", CHF: "Franc suisse", CAD: "Dollar canadien", USD: "Dollar américain",
};
/** Symbole court utilisé dans les libellés de saisie : « Montant (FCFA) », « Montant (€) ». */
export const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  XOF: "FCFA", XAF: "FCFA", GNF: "GNF", CDF: "FC", KMF: "KMF", MRU: "MRU", MAD: "DH", TND: "DT", DZD: "DA", NGN: "₦", GHS: "GH₵", EUR: "€", CHF: "CHF", CAD: "$ CA", USD: "$",
};
export const isCurrency = (value: unknown): value is CurrencyCode => typeof value === "string" && (CURRENCIES as readonly string[]).includes(value);

export type CountryProfile = {
  code: string;
  name: string;
  currency: CurrencyCode;
  timezone: string;
  /** Identifiant fiscal : nom court imprimé (« IFU ») et nom complet affiché dans les réglages. */
  taxIdLabel: string;
  taxIdName: string;
  taxIdExample?: string;
  /** Immatriculation au registre du commerce. */
  registerLabel: string;
  registerName: string;
  registerExample?: string;
  /** Mentions obligatoires sur une facture (rappel dans Factures). */
  requiredMentions: Array<"register" | "taxId">;
  /** Rappel juridique affiché sous les mentions légales. */
  legalNote: string;
  taxRegimes: readonly string[];
  /** Service des impôts de rattachement (« Division fiscale »…) ; null = champ masqué. */
  taxOfficeLabel: string | null;
};

const OHADA_NOTE = "Le n° RCCM et l’identifiant fiscal sont obligatoires sur une facture (droit OHADA et fiscalité) ; faites confirmer la liste par votre comptable.";
const ohada = (code: string, name: string, currency: CurrencyCode, timezone: string, taxIdLabel: string, taxIdName: string, extra: Partial<CountryProfile> = {}): CountryProfile => ({
  code, name, currency, timezone, taxIdLabel, taxIdName, registerLabel: "RCCM", registerName: "N° RCCM", requiredMentions: ["register", "taxId"], legalNote: OHADA_NOTE, taxRegimes: [], taxOfficeLabel: "Centre des impôts", ...extra,
});

export const COUNTRIES: CountryProfile[] = [
  ohada("BF", "Burkina Faso", "XOF", "Africa/Ouagadougou", "IFU", "IFU (Identifiant financier unique)", {
    registerExample: "BF-OUA-2024-B-12345", taxIdExample: "00123456X", taxOfficeLabel: "Division fiscale",
    taxRegimes: ["Réel normal d’imposition (RNI)", "Réel simplifié d’imposition (RSI)", "Contribution des micro-entreprises (CME)"],
  }),
  ohada("BJ", "Bénin", "XOF", "Africa/Porto-Novo", "IFU", "IFU (Identifiant fiscal unique)", { registerExample: "RB/COT/24 B 12345" }),
  ohada("CI", "Côte d’Ivoire", "XOF", "Africa/Abidjan", "NCC", "NCC (Numéro de compte contribuable)", { registerExample: "CI-ABJ-2024-B-12345" }),
  ohada("GW", "Guinée-Bissau", "XOF", "Africa/Bissau", "NIF", "NIF (Numéro d’identification fiscale)"),
  ohada("ML", "Mali", "XOF", "Africa/Bamako", "NIF", "NIF (Numéro d’identification fiscale)", { registerExample: "MA.BKO.2024.B.12345" }),
  ohada("NE", "Niger", "XOF", "Africa/Niamey", "NIF", "NIF (Numéro d’identification fiscale)", { registerExample: "NE-NIM-2024-B-1234" }),
  ohada("SN", "Sénégal", "XOF", "Africa/Dakar", "NINEA", "NINEA (Numéro d’identification national des entreprises et associations)", { registerExample: "SN-DKR-2024-B-12345" }),
  ohada("TG", "Togo", "XOF", "Africa/Lome", "NIF", "NIF (Numéro d’identification fiscale)", { registerExample: "TG-LOM-2024-B-1234" }),
  ohada("CM", "Cameroun", "XAF", "Africa/Douala", "NIU", "NIU (Numéro d’identifiant unique)", { registerExample: "RC/DLA/2024/B/1234" }),
  ohada("CF", "Centrafrique", "XAF", "Africa/Bangui", "NIF", "NIF (Numéro d’identification fiscale)"),
  ohada("CG", "Congo", "XAF", "Africa/Brazzaville", "NIU", "NIU (Numéro d’identification unique)"),
  ohada("GA", "Gabon", "XAF", "Africa/Libreville", "NIF", "NIF (Numéro d’identification fiscale)"),
  ohada("GQ", "Guinée équatoriale", "XAF", "Africa/Malabo", "NIF", "NIF (Numéro d’identification fiscale)"),
  ohada("TD", "Tchad", "XAF", "Africa/Ndjamena", "NIF", "NIF (Numéro d’identification fiscale)"),
  ohada("GN", "Guinée", "GNF", "Africa/Conakry", "NIF", "NIF (Numéro d’identification fiscale)"),
  ohada("CD", "RD Congo", "CDF", "Africa/Kinshasa", "N° impôt", "Numéro d’impôt (NIF)"),
  ohada("KM", "Comores", "KMF", "Indian/Comoro", "NIF", "NIF (Numéro d’identification fiscale)"),
  { code: "MR", name: "Mauritanie", currency: "MRU", timezone: "Africa/Nouakchott", taxIdLabel: "NIF", taxIdName: "NIF (Numéro d’identification fiscale)", registerLabel: "RC", registerName: "N° du registre du commerce", requiredMentions: ["register", "taxId"], legalNote: "Le registre du commerce et le NIF doivent figurer sur vos factures ; faites confirmer la liste par votre comptable.", taxRegimes: [], taxOfficeLabel: null },
  { code: "MA", name: "Maroc", currency: "MAD", timezone: "Africa/Casablanca", taxIdLabel: "ICE", taxIdName: "ICE (Identifiant commun de l’entreprise)", registerLabel: "RC", registerName: "N° du registre du commerce", requiredMentions: ["register", "taxId"], legalNote: "L’ICE, le n° RC et l’identifiant fiscal (IF) doivent figurer sur vos factures ; faites confirmer la liste par votre comptable.", taxRegimes: [], taxOfficeLabel: null },
  { code: "TN", name: "Tunisie", currency: "TND", timezone: "Africa/Tunis", taxIdLabel: "MF", taxIdName: "Matricule fiscal", registerLabel: "RNE", registerName: "Identifiant au registre national des entreprises (RNE)", requiredMentions: ["taxId"], legalNote: "Le matricule fiscal doit figurer sur vos factures ; faites confirmer la liste par votre comptable.", taxRegimes: [], taxOfficeLabel: null },
  { code: "DZ", name: "Algérie", currency: "DZD", timezone: "Africa/Algiers", taxIdLabel: "NIF", taxIdName: "NIF (Numéro d’identification fiscale)", registerLabel: "RC", registerName: "N° du registre du commerce", requiredMentions: ["register", "taxId"], legalNote: "Le n° RC et le NIF doivent figurer sur vos factures ; faites confirmer la liste par votre comptable.", taxRegimes: [], taxOfficeLabel: null },
  { code: "NG", name: "Nigeria", currency: "NGN", timezone: "Africa/Lagos", taxIdLabel: "TIN", taxIdName: "TIN (Tax Identification Number)", registerLabel: "RC", registerName: "N° CAC (RC)", requiredMentions: ["taxId"], legalNote: "Le TIN doit figurer sur vos factures ; faites confirmer la liste par votre comptable.", taxRegimes: [], taxOfficeLabel: null },
  { code: "GH", name: "Ghana", currency: "GHS", timezone: "Africa/Accra", taxIdLabel: "TIN", taxIdName: "TIN (Taxpayer Identification Number)", registerLabel: "N° d’enregistrement", registerName: "N° d’enregistrement de l’entreprise", requiredMentions: ["taxId"], legalNote: "Le TIN doit figurer sur vos factures ; faites confirmer la liste par votre comptable.", taxRegimes: [], taxOfficeLabel: null },
  { code: "FR", name: "France", currency: "EUR", timezone: "Europe/Paris", taxIdLabel: "TVA", taxIdName: "N° de TVA intracommunautaire", taxIdExample: "FR12345678901", registerLabel: "SIRET", registerName: "N° SIRET", registerExample: "123 456 789 00012", requiredMentions: ["register"], legalNote: "Le n° SIRET (et le n° de TVA si vous y êtes assujetti) doit figurer sur vos factures ; faites confirmer la liste par votre comptable.", taxRegimes: ["Micro-entreprise (franchise en base de TVA)", "Réel simplifié", "Réel normal"], taxOfficeLabel: null },
  { code: "BE", name: "Belgique", currency: "EUR", timezone: "Europe/Brussels", taxIdLabel: "TVA", taxIdName: "N° de TVA", registerLabel: "BCE", registerName: "N° d’entreprise (BCE)", registerExample: "0123.456.789", requiredMentions: ["register"], legalNote: "Le n° d’entreprise (BCE) doit figurer sur vos factures ; faites confirmer la liste par votre comptable.", taxRegimes: [], taxOfficeLabel: null },
  { code: "CH", name: "Suisse", currency: "CHF", timezone: "Europe/Zurich", taxIdLabel: "TVA", taxIdName: "N° de TVA", registerLabel: "IDE", registerName: "N° IDE", registerExample: "CHE-123.456.789", requiredMentions: ["register"], legalNote: "Le n° IDE doit figurer sur vos factures ; faites confirmer la liste par votre comptable.", taxRegimes: [], taxOfficeLabel: null },
  { code: "CA", name: "Canada", currency: "CAD", timezone: "America/Toronto", taxIdLabel: "TPS/TVQ", taxIdName: "N° de TPS/TVQ", registerLabel: "NE", registerName: "N° d’entreprise (NE)", requiredMentions: ["taxId"], legalNote: "Vos n° de taxes (TPS/TVH, TVQ) doivent figurer sur vos factures ; faites confirmer la liste par votre comptable.", taxRegimes: [], taxOfficeLabel: null },
];

export const DEFAULT_COUNTRY = "BF";
export const OTHER_COUNTRY = "ZZ";
const OTHER: CountryProfile = {
  code: OTHER_COUNTRY, name: "Autre pays", currency: "USD", timezone: "UTC", taxIdLabel: "N° fiscal", taxIdName: "N° d’identification fiscale", registerLabel: "RC", registerName: "N° du registre du commerce",
  requiredMentions: [], legalNote: "Indiquez les identifiants exigés sur une facture dans votre pays ; faites confirmer la liste par votre comptable.", taxRegimes: [], taxOfficeLabel: null,
};
export const COUNTRY_CODES = [OTHER_COUNTRY, ...COUNTRIES.map(country => country.code)] as [string, ...string[]];

export function countryProfile(code: string | null | undefined): CountryProfile {
  if (!code) return COUNTRIES[0];
  return COUNTRIES.find(country => country.code === code) ?? (code === OTHER_COUNTRY ? OTHER : COUNTRIES[0]);
}
/** Liste du sélecteur : pays triés par nom, « Autre pays » en dernier. */
export const COUNTRY_OPTIONS: Array<{ code: string; name: string }> = [...[...COUNTRIES].sort((a, b) => a.name.localeCompare(b.name, "fr")), OTHER].map(({ code, name }) => ({ code, name }));
