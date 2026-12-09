/**
 * Desktop alerts (lib/notifications/desktop-alerts.ts): which notifications
 * alert, and the per-day key of the birthday reminder.
 */
import { describe, expect, it } from "vitest";
import { alertKey, pickNewAlerts, type AlertableNotification } from "@/lib/notifications/desktop-alerts";

const n = (id: string, extra: Partial<AlertableNotification> = {}): AlertableNotification => ({
  id,
  kind: "task.assigned",
  title: `N ${id}`,
  severity: "info",
  readAt: null,
  createdAt: "2026-11-20T05:00:00.000Z",
  ...extra,
});

describe("desktop alerts", () => {
  it("alerts only unread notifications this device has not alerted yet", () => {
    const items = [n("a"), n("b"), n("c", { readAt: "2026-11-20T06:00:00.000Z" })];
    expect(pickNewAlerts(items, ["a"]).map((x) => x.id)).toEqual(["b"]);
  });

  it("keys the daily birthday reminder by date, so it alerts once each day", () => {
    const today = n("birthday-today", { kind: "birthday_today", createdAt: "2026-11-20T00:00:00.000Z" });
    const tomorrow = n("birthday-today", { kind: "birthday_today", createdAt: "2026-11-21T00:00:00.000Z" });
    expect(alertKey(today)).not.toEqual(alertKey(tomorrow));
    expect(pickNewAlerts([tomorrow], [alertKey(today)])).toHaveLength(1);
    expect(alertKey(n("x"))).toBe("x");
  });
});
