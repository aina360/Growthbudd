/**
 * Leads → "By team member" (Akshar Invest, 2026-12-08): who sees it, where a
 * click goes, how the page counts, and that migration 0321 is for that firm.
 * The buttons themselves (teamChips) are tested with the Tasks ones.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ flags: {} as Record<string, unknown> }));
vi.mock("@/lib/auth/license", () => ({ loadTenantLicense: async () => ({ featureFlags: state.flags }) }));

import { FEATURE_FLAGS, sanitizeFeatureFlagOverride } from "@/config/feature-flags";
import { LEAD_TEAM_STRIP_FLAG, leadChipHref, leadTeamStripEnabled } from "@/lib/leads/team-strip";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const session = (...roles: string[]) => ({ tenantId: "t", roles });

beforeEach(() => {
  state.flags = {};
});

describe("who sees it", () => {
  it("is a flag a super admin can set for one firm, apart from the Tasks one", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === LEAD_TEAM_STRIP_FLAG && f.type === "boolean")).toBe(true);
    expect(sanitizeFeatureFlagOverride({ [LEAD_TEAM_STRIP_FLAG]: true })).toEqual({ [LEAD_TEAM_STRIP_FLAG]: true });
  });

  it("is the Owner / Admin of a firm with the switch, nobody else", async () => {
    expect(await leadTeamStripEnabled(session("owner"))).toBe(false); // every other firm
    state.flags = { taskTeamStrip: true }; // the Tasks switch does not switch Leads on
    expect(await leadTeamStripEnabled(session("owner"))).toBe(false);

    state.flags = { [LEAD_TEAM_STRIP_FLAG]: true };
    expect(await leadTeamStripEnabled(session("owner"))).toBe(true);
    for (const role of ["branch_head", "rm", "back_office", "ops", "compliance", "marketing", "team_member", "viewer"]) {
      expect(await leadTeamStripEnabled(session(role))).toBe(false);
    }
  });
});

describe("a click", () => {
  it("lists that person's leads, keeping the view and the other filters", () => {
    expect(leadChipHref({ view: "kanban", source: "seminar", followup_overdue: "1", page: "3" }, "a"))
      .toBe("/dashboard/leads?view=kanban&source=seminar&followup_overdue=1&owner=a");
    expect(leadChipHref({ owner: "b", stage: "new" }, "a")).toBe("/dashboard/leads?stage=new&owner=a");
    // Two picked in the Filters menu: clicking one narrows to it.
    expect(leadChipHref({ owner: "a,b" }, "a")).toBe("/dashboard/leads?owner=a");
  });

  it("shows everyone again on a second click", () => {
    expect(leadChipHref({ owner: "a", view: "table" }, "a")).toBe("/dashboard/leads?view=table");
    expect(leadChipHref({ owner: "a" }, null)).toBe("/dashboard/leads");
  });
});

describe("the Leads page", () => {
  const page = read("src/app/dashboard/leads/page.tsx");

  it("counts each person over the page's own conditions, the RM filter aside", () => {
    expect(page).toContain("const beforeOwner = [...conds];");
    expect(page).toContain(".where(sql.join(beforeOwner, sql` AND `) as any)");
    expect(page).toContain(".groupBy(leads.ownerId)");
    // The RM filter is applied once, after the copy, and nothing else narrows after it.
    expect(page.match(/rmIds: ownerFilter/g)).toHaveLength(1);
    const after = page.slice(page.indexOf("const beforeOwner"), page.indexOf("const whereClause"));
    expect(after.match(/conds\.push/g)).toHaveLength(1);
  });

  it("draws the buttons behind both gates, on the board and the list", () => {
    expect(page).toContain("const showTeam = await leadTeamStripEnabled(session);");
    expect(page).toContain("{showTeam && (data.rows.length > 0 || anyFiltering) && (");
  });
});

describe("migration 0321", () => {
  const sqlText = read("drizzle/migrations/0321_lead_team_strip_akshar.sql");
  it("switches it on for ARN 110756 only, under the platform-admin context the RLS needs", () => {
    expect(sqlText).toContain(`'{"${LEAD_TEAM_STRIP_FLAG}": true}'::jsonb`);
    expect(sqlText).toContain("regexp_replace(t.arn, '[^0-9]', '', 'g') = '110756'");
    expect(sqlText).toContain("app.is_platform_admin");
    expect(sqlText.match(/UPDATE subscriptions/g)).toHaveLength(1);
  });
});
