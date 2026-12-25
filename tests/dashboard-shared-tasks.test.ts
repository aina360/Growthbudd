/**
 * A desk that counts collaborator tasks (Shah Financial): the SQL matches them,
 * and its links open the list that shows them.
 */
import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { myTasksHref, taskStaffMatch, type MyWindow } from "@/lib/dashboard/my/window";

const me = "11111111-1111-1111-1111-111111111111";
const desk = (sharedTasks?: boolean) => ({ scope: { kind: "rm", userId: me }, staff: [me], sharedTasks }) as unknown as MyWindow;
const text = (w: MyWindow, alias?: string) => new PgDialect().sqlToQuery(taskStaffMatch(w, alias)).sql;

describe("which tasks count on a desk", () => {
  it("counts only the assignee without the switch", () => {
    expect(text(desk())).not.toContain("collaborator_ids");
    expect(myTasksHref(desk(), "due=overdue")).toBe(`/dashboard/tasks?assignee=${me}&due=overdue`);
  });

  it("counts collaborator tasks too with it, naming the right table", () => {
    expect(text(desk(true))).toContain("tasks.collaborator_ids ?");
    expect(text(desk(true), "tk")).toContain("tk.collaborator_ids ?");
    expect(myTasksHref(desk(true))).toBe("/dashboard/tasks?view=assigned_to_me");
  });

  it("never widens a branch book", () => {
    const branch = { scope: { kind: "branch", branchId: me }, staff: [me], sharedTasks: true } as unknown as MyWindow;
    expect(text(branch)).not.toContain("collaborator_ids");
  });
});
