import { describe, expect, it } from "vitest";
import { isDarkScheduleHour, resolveTheme } from "./themeRules";

describe("règles de thème", () => {
  it("applique la plage sombre qui traverse minuit", () => {
    expect(isDarkScheduleHour(22, 19, 7)).toBe(true);
    expect(isDarkScheduleHour(6, 19, 7)).toBe(true);
    expect(isDarkScheduleHour(12, 19, 7)).toBe(false);
  });

  it("respecte les modes manuel, système et programmé", () => {
    expect(resolveTheme("manual", "light", true, 22, 19, 7)).toBe("light");
    expect(resolveTheme("system", "light", true, 12, 19, 7)).toBe("dark");
    expect(resolveTheme("schedule", "light", false, 22, 19, 7)).toBe("dark");
  });
});

import { initialThemePreference } from "./themeRules";
describe("initialThemePreference", () => {
  it("première ouverture : suit l'appareil", () => {
    expect(initialThemePreference({})).toEqual({ mode: "system", theme: "light", chosen: false });
  });
  it("l'ancien « sombre » enregistré d'office repasse en mode appareil", () => {
    expect(initialThemePreference({ theme: "dark", mode: "manual" })).toEqual({ mode: "system", theme: "light", chosen: false });
  });
  it("garde un vrai choix de l'utilisateur", () => {
    expect(initialThemePreference({ theme: "dark", mode: "manual", chosen: "1" })).toEqual({ mode: "manual", theme: "dark", chosen: true });
    expect(initialThemePreference({ theme: "light", mode: "manual" })).toEqual({ mode: "manual", theme: "light", chosen: true });
    expect(initialThemePreference({ theme: "dark", mode: "schedule" })).toEqual({ mode: "schedule", theme: "dark", chosen: true });
  });
});
