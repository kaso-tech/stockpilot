import { DEFAULT_COUNTRY, countryProfile, type CountryProfile } from "@shared/countries";

// Pays de l'entreprise connectée, tenu à jour par PreferencesProvider (comme la monnaie dans format.ts).
let activeCountry = DEFAULT_COUNTRY;
export function setActiveCountry(code: string | null | undefined) { activeCountry = code || DEFAULT_COUNTRY; }

/** Noms des identifiants et mentions légales du pays de l'entreprise (IFU, NINEA, SIRET…). */
export function legalTerms(): CountryProfile { return countryProfile(activeCountry); }

/** Libellé du champ identifiant fiscal d'un client ou fournisseur : « IFU (numéro fiscal) ». */
export function taxIdFieldLabel() { const { taxIdLabel } = legalTerms(); return taxIdLabel.startsWith("N°") ? taxIdLabel : `${taxIdLabel} (numéro fiscal)`; }
