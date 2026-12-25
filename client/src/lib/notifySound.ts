/** Petit signal sonore (et vibration sur téléphone) pour les événements du circuit vendeur → caisse. */
let audioContext: AudioContext | null = null;

export function playAlert(kind: "info" | "success" | "warning" = "info") {
  try {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.(kind === "warning" ? [120, 60, 120] : 120);
    const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) return;
    audioContext ??= new Context();
    // Navigateurs : le son reste bloqué tant que la page n'a pas été touchée ; on relance le contexte audio.
    if (audioContext.state === "suspended") void audioContext.resume().catch(() => undefined);
    const notes = kind === "success" ? [660, 880] : kind === "warning" ? [520, 390] : [740];
    notes.forEach((frequency, index) => {
      const oscillator = audioContext!.createOscillator();
      const gain = audioContext!.createGain();
      const start = audioContext!.currentTime + index * 0.16;
      oscillator.frequency.value = frequency;
      oscillator.type = "sine";
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);
      oscillator.connect(gain).connect(audioContext!.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.15);
    });
  } catch { /* son indisponible : la notification visuelle suffit */ }
}

/** Numéro court affiché : 001, 012. */
export function formatQueueNumber(value: number | null | undefined) {
  return value ? String(value).padStart(3, "0") : "—";
}

/** Alertes de l'appareil (barre de notifications) : utiles quand StockPilot est réduit ou dans un autre onglet. */
export function deviceAlertsSupported() {
  return typeof window !== "undefined" && "Notification" in window;
}
export function deviceAlertsEnabled() {
  return deviceAlertsSupported() && Notification.permission === "granted";
}
export async function enableDeviceAlerts() {
  if (!deviceAlertsSupported()) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  return (await Notification.requestPermission()) === "granted";
}
/** Affiche une alerte de l'appareil seulement si la page n'est pas sous les yeux de l'utilisateur. */
export function notifyDevice(title: string, body?: string, tag?: string) {
  try {
    if (!deviceAlertsEnabled() || document.visibilityState === "visible") return;
    const notification = new Notification(title, { body, tag, icon: "/favicon.ico" });
    notification.onclick = () => { window.focus(); notification.close(); };
  } catch { /* certains navigateurs mobiles exigent un service worker : le son et la vibration restent */ }
}
