import { deviceAlertsEnabled, deviceAlertsSupported, enableDeviceAlerts } from "@/lib/notifySound";
import { BellRing } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

/** Petit lien pour autoriser les alertes de l'appareil ; disparaît une fois accordées. */
export function DeviceAlertsButton({ label }: { label: string }) {
  const [enabled, setEnabled] = useState(() => deviceAlertsEnabled());
  if (!deviceAlertsSupported() || enabled) return null;
  const denied = Notification.permission === "denied";
  return <button type="button" onClick={async () => {
    if (denied) { toast.info("Les alertes sont bloquées pour ce site : autorisez les notifications dans les réglages du navigateur."); return; }
    const granted = await enableDeviceAlerts();
    setEnabled(granted);
    if (granted) toast.success("Alertes activées sur cet appareil."); else toast.info("Alertes non autorisées : le son et la vibration restent actifs.");
  }} className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"><BellRing className="h-3.5 w-3.5" />{label}</button>;
}
