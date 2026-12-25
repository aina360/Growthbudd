import { describe, expect, it } from "vitest";
import { carriedDue, carriedTaskId, subTasksToCarry } from "@/lib/tasks/carry-sub-tasks";

const item = (id: string, over: Record<string, unknown> = {}) => ({ id, text: id, done: false, assigneeId: "u1", ...over });

describe("which sub-tasks become tasks", () => {
  it("takes those still open and assigned to someone", () => {
    const meta = {
      checklist: [
        item("open"),
        item("parked", { status: "assigned_to_other" }),
        item("working", { status: "in_progress" }),
        item("done", { status: "completed", done: true }),
        item("legacy-done", { done: true }),
        item("nobody", { assigneeId: null }),
        item("moved", { movedToTaskId: "t2" }),
      ],
    };
    expect(subTasksToCarry(meta).map((c) => c.id)).toEqual(["open", "parked", "working"]);
    expect(subTasksToCarry(null)).toEqual([]);
  });

  it("gives one sub-task the same task id every time", () => {
    expect(carriedTaskId("t", "a")).toBe(carriedTaskId("t", "a"));
    expect(carriedTaskId("t", "a")).not.toBe(carriedTaskId("t", "b"));
  });
});

describe("the new task's due date", () => {
  const now = new Date("2026-12-25T06:00:00Z"); // 25 Dec, late morning in India
  const later = new Date("2026-12-30T00:00:00Z");

  it("is the sub-task's action date when that has not passed", () => {
    expect(carriedDue("2026-12-27", later, now).toISOString()).toBe("2026-12-27T00:00:00.000Z");
    expect(carriedDue("2026-12-25", later, now).toISOString()).toBe("2026-12-25T00:00:00.000Z");
  });

  it("else the main task's due date, else today — never a past one", () => {
    expect(carriedDue("2026-12-01", later, now)).toEqual(later);
    expect(carriedDue(null, new Date("2026-12-10T00:00:00Z"), now).toISOString()).toBe("2026-12-25T00:00:00.000Z");
    expect(carriedDue(undefined, null, now).toISOString()).toBe("2026-12-25T00:00:00.000Z");
  });
});
