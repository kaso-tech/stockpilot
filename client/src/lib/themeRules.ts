export type Theme = "light" | "dark";
export type ThemeMode = "manual" | "system" | "schedule";

export function isDarkScheduleHour(hour: number, darkStartHour: number, lightStartHour: number) {
  if (darkStartHour === lightStartHour) return false;
  return darkStartHour < lightStartHour
    ? hour >= darkStartHour && hour < lightStartHour
    : hour >= darkStartHour || hour < lightStartHour;
}

export function resolveTheme(mode: ThemeMode, manualTheme: Theme, systemPrefersDark: boolean, hour: number, darkStartHour: number, lightStartHour: number): Theme {
  if (mode === "system") return systemPrefersDark ? "dark" : "light";
  if (mode === "schedule") return isDarkScheduleHour(hour, darkStartHour, lightStartHour) ? "dark" : "light";
  return manualTheme;
}

/**
 * Préférence de départ. Sans choix explicite de l'utilisateur, l'application suit le thème de l'appareil.
 * Les anciennes versions enregistraient d'office « sombre / manuel » (thème par défaut d'alors) : cette valeur
 * n'est donc pas un vrai choix et repasse en « système ». Un « clair » ou un mode système/horaire enregistré,
 * lui, ne pouvait venir que de l'utilisateur et est conservé.
 */
export function initialThemePreference(stored: { theme?: string | null; mode?: string | null; chosen?: string | null }): { mode: ThemeMode; theme: Theme; chosen: boolean } {
  const theme: Theme = stored.theme === "dark" ? "dark" : "light";
  const mode: ThemeMode = stored.mode === "system" || stored.mode === "schedule" ? stored.mode : "manual";
  if (stored.chosen === "1") return { mode, theme, chosen: true };
  if (mode !== "manual") return { mode, theme, chosen: true };
  if (stored.theme === "light") return { mode: "manual", theme: "light", chosen: true };
  return { mode: "system", theme: "light", chosen: false };
}
