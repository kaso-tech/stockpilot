import { describe, expect, it } from "vitest";
import { sortNotifications, type AppNotification } from "./notificationRules";

const n = (key: string, tone: AppNotification["tone"], at: string): AppNotification => ({ key, kind: "stock", title: key, detail: "", tone, path: "/", at });

describe("notifications", () => {
  it("met les urgentes en tête, puis les plus récentes, sans doublon", () => {
    const sorted = sortNotifications([n("info", "violet", "2026-12-25T10:00:00Z"), n("vieille", "rose", "2026-12-20T10:00:00Z"), n("recente", "rose", "2026-12-25T09:00:00Z"), n("surveiller", "amber", "2026-12-25T11:00:00Z"), n("recente", "rose", "2026-12-25T09:00:00Z")]);
    expect(sorted.map(item => item.key)).toEqual(["recente", "vieille", "surveiller", "info"]);
  });
});
