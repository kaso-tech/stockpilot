// Compression navigateur avant l'envoi des photos de produit.
// Les limites sont volontairement partagées avec le proxy serveur : une photo
// reste légère en réseau, en stockage et en cache hors connexion.
export const PRODUCT_IMAGE_INPUT_MAX_BYTES = 25 * 1024 * 1024;
export const PRODUCT_IMAGE_SIZE = 600;
export const PRODUCT_THUMB_SIZE = 320;
export const PRODUCT_IMAGE_MAX_BYTES = 600 * 1024;
export const PRODUCT_THUMB_MAX_BYTES = 120 * 1024;
export const PRODUCT_IMAGE_QUALITY_STEPS = [0.82, 0.72, 0.62, 0.54, 0.46, 0.38, 0.3] as const;
const ACCEPTED = /^image\/(jpeg|png|webp)$/i;
export type CompressedProductImage = { image: string; thumbnail: string };

/** Convertit uniquement nos chemins photo produit exacts vers le relais privé API. */
export function productImageRequestUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^\/manus-storage\/(company\/\d+\/products\/\d+\/(?:image|thumb)_[a-f0-9]{8}\.(?:webp|jpg|png))$/.exec(value);
  return match ? `/api/product-images/${match[1]}` : value;
}

export function isSupportedProductImageContentType(contentType: string) {
  return /^image\/(jpeg|png|webp)(?:;|$)/i.test(contentType.trim());
}

/** Ajuste le plus grand côté sans agrandir l'image. */
export function fitWithin(width: number, height: number, max: number) {
  if (![width, height, max].every(Number.isFinite) || width <= 0 || height <= 0 || max <= 0) throw new Error("Dimensions d’image invalides.");
  const ratio = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
}

export function dataUrlBytes(dataUrl: string) {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return 0;
  const base64 = dataUrl.slice(comma + 1);
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

type LoadedImage = CanvasImageSource & { width: number; height: number; close?: () => void };

async function loadImage(file: File): Promise<LoadedImage> {
  if (typeof createImageBitmap === "function") {
    try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { /* fallback */ }
  }
  const url = URL.createObjectURL(file);
  try { const image = new Image(); image.decoding = "async"; image.src = url; await image.decode(); return image; }
  finally { URL.revokeObjectURL(url); }
}

function encode(source: LoadedImage, max: number, maxBytes: number) {
  const { width, height } = fitWithin(source.width, source.height, max);
  const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Le navigateur ne peut pas traiter cette image.");
  context.fillStyle = "#ffffff"; context.fillRect(0, 0, width, height); context.imageSmoothingQuality = "high"; context.drawImage(source, 0, 0, width, height);
  for (const quality of PRODUCT_IMAGE_QUALITY_STEPS) {
    let dataUrl = canvas.toDataURL("image/webp", quality);
    if (!dataUrl.startsWith("data:image/webp")) dataUrl = canvas.toDataURL("image/jpeg", quality);
    if (dataUrlBytes(dataUrl) <= maxBytes) return dataUrl;
  }
  throw new Error("L’image reste trop lourde après compression.");
}

export async function compressProductImage(file: File): Promise<CompressedProductImage> {
  if (!ACCEPTED.test(file.type)) throw new Error("Choisissez une photo JPEG, PNG ou WEBP.");
  if (file.size > PRODUCT_IMAGE_INPUT_MAX_BYTES) throw new Error("La photo dépasse 25 Mo.");
  let source: LoadedImage;
  try { source = await loadImage(file); }
  catch { throw new Error("Cette photo ne peut pas être lue par le navigateur."); }
  try {
    return { image: encode(source, PRODUCT_IMAGE_SIZE, PRODUCT_IMAGE_MAX_BYTES), thumbnail: encode(source, PRODUCT_THUMB_SIZE, PRODUCT_THUMB_MAX_BYTES) };
  } finally {
    // ImageBitmap réserve des ressources natives qui doivent être libérées après
    // l'encodage, surtout lors des imports en masse sur téléphone.
    source.close?.();
  }
}

export const AVATAR_SIZE = 320;
export const AVATAR_MAX_BYTES = 120 * 1024;

/** Recadre au centre en carré pour une photo de profil (dimensions source → zone à copier). */
export function centerSquare(width: number, height: number) {
  if (![width, height].every(Number.isFinite) || width <= 0 || height <= 0) throw new Error("Dimensions d’image invalides.");
  const side = Math.min(width, height);
  return { sx: Math.round((width - side) / 2), sy: Math.round((height - side) / 2), side };
}

/** Photo de profil : carré centré de 320 px maximum, compressé sous 120 Ko. */
export async function compressAvatarImage(file: File): Promise<string> {
  if (!ACCEPTED.test(file.type)) throw new Error("Choisissez une photo JPEG, PNG ou WEBP.");
  if (file.size > 25 * 1024 * 1024) throw new Error("La photo dépasse 25 Mo.");
  let source: CanvasImageSource & { width: number; height: number };
  try { source = await loadImage(file); }
  catch { throw new Error("Cette photo ne peut pas être lue par le navigateur."); }
  const { sx, sy, side } = centerSquare(source.width, source.height);
  const size = Math.min(AVATAR_SIZE, side);
  const canvas = document.createElement("canvas"); canvas.width = size; canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Le navigateur ne peut pas traiter cette image.");
  context.fillStyle = "#ffffff"; context.fillRect(0, 0, size, size); context.imageSmoothingQuality = "high";
  context.drawImage(source, sx, sy, side, side, 0, 0, size, size);
  for (const quality of [0.85, 0.75, 0.6, 0.5]) {
    let dataUrl = canvas.toDataURL("image/webp", quality);
    if (!dataUrl.startsWith("data:image/webp")) dataUrl = canvas.toDataURL("image/jpeg", quality);
    if (dataUrlBytes(dataUrl) <= AVATAR_MAX_BYTES) return dataUrl;
  }
  throw new Error("La photo reste trop lourde après compression.");
}

export const DOCUMENT_SCAN_SIZE = 2000;
export const DOCUMENT_SCAN_MAX_BYTES = 1200 * 1024;
export const DOCUMENT_PDF_MAX_BYTES = 5 * 1024 * 1024;

/** Scan d'un document (carte, agrément) : photo réduite et lisible, ou PDF tel quel (5 Mo). */
export async function compressDocumentScan(file: File): Promise<string> {
  if (file.type === "application/pdf") {
    if (file.size > DOCUMENT_PDF_MAX_BYTES) throw new Error("Le PDF ne doit pas dépasser 5 Mo.");
    return await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error("Fichier illisible.")); reader.readAsDataURL(file); });
  }
  if (!ACCEPTED.test(file.type)) throw new Error("Choisissez une photo (JPEG, PNG, WEBP) ou un PDF.");
  if (file.size > PRODUCT_IMAGE_INPUT_MAX_BYTES) throw new Error("La photo dépasse 25 Mo.");
  let source: LoadedImage;
  try { source = await loadImage(file); } catch { throw new Error("Cette photo ne peut pas être lue par le navigateur."); }
  try { return encode(source, DOCUMENT_SCAN_SIZE, DOCUMENT_SCAN_MAX_BYTES); } finally { source.close?.(); }
}
