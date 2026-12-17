/**
 * Daily task report (Investment Options, 2026-12-17): which day and which figures, who may
 * download it, that the morning email goes only to the address the firm has on file, and that
 * no other firm sees any of it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  flags: {} as Record<string, unknown>,
  roles: ["owner"] as string[],
  permissions: null as string[] | null,
  setting: null as null | { to?: string; sentFor?: string },
  mailOk: true,
  mails: [] as Array<{ to: string; subject: string; attachments?: Array<{ filename: string }> }>,
  writes: 0,
}));

vi.mock("@/lib/auth/session", () => ({
  requireSession: async () => ({
    userId: "11111111-1111-4111-8111-111111111111",
    tenantId: "22222222-2222-4222-8222-222222222222",
    roles: state.roles,
    permissions: state.permissions,
    email: "x@t.in",
    name: "X",
  }),
}));
vi.mock("@/lib/auth/license", () => ({
  loadTenantLicense: async () => ({ featureFlags: state.flags, isRestricted: false }),
  assertActiveLicense: async () => {},
}));
// The morning send's three statements on the firm's setting row, and nothing else.
vi.mock("@/db/client", () => ({
  withTenant: async (_t: string, fn: (tx: unknown) => unknown) =>
    fn({
      execute: async () => {
        state.writes++;
        return { rows: [{ v: state.setting }] };
      },
      insert: () => ({ values: async () => {} }),
    }),
  withSystem: async () => [],
}));
vi.mock("@/lib/tasks/daily-report/build", () => ({
  buildDailyReportPdf: async () => ({
    pdf: Buffer.from("pdf"),
    firmName: "Investment Options",
    report: { totalTasks: 0, sections: [], pendingTotal: { pending: 3, overdue: 1 } },
  }),
}));
vi.mock("@/lib/comms/system-email", () => ({
  sendSystemEmail: async (m: (typeof state.mails)[number]) => {
    state.mails.push(m);
    return state.mailOk ? { sent: true } : { sent: false, reason: "email_not_configured" };
  },
}));

import { NextRequest } from "next/server";
import { FEATURE_FLAGS } from "@/config/feature-flags";
import { can } from "@/lib/auth/rbac";
import { GET } from "@/app/api/tasks/daily-report/route";
import {
  DAILY_TASK_REPORT_CAP, DAILY_TASK_REPORT_FLAG, buildDailyReport, indiaDay, isReportDay, mayDownloadDailyReport,
  previousDay, statusOnDay, type ReportTaskRow,
} from "@/lib/tasks/daily-report/core";
import type { DailyReportData } from "@/lib/tasks/daily-report/load";
import { sendMorningReport } from "@/lib/tasks/daily-report/morning";
import { renderDailyReportPdf } from "@/lib/tasks/daily-report/render";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

const DAY = "2026-12-16";
const members = [
  { id: "a", name: "Asha", active: true },
  { id: "b", name: "Bhavin", active: true },
  { id: "gone", name: "Old Hand", active: false },
];
const task = (o: Partial<ReportTaskRow>): ReportTaskRow => ({
  id: Math.random().toString(36), title: "Task", assignedOn: DAY, dueOn: DAY, completedOn: null,
  status: "open", assigneeId: "a", createdById: "b", ...o,
});
const rows = [
  task({ title: "Done that day", status: "completed", completedOn: DAY }),
  task({ title: "Done later", status: "completed", completedOn: "2026-12-17" }),
  task({ title: "Still open", createdById: "a", assigneeId: "b" }),
  task({ title: "Nobody's", assigneeId: null, createdById: null }),
];
const pending = [
  { memberId: "b", pending: 7, overdue: 2, oldestDueOn: "2026-11-01" },
  { memberId: null, pending: 1, overdue: 0, oldestDueOn: null },
];

beforeEach(() => {
  state.flags = { [DAILY_TASK_REPORT_FLAG]: true };
  state.roles = ["owner"];
  state.permissions = null;
  state.setting = { to: "harshad@investmentoptions.in" };
  state.mailOk = true;
  state.mails = [];
  state.writes = 0;
});

describe("the day", () => {
  it("is India's, and yesterday is the day before it", () => {
    expect(indiaDay(new Date("2026-12-16T19:00:00Z"))).toBe("2026-12-17");
    expect(previousDay("2026-03-01")).toBe("2026-02-28");
  });

  it("must be a real date that has begun", () => {
    expect(isReportDay(DAY, "2026-12-17")).toBe(true);
    for (const bad of ["2026-12-18", "2026-02-30", "16-12-2026", "", null]) expect(isReportDay(bad, "2026-12-17")).toBe(false);
  });

  it("shows a task's status as it stood that day", () => {
    expect(statusOnDay({ status: "completed", completedOn: DAY }, DAY)).toEqual({ label: "Completed", completed: true });
    expect(statusOnDay({ status: "completed", completedOn: "2026-12-17" }, DAY)).toEqual({ label: "Pending (done 17 Dec)", completed: false });
    expect(statusOnDay({ status: "in_progress", completedOn: null }, DAY).label).toBe("In progress");
  });
});

describe("the figures", () => {
  const r = buildDailyReport(DAY, rows, members, pending);

  it("lists the tasks under the person they are assigned to, unfinished first", () => {
    expect(r.sections.map((s) => s.name)).toEqual(["Asha", "Bhavin", "Unassigned"]);
    expect(r.sections[0].lines.map((l) => [l.title, l.assignedBy, l.completed])).toEqual([
      ["Done later", "Bhavin", false],
      ["Done that day", "Bhavin", true],
    ]);
  });

  it("totals each member: assigned by them, to them, completed, pending", () => {
    expect(r.summary).toContainEqual({ name: "Asha", assignedBy: 1, assignedTo: 2, completed: 1, pending: 1 });
    expect(r.summary).toContainEqual({ name: "Bhavin", assignedBy: 2, assignedTo: 1, completed: 0, pending: 1 });
    // The columns add up to the day's tasks.
    expect(r.summaryTotal).toEqual({ name: "Total", assignedBy: 4, assignedTo: 4, completed: 1, pending: 3 });
    // Someone who has left and has nothing is not listed.
    expect(r.summary.some((s) => s.name.startsWith("Old Hand"))).toBe(false);
  });

  it("ends with everything still pending, whoever holds most first", () => {
    expect(r.pending[0]).toEqual({ name: "Bhavin", pending: 7, overdue: 2, oldestDueOn: "2026-11-01" });
    expect(r.pending).toContainEqual({ name: "Asha", pending: 0, overdue: 0, oldestDueOn: null });
    expect(r.pendingTotal).toEqual({ name: "Total", pending: 8, overdue: 2, oldestDueOn: "2026-11-01" });
  });
});

describe("the PDF", () => {
  const data = (tasks: ReportTaskRow[]): DailyReportData => ({
    report: buildDailyReport(DAY, tasks, members, pending),
    firm: { name: "Investment Options", arn: "ARN-1", logoUrl: null, primaryColor: null, secondaryColor: null },
  });
  const pages = async (d: DailyReportData) => (await PDFDocument.load(await renderDailyReportPdf(d))).getPageCount();

  it("is the day's tasks, then the summary page, then the pending page", async () => {
    expect(await pages(data(rows))).toBe(3);
    expect(await pages(data([]))).toBe(3);
  });

  it("carries a long day over pages, whatever is typed in a title", async () => {
    const many = Array.from({ length: 80 }, (_, i) =>
      task({ title: `${i} ₹5,000 SIP — ગુજરાતી 🙂\nsecond line ${"x".repeat(200)}` }),
    );
    expect(await pages(data(many))).toBeGreaterThan(4);
  });
});

describe("who may download it", () => {
  it("is an Owner / Admin of a firm with the switch", () => {
    expect(mayDownloadDailyReport({ flagOn: true, roles: ["owner"] })).toBe(true);
    expect(mayDownloadDailyReport({ flagOn: false, roles: ["owner"] })).toBe(false);
    expect(mayDownloadDailyReport({ flagOn: true, roles: ["branch_head", "ops"], permissions: [DAILY_TASK_REPORT_CAP] })).toBe(false);
  });

  it("can be taken away from an admin in the permissions manager", () => {
    expect(mayDownloadDailyReport({ flagOn: true, roles: ["owner"], permissions: ["task.view.all"] })).toBe(false);
    expect(mayDownloadDailyReport({ flagOn: true, roles: ["owner"], permissions: [DAILY_TASK_REPORT_CAP] })).toBe(true);
  });

  it("is no role's by default", () => {
    for (const role of ["rm", "ops", "back_office", "branch_head", "compliance", "team_member"]) {
      expect(can([role], DAILY_TASK_REPORT_CAP)).toBe(false);
    }
  });

  const get = (date: string) => GET(new NextRequest(`http://t/api/tasks/daily-report?date=${date}`));

  it("is enforced by the download route", async () => {
    state.flags = {};
    expect((await get(DAY)).status).toBe(404);
    state.flags = { [DAILY_TASK_REPORT_FLAG]: true };
    state.roles = ["ops"];
    expect((await get(DAY)).status).toBe(403);
    state.roles = ["owner"];
    expect((await get("2099-01-01")).status).toBe(400);
    const ok = await get(DAY);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-disposition")).toContain("daily-task-report-2026-12-16.pdf");
  });
});

describe("the morning email", () => {
  const morning = new Date("2026-12-17T02:45:00Z"); // 08:15 India

  it("goes at 8 to the address on file, with yesterday's PDF", async () => {
    expect(await sendMorningReport("t", morning)).toBe("sent");
    expect(state.mails).toHaveLength(1);
    expect(state.mails[0].to).toBe("harshad@investmentoptions.in");
    expect(state.mails[0].attachments?.[0].filename).toBe("daily-task-report-2026-12-16.pdf");
  });

  it("waits for the morning", async () => {
    expect(await sendMorningReport("t", new Date("2026-12-17T01:00:00Z"))).toBe("not_due");
    expect(await sendMorningReport("t", new Date("2026-12-17T09:00:00Z"))).toBe("not_due");
    expect(state.mails).toHaveLength(0);
  });

  it("sends nothing for a firm without the switch or without an address", async () => {
    state.flags = {};
    expect(await sendMorningReport("t", morning)).toBe("off");
    state.flags = { [DAILY_TASK_REPORT_FLAG]: true };
    state.setting = null;
    expect(await sendMorningReport("t", morning)).toBe("no_recipient");
    expect(state.mails).toHaveLength(0);
  });

  it("does not send a day twice", async () => {
    state.setting = { to: "harshad@investmentoptions.in", sentFor: "2026-12-16" };
    expect(await sendMorningReport("t", morning)).toBe("already_sent");
    expect(state.mails).toHaveLength(0);
  });

  it("gives the day back when the mail does not go, so it is tried again", async () => {
    state.mailOk = false;
    expect(await sendMorningReport("t", morning)).toBe("failed");
    expect(state.writes).toBe(3); // read, claim, give back
  });
});

describe("only Investment Options", () => {
  const sqlFile = read("drizzle/migrations/0374_io_daily_task_report.sql");

  it("is a firm switch that the migration turns on for that firm alone", () => {
    expect(FEATURE_FLAGS.find((f) => f.key === DAILY_TASK_REPORT_FLAG)?.type).toBe("boolean");
    expect(sqlFile.match(/[0-9a-f]{8}-[0-9a-f-]{27}/g)?.every((id) => id === "3a23335d-b507-4504-a215-b949785500c6")).toBe(true);
    expect(sqlFile).toContain('"to": "harshad@investmentoptions.in"');
  });

  it("writes the address nowhere in the application", () => {
    for (const f of ["core", "load", "build", "morning", "render", "access"]) {
      expect(read(`src/lib/tasks/daily-report/${f}.ts`)).not.toContain("harshad@");
    }
  });

  it("keeps the address when dashboard thresholds are saved", () => {
    expect(read("src/app/api/settings/dashboard-thresholds/route.ts")).toMatch(/KEPT_KEYS = \[[^\]]*"dailyTaskReport"/);
  });
});
