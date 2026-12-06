/** Mentions légales de l’entreprise sur ses documents (RCCM, IFU, régime et division fiscale). */
export type CompanyLegal = { companyRccm?: string | null; companyIfu?: string | null; companyTaxRegime?: string | null; companyTaxOffice?: string | null };

/** « RCCM BF-OUA-2024-B-12345 · IFU 00123456X · Régime : RNI · Division fiscale : DME Ouaga II » (champs vides omis). */
export function companyLegalLine(identity: CompanyLegal | null | undefined, separator = " · ") {
  if (!identity) return "";
  const parts = [
    identity.companyRccm?.trim() ? `RCCM ${identity.companyRccm.trim()}` : "",
    identity.companyIfu?.trim() ? `IFU ${identity.companyIfu.trim()}` : "",
    identity.companyTaxRegime?.trim() ? `Régime : ${identity.companyTaxRegime.trim()}` : "",
    identity.companyTaxOffice?.trim() ? `Division fiscale : ${identity.companyTaxOffice.trim()}` : "",
  ].filter(Boolean);
  return parts.join(separator);
}

/** Mentions obligatoires encore manquantes (pour le rappel sur la page Factures). */
export function missingLegalMentions(identity: CompanyLegal | null | undefined) {
  const missing: string[] = [];
  if (!identity?.companyRccm?.trim()) missing.push("RCCM");
  if (!identity?.companyIfu?.trim()) missing.push("IFU");
  return missing;
}

/** Régimes d’imposition proposés (Burkina Faso) ; la saisie reste libre. */
export const TAX_REGIMES = ["Réel normal d’imposition (RNI)", "Réel simplifié d’imposition (RSI)", "Contribution des micro-entreprises (CME)"] as const;

/** Adresse · téléphone · e-mail de l’entreprise (champs vides omis). */
export function companyContactLine(identity: { companyAddress?: string | null; companyPhone?: string | null; companyEmail?: string | null } | null | undefined) {
  return [identity?.companyAddress, identity?.companyPhone, identity?.companyEmail].map(value => (value ?? "").trim()).filter(Boolean).join(" · ");
}
