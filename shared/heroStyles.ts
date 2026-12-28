/** Couleur des grands blocs d'indicateurs (accueil, Mon dépôt, Mes gains), choisie par l'entreprise dans Apparence. */
export const HERO_STYLES = ["brand", "night", "terracotta", "emerald", "royal", "graphite", "light"] as const;
export type HeroStyle = (typeof HERO_STYLES)[number];
export const DEFAULT_HERO_STYLE: HeroStyle = "brand";

export const HERO_STYLE_LABELS: Record<HeroStyle, { label: string; detail: string }> = {
  brand: { label: "Couleur de l’entreprise", detail: "Vive, suit la couleur principale" },
  night: { label: "Nuit", detail: "Couleur de l’entreprise assombrie" },
  terracotta: { label: "Terre cuite", detail: "Brun-orangé chaud" },
  emerald: { label: "Vert émeraude", detail: "Argent et croissance" },
  royal: { label: "Bleu roi", detail: "Classique banque" },
  graphite: { label: "Graphite", detail: "Gris anthracite sobre" },
  light: { label: "Clair teinté", detail: "Fond léger, texte foncé" },
};

export function normalizeHeroStyle(value: unknown): HeroStyle {
  return typeof value === "string" && (HERO_STYLES as readonly string[]).includes(value) ? value as HeroStyle : DEFAULT_HERO_STYLE;
}

export type HeroPalette = { background: string; fg: string; up: string; down: string; warn: string; pill: string; dark: boolean };

const ON_DARK = { fg: "#ffffff", up: "#a3e86f", down: "#ffb4a8", warn: "#ffd27a", pill: "rgb(0 0 0 / 0.22)", dark: true } as const;
const ON_LIGHT = { fg: "var(--foreground)", up: "var(--success)", down: "var(--destructive)", warn: "var(--warning)", pill: "color-mix(in oklab, var(--foreground) 8%, transparent)", dark: false } as const;

/**
 * Fond et couleurs de texte du grand bloc. `primaryIsLight` : la couleur de l'entreprise est claire
 * (jaune, vert pâle…) ; avec le style « Couleur de l'entreprise », le texte passe alors en foncé.
 */
export function heroPalette(style: HeroStyle, primaryIsLight = false): HeroPalette {
  switch (style) {
    case "night": return { ...ON_DARK, background: "linear-gradient(120deg, color-mix(in oklab, var(--primary) 78%, black) 0%, color-mix(in oklab, var(--primary) 42%, black) 55%, color-mix(in oklab, var(--primary) 18%, black) 100%)" };
    case "terracotta": return { ...ON_DARK, background: "linear-gradient(120deg, #8a3412 0%, #5a1f0a 55%, #2a0d05 100%)" };
    case "emerald": return { ...ON_DARK, background: "linear-gradient(120deg, #0f7a4e 0%, #0a5c3b 55%, #063b26 100%)" };
    case "royal": return { ...ON_DARK, background: "linear-gradient(120deg, #2459c9 0%, #1a3f99 55%, #112a66 100%)" };
    case "graphite": return { ...ON_DARK, background: "linear-gradient(120deg, #3b3f47 0%, #2a2d33 55%, #1b1d21 100%)" };
    case "light": return { ...ON_LIGHT, background: "linear-gradient(120deg, color-mix(in oklab, var(--primary) 12%, var(--card)) 0%, color-mix(in oklab, var(--primary) 20%, var(--card)) 60%, color-mix(in oklab, var(--primary) 28%, var(--card)) 100%)" };
    default: return primaryIsLight
      ? { ...ON_LIGHT, fg: "#102030", up: "#14532d", down: "#7f1d1d", warn: "#7c2d12", pill: "rgb(0 0 0 / 0.08)", background: "linear-gradient(120deg, color-mix(in oklab, var(--primary) 90%, white) 0%, var(--primary) 55%, color-mix(in oklab, var(--primary) 85%, black) 100%)" }
      : { ...ON_DARK, background: "linear-gradient(120deg, var(--primary) 0%, color-mix(in oklab, var(--primary) 84%, black) 55%, color-mix(in oklab, var(--primary) 64%, black) 100%)" };
  }
}
