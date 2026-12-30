/**
 * A due date with no time is stored at midnight UTC. Screens and alerts must never print that as
 * "5:30 am": they show the reminder set on the task, or the date alone.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dueLabel, dueWithReminder, isDateOnly, momentLabel, reminderBody } from "@/lib/tasks/due-label";
import { fmtIstDue } from "@/lib/dashboard/ops/fmt";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

// As the database returns them. 04:30 UTC is 10:00 am in India; 11:30 UTC is 5:00 pm.
const DATE_ONLY = "2026-12-04 00:00:00+00";
const TEN_AM = "2026-12-04T04:30:00.000Z";
const FIVE_PM = "2026-12-04T11:30:00.000Z";

describe("the words for a task's date and reminder", () => {
  it("knows a date picked without a time", () => {
    expect(isDateOnly(DATE_ONLY)).toBe(true);
    expect(isDateOnly(TEN_AM)).toBe(false);
    expect(isDateOnly(null)).toBe(false);
  });

  it("prints the date alone for it, and the time for a due that has one", () => {
    expect(dueLabel(DATE_ONLY)).toBe("4 Dec");
    expect(dueLabel(FIVE_PM)).toBe("4 Dec, 5:00 PM");
    expect(fmtIstDue(DATE_ONLY)).toBe("4 Dec 2026");
  });

  it("shows the reminder that was set", () => {
    expect(momentLabel(TEN_AM)).toBe("4 Dec, 10:00 AM");
    expect(reminderBody(DATE_ONLY, TEN_AM)).toBe("Reminder 4 Dec, 10:00 AM · Due 4 Dec.");
    expect(reminderBody(null, FIVE_PM)).toBe("Reminder 4 Dec, 5:00 PM.");
    expect(dueWithReminder(DATE_ONLY, FIVE_PM)).toBe("4 Dec (reminder 4 Dec, 5:00 PM)");
    expect(dueWithReminder(DATE_ONLY, null)).toBe("4 Dec");
  });

  it("never says 5:30", () => {
    const all = [dueLabel(DATE_ONLY), reminderBody(DATE_ONLY, TEN_AM), dueWithReminder(DATE_ONLY, null), fmtIstDue(DATE_ONLY)];
    expect(all.join(" ")).not.toContain("5:30");
  });
});

describe("wiring", () => {
  it("the alerts read the reminder and use these words", () => {
    const scan = read("src/workers/task-reminder-scanner.ts");
    expect(scan).toContain("body: reminderBody(r.due_at, r.remind_at)");
    expect(scan).toContain("dueWithReminder(r.due_at, r.remind_at)");
    expect(scan).not.toContain("toLocaleString");
  });

  it("the dashboard loads the reminder for Top actions and Upcoming 7 days", () => {
    const desk = read("src/lib/dashboard/my/desk.ts");
    expect(desk).toContain("tk.due_at AS due, tk.remind_at");
    expect(desk).toContain("i.id::text, tk.remind_at");
    expect(read("src/components/dashboards/desk/UpcomingWeek.tsx")).toContain("i.remindAt");
  });
});
