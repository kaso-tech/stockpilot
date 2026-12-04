import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Écran tactile (téléphone, tablette) : on n’y place pas le curseur d’office, le clavier cacherait la fenêtre. */
export function isTouchDevice() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)").matches);
}
