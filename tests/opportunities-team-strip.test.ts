/**
 * Opportunities → "By team member" (Akshar Invest, 2026-12-08): who sees it,
 * where a click goes, how the page counts, and that migration 0322 is for that
 * firm. The buttons themselves (teamChips) are tested with the Tasks ones.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ flags: {} as Record<string, unknown> }));
vi.mock("@/lib/auth/license", () => ({ loadTenantLicense: async () => ({ featureFlags: state.flags }) }));

import { FEATURE_FLAGS, sanitizeFeatureFlagOverride } from "@/config/feature-flags";
import { OPPORTUNITY_TEAM_STRIP_FLAG, opportunityChipHref, opportunityTeamStripEnabled } from "@/lib/opportunities/team-strip";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const session = (...roles: string[]) => ({ tenantId: "t", roles });

beforeEach(() => {
  state.flags = {};
});

describe("who sees it", () => {
  it("is a flag a super admin can set for one firm", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === OPPORTUNITY_TEAM_STRIP_FLAG && f.type === "boolean")).toBe(true);
    expect(sanitizeFeatureFlagOverride({ [OPPORTUNITY_TEAM_STRIP_FLAG]: true })).toEqual({ [OPPORTUNITY_TEAM_STRIP_FLAG]: true });
  });

  it("is the Owner / Admin of a firm with the switch, nobody else", async () => {
    expect(await opportunityTeamStripEnabled(session("owner"))).toBe(false); // every other firm
    state.flags = { taskTeamStrip: true, leadTeamStrip: true }; // the other modules' switches do not switch this on
    expect(await opportunityTeamStripEnabled(session("owner"))).toBe(false);

    state.flags = { [OPPORTUNITY_TEAM_STRIP_FLAG]: true };
    expect(await opportunityTeamStripEnabled(session("owner"))).toBe(true);
    for (const role of ["branch_head", "rm", "back_office", "ops", "compliance", "team_member", "viewer"]) {
      expect(await opportunityTeamStripEnabled(session(role))).toBe(false);
    }
  });
});

describe("a click", () => {
  it("sets the Owner filter, keeping the view and the other filters, and clears on a second click", () => {
    expect(opportunityChipHref({ view: "list", status: "all", product: "nps" }, "a"))
      .toBe("/dashboard/opportunities?view=list&status=all&product=nps&owner=a");
    expect(opportunityChipHref({ owner: "a", stage: "later" }, "a")).toBe("/dashboard/opportunities?stage=later");
    expect(opportunityChipHref({ owner: "a" }, null)).toBe("/dashboard/opportunities");
  });
});

describe("the Opportunities page", () => {
  it("draws the buttons behind both gates, with counts that set the Owner filter aside", () => {
    const page = read("src/app/dashboard/opportunities/page.tsx");
    expect(page).toContain("const showTeam = await opportunityTeamStripEnabled(session);");
    expect(page).toContain("await loadBoardOwnerCounts(tx, session, filters)");
    expect(page).toContain("{showTeam && (");
    expect(read("src/lib/opportunities/board.ts")).toContain("filterSql({ ...f, owner: [] }, session.userId)");
  });
});

describe("migration 0322", () => {
  const sqlText = read("drizzle/migrations/0322_opportunity_team_strip_akshar.sql");
  it("switches it on for ARN 110756 only, under the platform-admin context the RLS needs", () => {
    expect(sqlText).toContain(`'{"${OPPORTUNITY_TEAM_STRIP_FLAG}": true}'::jsonb`);
    expect(sqlText).toContain("regexp_replace(t.arn, '[^0-9]', '', 'g') = '110756'");
    expect(sqlText).toContain("app.is_platform_admin");
    expect(sqlText.match(/UPDATE subscriptions/g)).toHaveLength(1);
  });
});
