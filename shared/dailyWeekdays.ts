/** Échéance journalière, jours personnalisés : 100 + masque (bit 0 = lundi … bit 6 = dimanche). 6 et 7 restent compris (anciens réglages). */
export const DAILY_MASK_OFFSET = 100;
export function dailyDueDayFromWeekdays(weekdays: number[]): number {
  const days = Array.from(new Set(weekdays.filter(day => day >= 1 && day <= 7)));
  if (!days.length || days.length === 7) return 7;
  return DAILY_MASK_OFFSET + days.reduce((mask, day) => mask | (1 << (day - 1)), 0);
}
/** Jours de la semaine (1 = lundi … 7 = dimanche) où tombe une échéance journalière. */
export function dailyWeekdays(dueDay?: number | null): number[] {
  if (dueDay === 6) return [1, 2, 3, 4, 5, 6];
  if (dueDay != null && dueDay > DAILY_MASK_OFFSET && dueDay < DAILY_MASK_OFFSET + 128) return [1, 2, 3, 4, 5, 6, 7].filter(day => (dueDay - DAILY_MASK_OFFSET) & (1 << (day - 1)));
  return [1, 2, 3, 4, 5, 6, 7];
}

const SHORT_DAYS = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
/** Libellé : « Chaque jour », « Chaque jour sauf dimanche », « lun., mer., ven. ». */
export function dailyWeekdaysLabel(dueDay?: number | null): string {
  const days = dailyWeekdays(dueDay);
  if (days.length === 7) return "Chaque jour";
  if (days.length === 6) return `Chaque jour sauf ${["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"][[1, 2, 3, 4, 5, 6, 7].find(day => !days.includes(day))! - 1]}`;
  if (days.length === 5 && !days.includes(6) && !days.includes(7)) return "Du lundi au vendredi";
  return days.map(day => SHORT_DAYS[day - 1]).join(", ");
}

/** Code de jours valide : une ancienne valeur hors codage (ex. 31) devient « chaque jour ». */
export function normalizeDailyDueDay(dueDay?: number | null): number {
  return dailyDueDayFromWeekdays(dailyWeekdays(dueDay));
}
