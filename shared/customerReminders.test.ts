import { describe, expect, it } from "vitest";
import { DEFAULT_STEPS, DEFAULT_TEMPLATES, normalizeSteps, reminderState, renderReminder } from "./customerReminders";

const base = { steps: DEFAULT_STEPS, minAmountCents: 0, doneOffsets: [] as number[] };

describe("relances clients", () => {
  it("choisit la dernière étape atteinte depuis l'échéance la plus ancienne", () => {
    const items = [{ owedCents: 5000, dueDate: "2026-12-10" }, { owedCents: 3000, dueDate: "2026-12-20" }];
    expect(reminderState({ ...base, today: "2026-12-06", items })).toMatchObject({ due: false, reason: "not_yet", nextOn: "2026-12-07" });
    expect(reminderState({ ...base, today: "2026-12-08", items })).toMatchObject({ due: true, step: { offsetDays: -3 }, owedCents: 8000 });
    expect(reminderState({ ...base, today: "2026-12-19", items })).toMatchObject({ due: true, step: { offsetDays: 7, tone: "firm" }, daysFromDue: 9, anchorDue: "2026-12-10" });
    expect(reminderState({ ...base, today: "2026-12-19", items, doneOffsets: [7] })).toMatchObject({ due: false, reason: "done", nextOn: "2026-12-25" });
    expect(reminderState({ ...base, today: "2026-12-19", items, doneOffsets: [15] })).toMatchObject({ due: false, reason: "done" });
    expect(reminderState({ ...base, today: "2026-12-19", items, doneOffsets: [0] })).toMatchObject({ due: true });
  });

  it("respecte pause, désactivation, minimum et promesse", () => {
    const items = [{ owedCents: 5000, dueDate: "2026-12-01" }];
    const today = "2026-12-20";
    expect(reminderState({ ...base, today, items, disabled: true })).toMatchObject({ due: false, reason: "disabled" });
    expect(reminderState({ ...base, today, items, minAmountCents: 10000 })).toMatchObject({ due: false, reason: "below_minimum" });
    expect(reminderState({ ...base, today, items, pausedUntil: "2026-12-22" })).toMatchObject({ due: false, reason: "paused", nextOn: "2026-12-23" });
    expect(reminderState({ ...base, today, items, openPromiseDate: "2026-12-20" })).toMatchObject({ due: false, reason: "promise" });
    expect(reminderState({ ...base, today, items, openPromiseDate: "2026-12-18", doneOffsets: [15] })).toMatchObject({ due: true, brokenPromise: true, step: { tone: "firm" } });
    expect(reminderState({ ...base, today, items: [] })).toMatchObject({ due: false, reason: "nothing_owed" });
  });

  it("nettoie le calendrier et prépare le message", () => {
    expect(normalizeSteps([{ offsetDays: 5, tone: "firm" }, { offsetDays: 5, tone: "final" }, { offsetDays: -2, tone: "friendly" }, { offsetDays: 3, tone: "x" }])).toEqual([{ offsetDays: -2, tone: "friendly" }, { offsetDays: 5, tone: "firm" }]);
    expect(normalizeSteps(null)).toEqual(DEFAULT_STEPS);
    const text = renderReminder(DEFAULT_TEMPLATES.firm, { customerName: "Komi", companyName: "Kaso", companyPhone: "70 00 00 00", today: "2026-12-20", money: cents => `${cents / 100} F`, items: [{ invoiceNumber: "FAC-2", owedCents: 300000, dueDate: "2026-12-15" }, { invoiceNumber: "FAC-1", owedCents: 500000, dueDate: "2026-12-05" }] });
    expect(text).toContain("Bonjour Komi");
    expect(text).toContain("2 factures restent impayées, la plus ancienne depuis 15 jour(s)");
    expect(text.indexOf("FAC-1")).toBeLessThan(text.indexOf("FAC-2"));
    expect(text).toContain("Total dû : 8000 F");
    expect(text).toContain("Kaso 70 00 00 00");
  });
});
