/**
 * Tasks → the client's name before the task's subject (Shah Financial Services,
 * 2026-12-18): the rule, that it is a per-firm switch, that both views use it, and that
 * migration 0381 is for that firm only.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS, sanitizeFeatureFlagOverride } from "@/config/feature-flags";
import { TASK_CLIENT_FIRST_TITLE_FLAG, clientFirstTitle } from "@/lib/tasks/client-first-title";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

describe("clientFirstTitle", () => {
  it("puts the client's name before the subject when on", () => {
    expect(clientFirstTitle("Ramesh Shah", "Redemption request", true)).toBe("Ramesh Shah · Redemption request");
  });
  it("leaves the title alone when off, or when there is no client name", () => {
    expect(clientFirstTitle("Ramesh Shah", "Redemption request", false)).toBe("Redemption request");
    expect(clientFirstTitle(null, "Call back", true)).toBe("Call back");
    expect(clientFirstTitle("   ", "Call back", true)).toBe("Call back");
  });
  it("does not repeat a name the subject already starts with", () => {
    expect(clientFirstTitle("Ramesh Shah", "Ramesh Shah – KYC pending", true)).toBe("Ramesh Shah – KYC pending");
    expect(clientFirstTitle("ramesh shah", "Ramesh Shah KYC", true)).toBe("Ramesh Shah KYC");
  });
});

describe("the firm switch", () => {
  it("is a boolean flag a super admin can set for one firm", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === TASK_CLIENT_FIRST_TITLE_FLAG && f.type === "boolean")).toBe(true);
    expect(sanitizeFeatureFlagOverride({ [TASK_CLIENT_FIRST_TITLE_FLAG]: true })).toEqual({ [TASK_CLIENT_FIRST_TITLE_FLAG]: true });
  });
  it("reaches the browser through the dashboard layout and is used by the list and the board", () => {
    expect(read("src/app/dashboard/layout.tsx")).toContain("[TASK_CLIENT_FIRST_TITLE_FLAG]");
    expect(read("src/app/dashboard/tasks/TaskList.tsx")).toContain("clientFirstTitle(related?.name");
    expect(read("src/app/dashboard/tasks/TaskKanban.tsx")).toContain("clientFirstTitle(who");
  });
  it("is switched on by migration 0381 for ARN-173086 only", () => {
    const sql = read("drizzle/migrations/0381_shah_task_client_first_title.sql");
    expect(sql).toContain("'173086'");
    expect(sql).toContain('"taskClientFirstTitle": true');
    expect(sql).not.toMatch(/\b1[0-9]{5}\b(?<!173086)'/);
  });
});
