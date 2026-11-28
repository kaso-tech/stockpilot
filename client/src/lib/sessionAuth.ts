import { COOKIE_NAME } from "@shared/const";

/** Extrait sans exécuter ni interpréter de contenu contrôlé par l’utilisateur. */
export function extractSessionToken(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value) return null;
  for (const cookieName of [COOKIE_NAME, "manus_session"]) {
    const pair = value.split(";").find(part => part.trim().startsWith(`${cookieName}=`));
    const token = pair?.trim().slice(cookieName.length + 1).trim();
    if (token) return token;
  }
  return value.split(";").length === 1 && value.split(".").length === 3 ? value : null;
}

/** Jeton de session transmis en en-tête quand le navigateur bloque le cookie (navigation privée, WebView, aperçu). */
export function sessionAuthHeaders(): Record<string, string> {
  try {
    const token = extractSessionToken(sessionStorage.getItem("manus-cookie"));
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}
