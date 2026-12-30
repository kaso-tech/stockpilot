import { and, desc, eq, inArray } from "drizzle-orm";
import { paymentDueSchedules, saleSettings, staffContracts } from "../drizzle/schema";
import { allowanceEndDate, type AllowanceLimit } from "@shared/staffContracts";
import { companyScope } from "./companyScope";
import { materializePaymentDueOccurrences, removeFutureUnpaidOccurrences } from "./routers/paymentDues";

type Db = any;
type Member = { type: "user" | "agent"; id: number };

/** Dernier jour d'indemnité journalière fixé par le contrat en cours (ou terminé en dernier), null s'il n'y a pas de limite. */
export async function contractAllowanceEnd(db: Db, companyId: number | null, member: Member): Promise<string | null> {
  const enabled = (await db.select({ on: saleSettings.staffContractsEnabled }).from(saleSettings).where(companyScope(saleSettings.companyId, companyId)).limit(1))[0]?.on;
  if (!enabled) return null;
  const row = (await db.select().from(staffContracts).where(and(companyScope(staffContracts.companyId, companyId), eq(staffContracts.beneficiaryType, member.type), eq(staffContracts.beneficiaryId, member.id), inArray(staffContracts.status, ["active", "ended"]))).orderBy(desc(staffContracts.id)).limit(1))[0];
  if (!row) return null;
  const end = row.status === "ended" ? row.endedOn : row.endDate;
  const until = allowanceEndDate({ allowanceLimit: row.allowanceLimit as AllowanceLimit, allowanceDays: row.allowanceDays, startDate: row.startDate, endDate: end });
  // Contrat terminé : l'indemnité s'arrête au plus tard à la fin effective.
  if (row.status === "ended") return until && row.endedOn && until < row.endedOn ? until : row.endedOn;
  return until;
}

/**
 * Indemnité journalière versée chaque jour (« À payer ») : arrêtée au dernier jour prévu par le contrat. Les échéances
 * déjà payées restent ; celles d'après la fin, non payées, sont retirées. Sans limite, l'échéancier redevient ouvert.
 */
export async function applyContractAllowanceLimit(db: Db, companyId: number | null, member: Member) {
  const until = await contractAllowanceEnd(db, companyId, member);
  const schedules = await db.select().from(paymentDueSchedules).where(and(companyScope(paymentDueSchedules.companyId, companyId), eq(paymentDueSchedules.scheduleType, "food_allowance"), eq(paymentDueSchedules.recurrence, "daily"), eq(paymentDueSchedules.beneficiaryType, member.type), eq(paymentDueSchedules.beneficiaryId, member.id), eq(paymentDueSchedules.status, "active")));
  for (const schedule of schedules) {
    const endsAt = until ? new Date(`${until}T23:59:59.000Z`) : null;
    if ((schedule.endsAt?.getTime() ?? null) === (endsAt?.getTime() ?? null)) continue;
    await db.update(paymentDueSchedules).set({ endsAt }).where(eq(paymentDueSchedules.id, schedule.id));
    await removeFutureUnpaidOccurrences(db, schedule.id);
    await materializePaymentDueOccurrences(db, { ...schedule, endsAt });
  }
  return until;
}
