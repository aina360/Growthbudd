/** Investment Options tasks, 2026-12-26: own sub-task, no automatic sub-tasks, Type of task, Task MIS. */
import { describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { isStepOnly, mergeOwnSteps, newlyDone, openStepsOf, withStatus } from "@/lib/tasks/own-step";
import { withoutRequestSteps } from "@/lib/tasks/manual-sub-tasks";
import { checklistForLines } from "@/lib/tasks/request-lines";
import { MULTI_EQUITY, MULTI_FINANCIAL, MULTI_SERVICE, REQUEST_TYPE_BY_KEY, categoryOfType } from "@/lib/tasks/request-types";
import { TASK_CATEGORY_NAME, taskCategorySql } from "@/lib/tasks/category-sql";
import { misLines, misTables, monthName, monthRows, onTimePct, parseCategory, type MisRow } from "@/lib/reports/task-mis-core";
import { taskCatalog } from "@/lib/filter/catalog";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";
import { decodeAdvancedFilter, encodeAdvancedFilter } from "@/lib/filter/url-ast";
import { FEATURE_FLAGS } from "@/config/feature-flags";
import { readFileSync } from "node:fs";
import { onThreadByStep } from "@/lib/tasks/own-step-server";

const firm = vi.hoisted(() => ({ flags: {} as Record<string, boolean> }));
vi.mock("@/lib/auth/license", () => ({ loadTenantLicense: async () => ({ featureFlags: firm.flags }) }));

const ME = "11111111-1111-4111-8111-111111111111";
const HER = "22222222-2222-4222-8222-222222222222";
const step = (id: string, assigneeId: string | null, over: object = {}) => ({ id, text: id, done: false, assigneeId, ...over }) as any;

describe("a sub-task given to someone", () => {
  const meta = { checklist: [step("a", ME), step("b", HER), step("c", ME, { done: true, status: "completed" })] };
  it("is theirs; the task is not", () => {
    expect(openStepsOf(meta, ME).map((c) => c.id)).toEqual(["a"]);
    const t = { meta, assigneeId: HER, createdById: HER };
    expect(isStepOnly(t, ME)).toBe(true);
    expect(isStepOnly({ ...t, createdById: ME }, ME)).toBe(false);
    expect(isStepOnly({ ...t, assigneeId: ME }, ME)).toBe(false);
    expect(isStepOnly({ ...t, meta: {} }, ME)).toBe(false);
  });
  it("lets them change only their own, on top of the list as it stands", () => {
    const now = meta.checklist;
    const sent = [withStatus(now[0], true, "2026-12-26T10:00:00Z"), withStatus(now[1], true, "x"), step("new", ME)];
    const merged = mergeOwnSteps(now, sent, ME);
    expect(merged.map((c) => [c.id, c.done])).toEqual([["a", true], ["b", false], ["c", true]]);
    expect(newlyDone(now, merged).map((c) => c.id)).toEqual(["a"]);
  });
});

it("lets the person with a sub-task into the comments, only where the firm has the switch", async () => {
  const session = { tenantId: "t", userId: ME, roles: ["rm"] };
  const mine = { checklist: [step("a", ME, { done: true, status: "completed" })] };
  firm.flags = {};
  expect(await onThreadByStep(session, mine)).toBe(false);
  firm.flags = { subTaskOwnStep: true };
  expect(await onThreadByStep(session, mine)).toBe(true);
  expect(await onThreadByStep(session, { checklist: [step("b", HER)] })).toBe(false);
  expect(await onThreadByStep(session, null)).toBe(false);
});

describe("no automatic sub-tasks", () => {
  it("drops what the phone app filled in and keeps what somebody wrote, gave out or dated", () => {
    const lines = [{ requestKey: "purchase" }];
    const auto = checklistForLines(lines).map((text) => ({ text }));
    expect(auto.length).toBeGreaterThan(0);
    const kept = [{ text: "Call the client" }, { text: auto[0].text, assigneeId: HER }, { text: auto[1].text, actionDate: "2026-12-30" }];
    expect(withoutRequestSteps([...auto, ...kept], lines)).toEqual(kept);
    const red = [{ requestKey: "redemption", mode: "online" as const }];
    expect(withoutRequestSteps(checklistForLines(red, { redemptionRoute: true }).map((text) => ({ text })), red)).toEqual([]);
  });
});

/** The CASE, read the way Postgres does: first branch whose list holds the value. */
function runCase(text: string, type: string): string {
  for (const m of text.matchAll(/WHEN t\.type IN \(([^)]*)\) THEN '([^']+)'/g)) if (m[1].split(", ").includes(`'${type}'`)) return m[2];
  return /ELSE '([^']+)'/.exec(text)![1];
}

