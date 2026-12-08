/**
 * Opportunities → "By team member" (2026-12-08, Akshar Invest): a button per team
 * member with how many opportunities are theirs under the filters in force; a
 * click lists them. Switch `opportunityTeamStrip`, Owner / Admin only
 * (lib/team-strip.ts).
 *
 * A count follows the Owner filter a click sets — owner OR co-owner — over every
 * other filter (lib/opportunities/board.ts loadBoardOwnerCounts), so a button's
 * number is what its click lists. A shared opportunity counts for both people.
 */

import { ownerTeamStripEnabled, teamStripHref } from "@/lib/team-strip";

export const OPPORTUNITY_TEAM_STRIP_FLAG = "opportunityTeamStrip";

export function opportunityTeamStripEnabled(session: { tenantId: string; roles: string[] }): Promise<boolean> {
  return ownerTeamStripEnabled(session, OPPORTUNITY_TEAM_STRIP_FLAG);
}

/** The same page, view and filters, with the Owner filter for that person. */
export function opportunityChipHref(params: Record<string, string | undefined>, id: string | null): string {
  return teamStripHref("/dashboard/opportunities", "owner", params, id);
}
