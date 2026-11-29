export type TreasuryAccount = "cash" | "mobile" | "bank";

/** Compte de trésorerie touché par un moyen de paiement (le crédit client n’est pas de l’argent encaissé). */
export function accountForMethod(method: string | null | undefined): TreasuryAccount | null {
  if (method === "cash") return "cash";
  if (method === "mobile_money") return "mobile";
  if (method === "card" || method === "bank_transfer") return "bank";
  return null;
}

export type ForecastItem = { date: Date; amountCents: number; label: string; kind: "receivable" | "sales_estimate" | "charge" | "payroll" | "supplier" | "purchase_order" };
export type ForecastBucket = { label: string; start: string; end: string; inflowCents: number; outflowCents: number; balanceCents: number };

const dayStart = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
const iso = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Prévision : solde de départ + entrées − sorties, par semaine (jusqu’à 3 mois) ou par mois (au-delà).
 * Les éléments en retard (date passée) sont comptés dès la première période. Renvoie aussi la première date
 * où le solde passe sous le seuil d’alerte (0 par défaut) et le solde le plus bas.
 */
export function buildTreasuryForecast(startBalanceCents: number, today: Date, months: number, items: ForecastItem[], alertThresholdCents = 0) {
  const start = dayStart(today);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, start.getUTCDate()));
  const weekly = months <= 3;
  const buckets: Array<ForecastBucket & { from: Date; to: Date }> = [];
  let cursor = new Date(start);
  while (cursor < end) {
    const next = weekly ? new Date(cursor.getTime() + 7 * 86_400_000) : new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
    const to = next < end ? next : end;
    const label = weekly ? `Semaine du ${cursor.toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" })}` : cursor.toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
    buckets.push({ label, start: iso(cursor), end: iso(new Date(to.getTime() - 86_400_000)), from: cursor, to, inflowCents: 0, outflowCents: 0, balanceCents: 0 });
    cursor = to;
  }
  const inRange = items.filter(item => item.amountCents !== 0 && dayStart(item.date) < end).map(item => ({ ...item, date: dayStart(item.date) < start ? start : dayStart(item.date) })).sort((a, b) => a.date.getTime() - b.date.getTime());
  for (const item of inRange) {
    const bucket = buckets.find(entry => item.date >= entry.from && item.date < entry.to) ?? buckets[0];
    if (!bucket) continue;
    if (item.amountCents > 0) bucket.inflowCents += item.amountCents; else bucket.outflowCents += -item.amountCents;
  }
  let balance = startBalanceCents;
  for (const bucket of buckets) { balance += bucket.inflowCents - bucket.outflowCents; bucket.balanceCents = balance; }
  // Jour par jour pour repérer précisément le passage sous le seuil.
  let running = startBalanceCents; let minBalance = startBalanceCents; let minDate = iso(start); let alertDate: string | null = running < alertThresholdCents ? iso(start) : null;
  for (const item of inRange) {
    running += item.amountCents;
    if (running < minBalance) { minBalance = running; minDate = iso(item.date); }
    if (alertDate === null && running < alertThresholdCents) alertDate = iso(item.date);
  }
  return {
    buckets: buckets.map(({ from: _from, to: _to, ...bucket }) => bucket),
    endBalanceCents: balance,
    totalInflowCents: buckets.reduce((sum, bucket) => sum + bucket.inflowCents, 0),
    totalOutflowCents: buckets.reduce((sum, bucket) => sum + bucket.outflowCents, 0),
    minBalanceCents: minBalance, minBalanceDate: minDate, alertDate,
  };
}
