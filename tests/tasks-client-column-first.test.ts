/**
 * Tasks list → Client / Lead first, Task second (Shah Financial Services, 2026-12-18):
 * a per-firm switch, used by the list, and migration 0386 is for that firm only.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS, sanitizeFeatureFlagOverride } from "@/config/feature-flags";
import { TASK_CLIENT_COLUMN_FIRST_FLAG, clientColumnWidth } from "@/lib/tasks/client-column-first";
import { taskColumns } from "@/lib/list-columns/task-columns";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

describe("Client / Lead column first", () => {
  it("is a boolean flag a super admin can set for one firm", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === TASK_CLIENT_COLUMN_FIRST_FLAG && f.type === "boolean")).toBe(true);
    expect(sanitizeFeatureFlagOverride({ [TASK_CLIENT_COLUMN_FIRST_FLAG]: true })).toEqual({ [TASK_CLIENT_COLUMN_FIRST_FLAG]: true });
  });
  it("widens the column only when it leads", () => {
    expect(clientColumnWidth(true)).toBe("w-48");
    expect(clientColumnWidth(false)).toBe("w-32");
  });
  it("reaches the browser through the layout and orders the header and rows by it", () => {
    expect(read("src/app/dashboard/layout.tsx")).toContain("[TASK_CLIENT_COLUMN_FIRST_FLAG]");
    const list = read("src/app/dashboard/tasks/TaskList.tsx");
    expect(list).toContain("useFirmFlag(TASK_CLIENT_COLUMN_FIRST_FLAG)");
    // The page orders the columns by the switch, and the list draws header and rows in that order.
    expect(read("src/app/dashboard/tasks/page.tsx")).toContain("taskColumns({ clientFirst, showPan, statusColumn })");
    expect(list.match(/columns\.map\(/g)?.length).toBe(2);
    expect(taskColumns({ clientFirst: true, showPan: true }).slice(0, 3).map((c) => c.key)).toEqual(["client", "pan", "title"]);
    expect(taskColumns({ clientFirst: false, showPan: false }).slice(0, 2).map((c) => c.key)).toEqual(["title", "client"]);
  });
  it("is switched on by migration 0386 for ARN-173086 only", () => {
    const sql = read("drizzle/migrations/0386_shah_task_client_column_first.sql");
    expect(sql).toContain("= '173086'");
    expect(sql).toContain('"taskClientColumnFirst": true');
    expect(sql.match(/= '\d{6}'/g)).toHaveLength(1);
  });
});
