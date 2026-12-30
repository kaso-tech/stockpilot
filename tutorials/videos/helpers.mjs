/** Champ d'un formulaire repéré par le texte de son libellé (les libellés ne sont pas toujours reliés au champ). */
export const field = (scope, label) => scope.locator("label", { hasText: label }).first().locator("xpath=..").locator("input, textarea, button[role=combobox]").first();
export const dialog = page => page.getByRole("dialog").last();