describe("Type of task", () => {
  it("reads the same in the database as on the New task form, for every request", () => {
    const text = taskCategorySql("t.type");
    for (const type of [...Object.keys(REQUEST_TYPE_BY_KEY), "financial", "non_financial", MULTI_FINANCIAL, MULTI_SERVICE, MULTI_EQUITY, "follow_up", "custom"]) {
      expect([type, runCase(text, type)]).toEqual([type, TASK_CATEGORY_NAME[categoryOfType(type)]]);
    }
  });
  it("is offered in the Advanced filter only to a firm with the switch", async () => {
    expect(taskCatalog.fields.find((f) => f.key === "task_category")).toMatchObject({ label: "Type of task", firmOnly: true });
    const tx = { execute: async (q: any) => ({ rows: /current_setting/.test(new PgDialect().sqlToQuery(q).sql) ? [{ v: "" }] : [] }) };
    const on = await loadAdvancedFilterOptions(tx, "task", "tasks", sql`TRUE`);
    expect(on.task_category.map((o) => o.label)).toEqual(["Financial", "Non-financial", "Insurance", "General"]);
    const off = await loadAdvancedFilterOptions(tx, "task", "tasks", sql`TRUE`, ["task_category"]);
    expect(off.task_category).toBeUndefined();
  });
  it("travels in the report's links", () => {
    const g: any = { type: "group", op: "AND", children: [{ type: "predicate", field: { kind: "attr", path: "task_category" }, op: "in", value: ["Financial"] }] };
    expect(decodeAdvancedFilter(encodeAdvancedFilter(g))).toMatchObject(g);
  });
});

describe("Task MIS", () => {
  const r = (over: Partial<MisRow>): MisRow => ({ dim: "total", id: null, name: null, received: 0, completed: 0, with_due: 0, on_time: 0, days: null, open: 0, overdue: 0, amount: 0, ...over });
  it("has no percentage when nothing finished had a due date", () => {
    expect(onTimePct(r({}))).toBeNull();
    expect(onTimePct(r({ with_due: 3, on_time: 2 }))).toBe(66.7);
  });
  it("names the rows and hides tables with nothing to compare", () => {
    const rows = [
      r({ dim: "type", id: "General", name: "General", received: 9 }), r({ dim: "type", id: "Financial", name: "Financial", received: 2 }),
      r({ dim: "request", id: "purchase", received: 2, amount: 5000, days: 1.26 }),
      r({ dim: "person", received: 1 }), r({ dim: "branch", id: "b1", name: "HQ", received: 1 }), r({ dim: "platform", received: 2 }),
    ];
    expect(misLines(rows, "type").map((l) => l.name)).toEqual(["Financial", "General"]);
    expect(misLines(rows, "request")[0]).toMatchObject({ name: REQUEST_TYPE_BY_KEY.purchase.label, days: 1.3, amount: 5000 });
    expect(misLines(rows, "person")[0].name).toBe("Unassigned");
    expect(misTables(rows).map((t) => t.key)).toEqual(["type", "request", "person"]);
    expect(misTables([...rows, r({ dim: "branch", id: "b2", name: "B2" }), r({ dim: "platform", id: "NSE", name: "NSE" })]).map((t) => t.key)).toEqual(["type", "request", "person", "branch", "platform"]);
  });
  it("lists twelve months, empty ones as zero", () => {
    const m = monthRows([{ month: "2026-03", received: 4, completed: 1, amount: 10 }], "2026-12");
    expect([m.length, m[0].month, m[11].month, m[2].received, m[3].received]).toEqual([12, "2026-01", "2026-12", 4, 0]);
    expect(monthName("2026-03")).toBe("Mar 2026");
    expect(monthRows([], "2026-02")[0].month).toBe("2025-03");
  });
  it("reads the type from the link", () => {
    expect([parseCategory("financial"), parseCategory("x"), parseCategory(undefined)]).toEqual(["financial", null, null]);
  });
});

it("every switch migration 0419 turns on is a known flag, on for one firm", () => {
  const text = readFileSync("drizzle/migrations/0419_io_tasks_and_entries_2026_12_26.sql", "utf8");
  const on = Object.keys(JSON.parse(/'(\{"rtaEntryCheck.*?\})'/.exec(text)![1]));
  const known = new Set(FEATURE_FLAGS.map((f) => f.key));
  expect(on.filter((k) => !known.has(k))).toEqual([]);
  expect(on).toHaveLength(7);
  expect(text.match(/WHERE s\.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'/g)).toHaveLength(1);
});
