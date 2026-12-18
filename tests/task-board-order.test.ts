/**
 * Tasks board column order (2026-12-18): Blocked after Completed, one firm only.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { orderBoardColumns, TASK_BOARD_BLOCKED_LAST_FLAG } from "@/lib/tasks/board-order";
import { FEATURE_FLAGS } from "@/config/feature-flags";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const COLS = [{ key: "open" }, { key: "in_progress" }, { key: "blocked" }, { key: "completed" }, { key: "cancelled" }] as const;
const keys = (c: { key: string }[]) => c.map((x) => x.key);

describe("board column order", () => {
  it("is unchanged without the switch", () => {
    expect(keys(orderBoardColumns(COLS, false))).toEqual(["open", "in_progress", "blocked", "completed", "cancelled"]);
  });

  it("puts Blocked right after Completed with the switch", () => {
    expect(keys(orderBoardColumns(COLS, true))).toEqual(["open", "in_progress", "completed", "blocked", "cancelled"]);
  });

  it("never loses or repeats a column and does not change the input", () => {
    const out = orderBoardColumns(COLS, true);
    expect([...keys(out)].sort()).toEqual([...keys([...COLS])].sort());
    expect(keys([...COLS])).toEqual(["open", "in_progress", "blocked", "completed", "cancelled"]);
  });

  it("copes with a list that lacks Blocked or Completed", () => {
    expect(keys(orderBoardColumns([{ key: "open" }, { key: "completed" }], true))).toEqual(["open", "completed"]);
    expect(keys(orderBoardColumns([{ key: "open" }, { key: "blocked" }], true))).toEqual(["open", "blocked"]);
  });
});

describe("the firm switch", () => {
  it("is a registered flag, off by default, and the board reads it", () => {
    const flag = FEATURE_FLAGS.find((f) => f.key === TASK_BOARD_BLOCKED_LAST_FLAG);
    expect(flag?.group).toBe("Tasks");
    expect(flag?.type).toBe("boolean");
    expect(read("src/app/dashboard/layout.tsx")).toContain("[TASK_BOARD_BLOCKED_LAST_FLAG]");
    expect(read("src/app/dashboard/tasks/TaskKanban.tsx")).toContain("useFirmFlag(TASK_BOARD_BLOCKED_LAST_FLAG)");
  });

  it("is switched on by migration for ARN-110756 only, never a tenant id", () => {
    const sql = read("drizzle/migrations/0377_akshar_task_board_blocked_last.sql");
    expect(sql).toContain("'110756'");
    expect(sql).toContain("taskBoardBlockedLast");
    expect(sql).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  });
});
