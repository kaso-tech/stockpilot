/**
 * Avoirs de monnaie : quand la caisse n'a pas la monnaie, le reste devient un bon (code unique) que le client
 * utilise à sa prochaine visite, en une ou plusieurs fois. Un retour peut aussi être remboursé en avoir.
 */
export type VoucherCustomerMode = "anonymous" | "optional" | "required";
export type VoucherStatus = "active" | "used" | "cancelled";
export type VoucherSource = "change" | "return" | "manual";

export const VOUCHER_PREFIX = "AV-";
/** Sans 0/O, 1/I/L : lisible et dictable au téléphone. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const VOUCHER_CODE_LENGTH = 8;

export const VOUCHER_SOURCE_LABELS: Record<VoucherSource, string> = { change: "Monnaie non rendue", return: "Retour de marchandise", manual: "Geste commercial" };
export const VOUCHER_CUSTOMER_MODE_LABELS: Record<VoucherCustomerMode, string> = {
  anonymous: "Au porteur : utilisable par quiconque présente le bon",
  optional: "Au nom du client s’il est connu, sinon au porteur",
  required: "Toujours nominatif : un client doit être choisi sur la vente",
};

export function generateVoucherCode(random: (max: number) => number = max => Math.floor(Math.random() * max)) {
  let code = "";
  for (let index = 0; index < VOUCHER_CODE_LENGTH; index += 1) code += ALPHABET[random(ALPHABET.length)];
  return `${VOUCHER_PREFIX}${code}`;
}

/** Code saisi ou scanné : majuscules, sans espaces ni tirets superflus, préfixe ajouté au besoin ; null si invalide. */
export function normalizeVoucherCode(input: string | null | undefined) {
  const raw = String(input ?? "").toUpperCase().replace(/[\s_.]/g, "").replace(/^AV-?/, "").replace(/-/g, "");
  if (raw.length !== VOUCHER_CODE_LENGTH || [...raw].some(character => !ALPHABET.includes(character))) return null;
  return `${VOUCHER_PREFIX}${raw}`;
}

export function voucherExpiry(days: number | null | undefined, from = new Date()) {
  if (!days || days <= 0) return null;
  return new Date(from.getTime() + days * 86_400_000);
}

/** Client inscrit sur l'avoir selon le réglage ; erreur si un client est exigé et absent. */
export function voucherCustomer(mode: VoucherCustomerMode, saleCustomerId: number | null | undefined) {
  if (mode === "anonymous") return null;
  if (mode === "required" && !saleCustomerId) throw new Error("Choisissez le client de la vente : les avoirs sont nominatifs.");
  return saleCustomerId ?? null;
}

export type VoucherState = { status: VoucherStatus; balanceCents: number; expiresAt: Date | string | null; customerId: number | null };

export function isVoucherExpired(voucher: Pick<VoucherState, "expiresAt">, now = new Date()) {
  return voucher.expiresAt != null && new Date(voucher.expiresAt).getTime() < now.getTime();
}

/** Raison pour laquelle l'avoir ne peut pas payer ce montant (null : utilisable). */
export function voucherRedeemError(voucher: VoucherState | null | undefined, amountCents: number, saleCustomerId: number | null | undefined, now = new Date()) {
  if (!voucher) return "Avoir introuvable : vérifiez le code.";
  if (voucher.status === "cancelled") return "Cet avoir a été annulé.";
  if (voucher.status === "used" || voucher.balanceCents <= 0) return "Cet avoir a déjà été entièrement utilisé.";
  if (isVoucherExpired(voucher, now)) return "Cet avoir est expiré.";
  if (voucher.customerId && voucher.customerId !== saleCustomerId) return "Cet avoir est au nom d’un autre client : choisissez ce client sur la vente.";
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) return "Montant de l’avoir invalide.";
  if (amountCents > voucher.balanceCents) return "Le montant dépasse le solde de l’avoir.";
  return null;
}

/** Montant que l'avoir peut couvrir sur un reste à payer. */
export function voucherApplicableCents(voucher: Pick<VoucherState, "balanceCents">, remainingCents: number) {
  return Math.max(0, Math.min(voucher.balanceCents, remainingCents));
}

/** Monnaie à rendre et part rendue en avoir : la part avoir ne peut pas dépasser la monnaie due. */
export function changeSplit(tenderedCents: number, cashDueCents: number, voucherCents: number) {
  const changeCents = Math.max(0, tenderedCents - cashDueCents);
  const voucher = Math.max(0, Math.min(voucherCents, changeCents));
  return { changeCents, voucherCents: voucher, cashBackCents: changeCents - voucher };
}
