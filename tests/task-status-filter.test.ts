/** We Care's Status filters offer the Status box's choices, and the SQL behind a step reads like the box. */
import { Client } from "pg";
import { describe, expect, it } from "vitest";
import { compileToSql } from "@/lib/filter/compiler";
import { statusBoxOf } from "@/lib/tasks/status-choices";
import { TASK_STATUS_FILTER_OPTIONS, TASK_STEP_VALUES, boardStatusLabel, taskStatusMatchSql } from "@/lib/tasks/status-filter";

const is = (op: "in" | "not_in", value: string[]) =>
  compileToSql({ type: "group", op: "AND", children: [{ type: "predicate", field: { kind: "attr", path: "status" }, op, value }] } as never, "task");

it("the board's columns say what the Status box says", () => {
  expect(["open", "in_progress", "blocked", "completed", "cancelled"].map(boardStatusLabel)).toEqual(["Started", "In Process", "Blocked", "Completed", "Cancelled"]);
});

describe("the filter's choices", () => {
  it("are the Status box's, with no Pending, Open, In Progress or Blocked", () => {
    expect(TASK_STATUS_FILTER_OPTIONS.map((o) => o.label)).toEqual(
      ["Started", "In Process", "Link Sent", "Link Approved", "Link Not Approved", "Not Solved", "Rejected", "Completed", "Cancelled"]);
  });

  it("leave a plain status as it was in the Advanced filter, and widen only for a step", () => {
    expect(is("in", ["open", "blocked"]).params).toEqual(["open", "blocked"]);
    expect(is("in", ["link_sent"]).sql).toContain("tk.meta");
    expect(is("not_in", ["link_sent"]).sql).toContain("NOT (");
  });

  it("write nothing of the caller's into the SQL", () => {
    expect(taskStatusMatchSql(["x'; DROP TABLE tasks; --"], "tasks")).toBe("FALSE");
    expect(taskStatusMatchSql(["open", "x'"], "tasks")).toBe("(tasks.status IN ('open'))");
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("a step, matched in the database", () => {
  it("finds exactly the tasks whose Status box reads it", async () => {
    const types = ["sip_registration", "financial", "multi_financial", "general", "address_change", null];
    const metas: Array<Record<string, unknown>> = [
      {}, { zohoType: " Financial " }, { workStatus: "" , zohoStatus: "Link Sent" }, { zohoStatus: " link sent " }, { workStatus: "nonsense" },
      ...TASK_STEP_VALUES.map((s) => ({ workStatus: s })), { zohoStatus: "Not Solved" },
    ];
    const rows = types.flatMap((type) => metas.flatMap((meta) => ["open", "in_progress", "blocked", "completed", "cancelled"].map((status) => ({ type, meta, status }))));
    const db = new Client({ connectionString: TEST_DB });
    await db.connect();
    try {
      for (const step of TASK_STEP_VALUES) {
        const found = await db.query(
          `SELECT id FROM jsonb_to_recordset($1::jsonb) AS tasks(id int, type text, status text, meta jsonb) WHERE ${taskStatusMatchSql([step], "tasks")} ORDER BY id`,
          [JSON.stringify(rows.map((r, id) => ({ id, ...r })))],
        );
        const want = rows.flatMap((r, id) => (statusBoxOf(r, "all").value === step ? [id] : []));
        expect(found.rows.map((r) => r.id), step).toEqual(want);
      }
    } finally {
      await db.end();
    }
  });
});
