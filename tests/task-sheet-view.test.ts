/**
 * Tasks: the status box on the list and the Sheet view (We Care, 2026-12-31).
 * The choices match the task page's, and a sheet save is the task's own PATCH.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { checkCell, cleanValue, rowColumn, showValue, type SheetRow } from "@/lib/sheet/core";
import { SheetModel } from "@/lib/sheet/model";
import { saveRow } from "@/lib/sheet/save";
import { taskCells, taskSheetColumns } from "@/lib/sheet/tasks";
import { statusBody, statusBoxOf, workScopeOf, TASK_LIST_STATUS_FLAG, TASK_SHEET_FLAG } from "@/lib/tasks/status-choices";

const NEHA = "11111111-1111-4111-8111-111111111111";
const people = [{ id: NEHA, name: "Neha Shah", email: "n@x.in" }];
const task = (over: Record<string, unknown> = {}) => ({
  title: "Call the client", status: "open", type: "general", meta: {}, priority: "normal",
  dueAt: "2026-12-31T10:45:00Z", assigneeId: NEHA, description: "", ...over,
});
const money = (over: Record<string, unknown> = {}) => task({ type: "purchase", ...over });

const cols = (workStatusOn = true, clearDescription = true) =>
  taskSheetColumns({ rows: [], people, personName: () => "x", workStatusOn, clearDescription });
const col = (key: string) => cols().find((c) => c.key === key)!;
const row = (id: string, t = task()): SheetRow => ({
  id, href: `/dashboard/tasks/${id}`,
  cells: taskCells(t, "financial"),
  allow: { status: statusBoxOf(t, "financial").options.map((o) => o.value) },
});
const sheet = (rows: SheetRow[]) => new SheetModel(cols(), rows, "p1");
const set = (m: SheetModel, key: string, text: string, r = 0) => m.set([{ row: m.rows[r], col: m.cols.find((c) => c.key === key)!, text }]);
const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const sentBy = (send: ReturnType<typeof vi.fn>) => JSON.parse(send.mock.calls[0][1].body);

describe("the status choices are the task page's", () => {
  it("plain statuses for an ordinary task, work steps for a Financial one", () => {
    expect(statusBoxOf(task(), "financial").options.map((o) => o.label)).toEqual(["Open", "In Progress", "Blocked", "Completed", "Cancelled"]);
    expect(statusBoxOf(money(), "financial").options.map((o) => o.label)).toEqual(["Started", "In Process", "Link Sent", "Link Approved", "Link Not Approved", "Not Solved", "Rejected"]);
    expect(statusBoxOf(money({ status: "completed" }), "financial").value).toBe("completed");
    expect(statusBoxOf(money(), "none").options.map((o) => o.value)).toContain("blocked");
  });
  it("a step is sent as a step, with its reason", () => {
    expect(statusBody("in_progress")).toEqual({ status: "in_progress" });
    expect(statusBody("link_sent")).toEqual({ workStatus: "link_sent" });
    expect(statusBody("not_solved", " no reply ")).toEqual({ workStatus: "not_solved", workStatusReason: "no reply" });
  });
});

describe("the work steps on every task (taskAllWorkStatus)", () => {
  const ADDED = ["Started", "In Process", "Link Sent", "Link Approved", "Link Not Approved", "Not Solved"];
  const labels = (t: ReturnType<typeof task>) => statusBoxOf(t, "all").options.map((o) => o.label);

  it("needs the work status switch as well", () => {
    expect(workScopeOf({ taskAllWorkStatus: true })).toBe("none");
    expect(workScopeOf({ taskFinancialWorkStatus: true })).toBe("financial");
    expect(workScopeOf({ taskFinancialWorkStatus: true, taskAllWorkStatus: true })).toBe("all");
  });
  it("adds the six in place of Open, In Progress and Blocked, and leaves a Financial task's box alone", () => {
    expect(labels(task())).toEqual([...ADDED, "Completed", "Cancelled"]);
    expect(statusBoxOf(task(), "all").value).toBe("started");
    expect(labels(money())).toEqual(statusBoxOf(money(), "financial").options.map((o) => o.label));
  });
  it("reads a step only while the task's status is the step's own", () => {
    const value = (status: string, meta: Record<string, unknown>) => statusBoxOf(task({ status, meta }), "all").value;
    expect(value("in_progress", { workStatus: "link_sent" })).toBe("link_sent");
    expect(value("blocked", { workStatus: "link_sent" })).toBe("blocked");
    // In Progress is In Process here; Blocked shows only where it already stands.
    expect(value("in_progress", {})).toBe("in_process");
    expect(labels(task({ status: "blocked" }))).toContain("Blocked");
    expect(value("completed", { workStatus: "link_sent" })).toBe("completed");
    expect(value("in_progress", { workStatus: "", zohoStatus: "Link Sent" })).toBe("in_process");
    expect(value("in_progress", { zohoStatus: "Link Sent" })).toBe("link_sent");
  });
  it("takes the step off when a plain status is picked over it", () => {
    expect(statusBody("in_progress", undefined, "link_sent")).toEqual({ status: "in_progress", workStatus: null });
    expect(statusBody("blocked", undefined, "open")).toEqual({ status: "blocked" });
    expect(statusBody("link_sent", undefined, "open")).toEqual({ workStatus: "link_sent" });
  });
});

describe("a task as cells", () => {
  it("shows the India due time, and none for a date-only due", () => {
    expect(taskCells(task(), "financial")).toMatchObject({ dueDate: "2026-12-31", dueTime: "16:15", status: "open" });
    expect(taskCells(task({ dueAt: "2026-12-31T00:00:00Z" }), "financial")).toMatchObject({ dueDate: "2026-12-31", dueTime: "" });
    expect(showValue(col("dueTime"), "16:15")).toBe("4:15 PM");
  });
  it("reads a typed time and takes a long title", () => {
    expect(cleanValue(col("dueTime"), "4:30 pm")).toBe("16:30");
    expect(checkCell(col("dueTime"), "soon", "", {}, {})).toContain("Not a time");
    expect(checkCell(col("name"), "x".repeat(180), "a", {}, {})).toBe("");
  });
  it("refuses a status that is not one of the row's", () => {
    const m = sheet([row("t1")]);
    set(m, "status", "Link Sent");
    expect(m.errorOf(m.rows[0], col("status"))).toContain("not a choice");
    expect(rowColumn(m.rows[0], col("status")).options!.filter((o) => !o.hide).map((o) => o.value)).not.toContain("link_sent");
  });
  it("opens the reason only for a step that needs one, and asks for it", () => {
    const m = sheet([row("t1", money())]);
    const reason = col("reason");
    expect(m.lockOf(m.rows[0], reason)).toContain("A reason goes with");
    set(m, "status", "Rejected");
    expect(m.lockOf(m.rows[0], reason)).toBe("");
    expect(m.errorOf(m.rows[0], reason)).toBe("Give the reason");
    expect(m.canSave(m.rows[0])).toBe(false);
    set(m, "reason", "Client backed out");
    expect(m.canSave(m.rows[0])).toBe(true);
  });
});

describe("saving goes through the task's own PATCH", () => {
  it("sends the step, its reason and what the cells showed", async () => {
    const m = sheet([row("t1", money())]);
    set(m, "status", "Not Solved");
    set(m, "reason", "Bank rejected");
    const send = vi.fn(async () => reply(200, { status: "cancelled" }));
    expect(await saveRow(m, "tasks", m.rows[0], send as never)).toBe("saved");
    expect(send.mock.calls[0]).toMatchObject(["/api/tasks/t1", { method: "PATCH" }]);
    expect(sentBy(send)).toEqual({ workStatus: "not_solved", workStatusReason: "Bank rejected", expected: { status: "started", reason: "" } });
  });
  it("sends a due time with its date, comparing both", async () => {
    const m = sheet([row("t1")]);
    set(m, "dueTime", "5 pm");
    const send = vi.fn(async () => reply(200, {}));
    await saveRow(m, "tasks", m.rows[0], send as never);
    expect(sentBy(send)).toEqual({ dueAt: "2026-12-31T11:30:00.000Z", expected: { dueTime: "16:15", dueDate: "2026-12-31" } });
  });
  it("keeps the status when the task only goes for approval", async () => {
    const m = sheet([row("t1")]);
    set(m, "status", "Completed");
    const send = vi.fn(async () => reply(200, { status: "open", approvalStatus: "pending" }));
    expect(await saveRow(m, "tasks", m.rows[0], send as never)).toBe("approval");
    expect(m.rows[0].cells.status).toBe("open");
  });
});

describe("switched on for one firm", () => {
  it("both flags exist and are set for We Care only", () => {
    const flags = readFileSync("src/config/feature-flags.ts", "utf8");
    const migration = readFileSync("drizzle/migrations/0479_wecare_task_list_status_and_sheet.sql", "utf8");
    for (const key of [TASK_LIST_STATUS_FLAG, TASK_SHEET_FLAG]) {
      expect(flags).toContain(`key: "${key}"`);
      expect(migration).toContain(`"${key}": true`);
    }
    expect(migration).toContain("= '249212'");
  });
  it("the task save compares what the sheet showed", () => {
    const route = readFileSync("src/app/api/tasks/[id]/route.ts", "utf8");
    expect(route).toContain("findTaskSheetClash");
    expect(route).toContain("delete parse.data.expected");
  });
});
