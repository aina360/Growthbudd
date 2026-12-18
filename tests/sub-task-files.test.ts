import { describe, expect, it } from "vitest";
import { findSubTask, hasSubTask, mySubTaskIds } from "@/lib/tasks/sub-task-files";

const meta = {
  checklist: [
    { id: "a", text: "Collect PAN copy", done: false, assigneeId: "u1" },
    { id: "b", text: "Send form", done: false, assigneeId: "u2" },
    { id: "c", text: "Verify bank", done: true, assigneeId: "u1" },
  ],
};

describe("files on a sub-task", () => {
  it("knows which sub-tasks are a person's own", () => {
    expect(mySubTaskIds(meta, "u1")).toEqual(["a", "c"]);
    expect(mySubTaskIds(meta, "u3")).toEqual([]);
    expect(hasSubTask(meta, "u2")).toBe(true);
  });

  it("finds a sub-task that is still on the task, and nothing for one removed", () => {
    expect(findSubTask(meta, "b")?.text).toBe("Send form");
    expect(findSubTask(meta, "gone")).toBeNull();
    expect(findSubTask({}, "a")).toBeNull();
  });
});
