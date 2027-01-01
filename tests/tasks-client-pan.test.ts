/**
 * Tasks → the client's PAN beside the client's name (Akshar Invest, 2026-12-09):
 * when it is shown, that a stored import key never is, how the page keeps it from
 * the browser otherwise, and that migration 0331 is for that firm.
 */
import { taskColumns } from "@/lib/list-columns/task-columns";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ flags: {} as Record<string, unknown>, allowedFields: null as string[] | null }));
vi.mock("@/lib/auth/license", () => ({
  loadTenantLicense: async () => ({ featureFlags: state.flags, allowedFields: state.allowedFields, packageKey: "starter" }),
}));

import { FEATURE_FLAGS, sanitizeFeatureFlagOverride } from "@/config/feature-flags";
import { TASK_CLIENT_PAN_FLAG, taskClientPanShown, taskRowPan } from "@/lib/tasks/client-pan";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const session = { tenantId: "t", roles: ["rm"] };

beforeEach(() => {
  state.flags = {};
  state.allowedFields = null;
});

describe("when the PAN is shown", () => {
  it("is a flag a super admin can set for one firm", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === TASK_CLIENT_PAN_FLAG && f.type === "boolean")).toBe(true);
    expect(sanitizeFeatureFlagOverride({ [TASK_CLIENT_PAN_FLAG]: true })).toEqual({ [TASK_CLIENT_PAN_FLAG]: true });
  });

  it("needs the firm's switch", async () => {
    expect(await taskClientPanShown(session)).toBe(false); // every other firm
    state.flags = { [TASK_CLIENT_PAN_FLAG]: "true" };
    expect(await taskClientPanShown(session)).toBe(false);
    state.flags = { [TASK_CLIENT_PAN_FLAG]: true };
    expect(await taskClientPanShown(session)).toBe(true);
  });

  it("and a licence that does not hide PAN", async () => {
    state.flags = { [TASK_CLIENT_PAN_FLAG]: true };
    state.allowedFields = ["investor.email", "investor.phone"]; // a licence naming fields, PAN not among them
    expect(await taskClientPanShown(session)).toBe(false);
    state.allowedFields = ["investor.pan"];
    expect(await taskClientPanShown(session)).toBe(true);
  });
});

describe("what a row carries", () => {
  it("is the whole PAN, upper case", () => {
    expect(taskRowPan("ABCDE1234F", true)).toBe("ABCDE1234F");
    expect(taskRowPan(" abcde1234f ", true)).toBe("ABCDE1234F");
    expect(taskRowPan("MINOR:ABCDE1234F", true)).toBe("ABCDE1234F"); // a minor's own PAN
  });

  it("is nothing for an import key, a missing PAN, or a firm without the switch", () => {
    expect(taskRowPan("MINOR:GUARD1234A:ASHA SHAH", true)).toBeNull(); // the guardian's PAN, not the child's
    expect(taskRowPan("NOPAN:AB12", true)).toBeNull();
    expect(taskRowPan("", true)).toBeNull();
    expect(taskRowPan(null, true)).toBeNull();
    expect(taskRowPan("ABCDE1234F", false)).toBeNull();
  });
});

describe("the Tasks page", () => {
  const page = read("src/app/dashboard/tasks/page.tsx");

  it("reads the PAN only when it will be shown, and blanks it with the client's name", () => {
    expect(page).toContain("const showPan = await taskClientPanShown(session);");
    expect(page).toContain("investorPan: showPan ? sql<string | null>`CASE WHEN ${clientVisible} THEN ${investors.pan} END` : sql<string | null>`NULL`");
  });

  it("never sends the stored value to the browser", () => {
    expect(page).toContain("investorPan: taskRowPan(r.investorPan, showPan),");
  });

  it("tells the list and the board whether to draw it", () => {
    expect(page).toContain("showPan={showPan}");
    expect(page.match(/showPan=\{showPan\}/g)).toHaveLength(2);
  });
});

describe("the screens", () => {
  it("the board puts it under the client's name; the list adds a column after Client / Lead", () => {
    const board = read("src/app/dashboard/tasks/TaskKanban.tsx");
    expect(board).toContain("{showPan && row.investorPan && (");
    const list = read("src/app/dashboard/tasks/TaskList.tsx");
    const keys = taskColumns({ clientFirst: false, showPan: true }).map((c) => c.key);
    expect(keys.slice(keys.indexOf("client"), keys.indexOf("due") + 1)).toEqual(["client", "pan", "due"]);
    expect(taskColumns({ clientFirst: false, showPan: false }).some((c) => c.key === "pan")).toBe(false);
    expect(list).toContain("{row.investorPan ?? \"—\"}");
  });
});

describe("migration 0331", () => {
  const sqlText = read("drizzle/migrations/0331_task_client_pan_akshar.sql");
  it("switches it on for ARN 110756 only, under the platform-admin context the RLS needs", () => {
    expect(sqlText).toContain(`'{"${TASK_CLIENT_PAN_FLAG}": true}'::jsonb`);
    expect(sqlText).toContain("regexp_replace(t.arn, '[^0-9]', '', 'g') = '110756'");
    expect(sqlText).toContain("app.is_platform_admin");
    expect(sqlText.match(/UPDATE subscriptions/g)).toHaveLength(1);
  });
});
