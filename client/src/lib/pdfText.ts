/**
 * Les polices standard des PDF ne savent pas dessiner les espaces fines insécables (séparateur des milliers en
 * français : « 22 000 FCFA ») : elles sortaient « 22 /000 ». On les remplace par une espace normale.
 */
export function pdfSafeText(value: string) {
  return value.replace(/[    ]/g, " ");
}

/** Applique pdfSafeText à tout texte écrit dans ce document jsPDF. */
export function withPdfSafeText<T extends { text: (...args: any[]) => any }>(doc: T): T {
  const original = doc.text.bind(doc);
  (doc as any).text = (text: string | string[], ...rest: unknown[]) => original(Array.isArray(text) ? text.map(item => pdfSafeText(String(item))) : pdfSafeText(String(text)), ...rest);
  return doc;
}
