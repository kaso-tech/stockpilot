import { productImageRequestUrl } from "./productImage";

/**
 * Adresse à afficher pour un fichier enregistré (logo, signature, photo de profil, justificatif…).
 * Le domaine publié intercepte /manus-storage/* : on passe par le relais API de l’application,
 * qui vérifie la session et l’entreprise. Les autres adresses (data:, https:) sont gardées telles quelles.
 */
export function storedFileUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const product = productImageRequestUrl(value);
  if (product !== value) return product;
  const match = /^\/manus-storage\/(company\/\d+\/.+)$/.exec(value);
  return match ? `/api/files/${match[1]}` : value;
}
