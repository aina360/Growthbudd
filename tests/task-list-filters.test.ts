/**
 * The Tasks list's Flags and date-time ranges: one rule for the web page, the
 * list API and its counts, so the phone lists the rows the web does.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PgDialect } from "drizzle-orm/pg-core";
import { TASK_FLAGS, taskFlagConds } from "@/lib/tasks/flag-filter";
import { taskTagConds } from "@/lib/tasks/tags-filter";
import { timeRangeCond } from "@/lib/filters/date-range";

const me = "11111111-1111-4111-8111-111111111111";
const text = (q: any) => new PgDialect().sqlToQuery(q);
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("task tags", () => {
  it("any of the chosen tags, by value; none chosen narrows nothing", () => {
    expect(taskTagConds(["", " "])).toEqual([]);
    const q = text(taskTagConds(["VIP", "it's"])[0]);
    expect(q.params).toEqual(["VIP", "it's"]);
    expect(q.sql).not.toContain("VIP");
  });
  it("the page, the list API and its counts share the rule", () => {
    for (const p of ["src/app/dashboard/tasks/page.tsx", "src/app/api/tasks/route.ts", "src/app/api/tasks/kpis/route.ts"]) expect(read(p), p).toContain("taskTagConds(");
  });
});

describe("task flags", () => {
  it("every flag narrows the list, together they all hold", () => {
    for (const f of TASK_FLAGS) expect(taskFlagConds([f], me), f).toHaveLength(1);
    expect(taskFlagConds([...TASK_FLAGS], me)).toHaveLength(TASK_FLAGS.length);
  });
  it("ignores words it does not know", () => {
    expect(taskFlagConds(["nope", ""], me)).toEqual([]);
  });
  it("binds the person, never writes them into the query", () => {
    for (const f of ["awaiting_my_reply", "escalated_to_me"]) {
      const q = text(taskFlagConds([f], me)[0]);
      expect(q.params).toContain(me);
      expect(q.sql).not.toContain(me);
    }
  });
});

describe("one rule everywhere", () => {
  const files = ["src/app/dashboard/tasks/page.tsx", "src/app/api/tasks/route.ts", "src/app/api/tasks/kpis/route.ts"];
  it.each(files)("%s uses the shared flags and time ranges", (f) => {
    const s = read(f);
    expect(s).toContain("taskFlagConds(");
    expect(s).toContain("timeRangeCond(");
  });
});

describe("due date and time range", () => {
  it("takes an India minute, both ends included", () => {
    const q = text(timeRangeCond({ due_from: "2026-12-30T10:00", due_to: "2026-12-30T17:30" }, "due", "tasks.due_at")!);
    expect(q.params).toEqual(["2026-12-30 10:00", "2026-12-30 17:30"]);
    expect(q.sql).toContain("1 minute");
  });
});
