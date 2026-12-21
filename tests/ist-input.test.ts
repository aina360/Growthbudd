import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  addDaysInput, dueToInput, formatIstDateTime, fromIstInput, istDayInput, istNowInput, istToday, toIstInput,
} from "@/lib/dates/ist-input";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("India date-time picker helpers", () => {
  it("turns an instant into the India clock and back", () => {
    expect(toIstInput("2026-12-18T04:30:00.000Z")).toBe("2026-12-18T10:00");
    expect(fromIstInput("2026-12-18T10:00")).toBe("2026-12-18T04:30:00.000Z");
    expect(fromIstInput(toIstInput("2026-12-18T20:45:00.000Z"))).toBe("2026-12-18T20:45:00.000Z");
  });

  it("reads a bare day as 10:00 India, and junk as nothing", () => {
    expect(fromIstInput("2026-12-18")).toBe("2026-12-18T04:30:00.000Z");
    expect(fromIstInput("")).toBeNull();
    expect(fromIstInput("tomorrow")).toBeNull();
    expect(toIstInput(null)).toBe("");
  });

  it("shows a date-only due (midnight UTC) as 10:00 that day, and a timed one as it is", () => {
    expect(dueToInput("2026-12-18T00:00:00.000Z")).toBe("2026-12-18T10:00");
    expect(dueToInput("2026-12-18T09:15:00.000Z")).toBe("2026-12-18T14:45");
  });

  it("works out today, now and days ahead on the India clock", () => {
    const now = new Date("2026-12-18T19:00:00.000Z"); // 12:30 am on the 19th in India
    expect(istToday(now)).toBe("2026-12-19");
    expect(istNowInput(now)).toBe("2026-12-19T00:30");
    expect(istDayInput(3, "10:00", now)).toBe("2026-12-22T10:00");
    expect(addDaysInput("2026-12-30T15:15", 3)).toBe("2027-01-02T15:15");
  });

  it("prints a moment in plain words", () => {
    expect(formatIstDateTime("2026-12-18T04:30:00.000Z")).toBe("18 Dec 2026, 10:00 am");
    expect(formatIstDateTime(null)).toBe("—");
  });
});

describe("Task and service request date-time wiring", () => {
  it("has a migration for tasks.entry_at and service_requests.received_at", () => {
    const sql = read("drizzle/migrations/0376_task_entry_time_sr_received_at.sql");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS entry_at timestamptz");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS received_at timestamptz");
    // the backfill must not flood every task's Timeline
    expect(sql).toMatch(/DISABLE TRIGGER tasks_record_history[\s\S]*UPDATE tasks[\s\S]*ENABLE TRIGGER tasks_record_history/);
  });

  it("the task history tracks entry_at, not only the old entry_date", () => {
    const sql = read("drizzle/migrations/0376_task_entry_time_sr_received_at.sql");
    expect(sql).toContain("'entry_at'");
    expect(read("src/lib/tasks/history-format.ts")).toContain("entry_at");
  });

  it("both task forms use the date-time field for entry, due and SLA", () => {
    for (const p of ["src/app/dashboard/tasks/new/page.tsx", "src/app/dashboard/tasks/TaskDetailDrawer.tsx"]) {
      expect(read(p)).toContain("DateTimeField");
    }
    // JSX writes the ampersand as &amp; — both render "SLA Due Date & Time".
    expect(read("src/app/dashboard/tasks/TaskDetailDrawer.tsx")).toMatch(/SLA Due Date (&|&amp;) Time/);
  });

  it("the Tasks list and its export filter entry, due and SLA by day and time", () => {
    for (const p of ["src/app/dashboard/tasks/page.tsx", "src/lib/export/modules/work.ts"]) {
      const src = read(p);
      expect(src).toContain("timeRangeCond");
      expect(src).toContain("tasks.entry_at");
      expect(src).toContain("tasks.sla_due_at");
    }
  });

  it("the Advanced filter has the new fields and binds a typed minute as India time", () => {
    const catalog = read("src/lib/filter/catalog.ts");
    expect(catalog).toContain('key: "entry_at"');
    expect(catalog).toContain('key: "received_at"');
    expect(read("src/lib/filter/compiler.ts")).toContain("+05:30");
    expect(read("src/components/filter/FilterBuilder.tsx")).toContain("DateTimeField");
  });

  it("a service request carries a received date-time through create, edit, list and export", () => {
    expect(read("src/app/api/service-requests/route.ts")).toContain("receivedAt");
    expect(read("src/app/api/service-requests/[id]/route.ts")).toContain("receivedAt");
    expect(read("src/lib/service-requests/open.ts")).toContain("receivedAt");
    expect(read("src/components/service-requests/NewServiceRequestForm.tsx")).toContain("Request received date");
    expect(read("src/components/service-requests/ServiceRequestDetailEditor.tsx")).toContain("Request received");
    expect(read("src/app/dashboard/service-requests/page.tsx")).toContain("received");
    expect(read("src/lib/export/modules/work.ts")).toContain("Request received on");
  });
});
