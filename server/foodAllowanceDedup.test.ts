import { describe, expect, it } from "vitest";
import { pickScheduleToKeep } from "./routers/paymentDues";

describe("pickScheduleToKeep (une seule prime par membre)", () => {
  const rows = [{ id: 3, recurrence: "daily" }, { id: 8, recurrence: "weekly" }, { id: 5, recurrence: "daily" }];
  it("garde l’échéancier modifié quand il est indiqué", () => { expect(pickScheduleToKeep(rows, "weekly", 3)?.id).toBe(3); });
  it("sinon le plus récent du même rythme", () => { expect(pickScheduleToKeep(rows, "daily")?.id).toBe(5); });
  it("sinon le plus récent tout court", () => { expect(pickScheduleToKeep(rows, "monthly")?.id).toBe(8); });
  it("rien à garder sans échéancier", () => { expect(pickScheduleToKeep([], "daily")).toBeUndefined(); });
});
