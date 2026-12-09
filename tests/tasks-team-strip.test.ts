/**
 * Tasks → "By team member" (Akshar Invest, 2026-12-03): who sees it, the buttons
 * and their counts, where a click goes, and that migration 0310 is for that firm.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ flags: {} as Record<string, unknown> }));
vi.mock("@/lib/auth/license", () => ({ loadTenantLicense: async () => ({ featureFlags: state.flags }) }));

import { FEATURE_FLAGS, sanitizeFeatureFlagOverride } from "@/config/feature-flags";
import { TASK_TEAM_STRIP_FLAG, teamChipHref, teamChips, teamStripEnabled, type TeamPerson } from "@/lib/tasks/team-strip";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const session = (...roles: string[]) => ({ tenantId: "t", roles });

beforeEach(() => {
  state.flags = {};
});

describe("who sees it", () => {
  it("is a flag a super admin can set for one firm", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === TASK_TEAM_STRIP_FLAG && f.type === "boolean")).toBe(true);
    expect(sanitizeFeatureFlagOverride({ [TASK_TEAM_STRIP_FLAG]: true })).toEqual({ [TASK_TEAM_STRIP_FLAG]: true });
  });

  it("is the Owner / Admin of a firm with the switch, nobody else", async () => {
    expect(await teamStripEnabled(session("owner"))).toBe(false); // every other firm
    state.flags = { [TASK_TEAM_STRIP_FLAG]: "true" };
    expect(await teamStripEnabled(session("owner"))).toBe(false);

    state.flags = { [TASK_TEAM_STRIP_FLAG]: true };
    expect(await teamStripEnabled(session("owner"))).toBe(true);
    expect(await teamStripEnabled(session("branch_head", "owner"))).toBe(true);
    for (const role of ["branch_head", "rm", "back_office", "ops", "compliance", "team_member", "viewer"]) {
      expect(await teamStripEnabled(session(role))).toBe(false);
    }
  });
});

describe("the buttons", () => {
  const person = (id: string, name: string, status = "active", roles = ["rm"]): TeamPerson => ({ id, name, status, roles });
  const people = [
    person("a", "Asha"), person("b", "Bharat"), person("c", "Chirag"),
    person("gone", "Gone Colleague", "offboarded"), person("quiet", "Left Long Ago", "offboarded"),
    person("inv", "A Client Login", "active", ["investor"]),
  ];

  it("name every active team member, most tasks first, those with none included", () => {
    const chips = teamChips(people, new Map([["b", 5], ["c", 2]]));
    expect(chips.map((c) => [c.name, c.count])).toEqual([["Bharat", 5], ["Chirag", 2], ["Asha", 0]]);
  });

  it("add someone no longer active only while they still hold tasks on the tab", () => {
    const chips = teamChips(people, new Map([["gone", 3], ["inv", 9]]));
    expect(chips.map((c) => [c.name, c.count, c.former])).toEqual([
      ["Gone Colleague", 3, true], ["Asha", 0, false], ["Bharat", 0, false], ["Chirag", 0, false],
    ]);
  });

  it("list that person on a click, keeping the tab and the other filters", () => {
    const params = { tab: "overdue", priority: "high", q: "sip", page: "3", task: "x", focus: "y" };
    expect(teamChipHref(params, "a")).toBe("/dashboard/tasks?tab=overdue&priority=high&q=sip&assignee=a");
    expect(teamChipHref({ assignee: "b", tab: "today" }, "a")).toBe("/dashboard/tasks?tab=today&assignee=a");
  });

  it("show everyone again on a second click", () => {
    expect(teamChipHref({ assignee: "a", tab: "completed" }, "a")).toBe("/dashboard/tasks?tab=completed");
    expect(teamChipHref({ assignee: "a" }, null)).toBe("/dashboard/tasks");
    // Two picked in the Filters menu: clicking one narrows to it.
    expect(teamChipHref({ assignee: "a,b" }, "a")).toBe("/dashboard/tasks?assignee=a");
  });
});

describe("the Tasks page", () => {
  const page = read("src/app/dashboard/tasks/page.tsx");

  it("counts each person over the list's own conditions, the Assignee filter aside", () => {
    expect(page).toContain("const beforeAssignee = [...conds];");
    expect(page).toContain(".where(and(...beforeAssignee, ...listConds) as any)");
    expect(page).toContain(".groupBy(tasks.assigneeId)");
    // Nothing narrows `conds` between the copy and the list's own use of it.
    const after = page.slice(page.indexOf("const beforeAssignee"), page.indexOf("const countOf"));
    expect(after.match(/conds\.push/g)).toHaveLength(1);
  });

  it("draws the buttons on the list only, behind both gates", () => {
    expect(page).toContain("const showTeam = !isKanban && (await teamStripEnabled(session));");
    expect(page).toContain("{showTeam && <TeamTaskStrip");
  });
});

describe("migration 0310", () => {
  const sqlText = read("drizzle/migrations/0310_task_team_strip_akshar.sql");
  it("switches it on for ARN 110756 only, under the platform-admin context the RLS needs", () => {
    expect(sqlText).toContain(`'{"${TASK_TEAM_STRIP_FLAG}": true}'::jsonb`);
    expect(sqlText).toContain("regexp_replace(t.arn, '[^0-9]', '', 'g') = '110756'");
    expect(sqlText).toContain("app.is_platform_admin");
    expect(sqlText.match(/UPDATE subscriptions/g)).toHaveLength(1);
  });
});
