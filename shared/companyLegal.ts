import { countryProfile } from "./countries";

/**
 * Mentions légales de l’entreprise sur ses documents. Les colonnes gardent leur nom historique
 * (companyRccm = registre du commerce, companyIfu = identifiant fiscal) ; les libellés suivent le pays.
 */
export type CompanyLegal = { companyCountry?: string | null; companyRccm?: string | null; companyIfu?: string | null; companyTaxRegime?: string | null; companyTaxOffice?: string | null };

/** « RCCM BF-OUA-2024-B-12345 · IFU 00123456X · Régime : RNI · Division fiscale : DME Ouaga II » (champs vides omis). */
export function companyLegalLine(identity: CompanyLegal | null | undefined, separator = " · ") {
  if (!identity) return "";
  const country = countryProfile(identity.companyCountry);
  const parts = [
    identity.companyRccm?.trim() ? `${country.registerLabel} ${identity.companyRccm.trim()}` : "",
    identity.companyIfu?.trim() ? `${country.taxIdLabel} ${identity.companyIfu.trim()}` : "",
    identity.companyTaxRegime?.trim() ? `Régime : ${identity.companyTaxRegime.trim()}` : "",
    identity.companyTaxOffice?.trim() ? `${country.taxOfficeLabel ?? "Service des impôts"} : ${identity.companyTaxOffice.trim()}` : "",
  ].filter(Boolean);
  return parts.join(separator);
}

/** Mentions obligatoires encore manquantes selon le pays (pour le rappel sur la page Factures). */
export function missingLegalMentions(identity: CompanyLegal | null | undefined) {
  const country = countryProfile(identity?.companyCountry);
  const missing: string[] = [];
  if (country.requiredMentions.includes("register") && !identity?.companyRccm?.trim()) missing.push(country.registerLabel);
  if (country.requiredMentions.includes("taxId") && !identity?.companyIfu?.trim()) missing.push(country.taxIdLabel);
  return missing;
}

/** Régimes d’imposition proposés selon le pays ; la saisie reste libre. */
export function taxRegimesFor(countryCode: string | null | undefined) { return countryProfile(countryCode).taxRegimes; }

/** Adresse · téléphone · e-mail de l’entreprise (champs vides omis). */
export function companyContactLine(identity: { companyAddress?: string | null; companyPhone?: string | null; companyEmail?: string | null } | null | undefined) {
  return [identity?.companyAddress, identity?.companyPhone, identity?.companyEmail].map(value => (value ?? "").trim()).filter(Boolean).join(" · ");
}
