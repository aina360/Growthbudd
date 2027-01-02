/** Whose tasks the list opens on (lib/tasks/default-view; We Care 2027-01-02, migration 0495). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tasksHref as opsTasksHref } from "@/lib/dashboard/ops/window";
import { tasksHref } from "@/components/dashboards/system/links";
import { tasksView } from "@/lib/tasks/default-view";

const paramsOf = (href: string) => Object.fromEntries(new URL(href, "http://x").searchParams);

describe("the Tasks list", () => {
  it("opens on the viewer's own where the firm has the switch, on everyone's elsewhere", () => {
    expect(tasksView({}, true)).toBe("to_me");
    expect(tasksView({ tab: "overdue", q: "sip", priority: "high", flag: "recurring" }, true)).toBe("to_me");
    expect(tasksView({}, false)).toBe("");
  });
  it("what is picked wins", () => {
    for (const mine of [true, false]) {
      expect(tasksView({ view: "all" }, mine)).toBe("");
      expect(tasksView({ view: "by_me" }, mine)).toBe("by_me");
      expect(tasksView({ view: "assigned_to_me" }, mine)).toBe("to_me");
      expect(tasksView({ view: "to_me", assignee: "a" }, mine)).toBe("to_me");
      expect(tasksView({ view: "kanban" }, mine)).toBe("kanban");
    }
  });
  it("a link or filter about somebody else's work shows everyone's", () => {
    for (const p of [{ assignee: "a" }, { assigned_by: "a" }, { branch: "b" }, { approval: "mine" }, { flag: "escalated_to_me" }, { flag: "recurring,awaiting_my_reply" }, { investor: "i" }])
      expect(tasksView(p, true)).toBe("");
  });
  it("a dashboard's count opens on the tasks it counted", () => {
    const ctx = (kind: string) => ({ access: { kind }, scope: {} }) as unknown as Parameters<typeof tasksHref>[0];
    expect(tasksView(paramsOf(tasksHref(ctx("firm"), { tab: "overdue" })), true)).toBe("");
    expect(tasksView(paramsOf(tasksHref(ctx("self"), { tab: "overdue" })), true)).toBe("to_me");
    expect(tasksView(paramsOf(opsTasksHref({ due: "overdue" })), true)).toBe("");
  });
  it("is switched on for We Care alone by 0495", () => {
    const sql = readFileSync("drizzle/migrations/0495_wecare_tasks_open_on_mine.sql", "utf8");
    expect(sql).toContain("= '249212'");
    expect(sql).toContain('{"tasksDefaultMine": true}');
  });
});
