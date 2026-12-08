/**
 * Leads → "By team member" (2026-12-08, Akshar Invest): a button per team member
 * with how many leads they own under the filters in force; a click lists theirs.
 * Switch `leadTeamStrip`, Owner / Admin only (lib/team-strip.ts).
 *
 * A count is taken over exactly what the board or list shows (search and every
 * filter), the RM filter aside — so a button's number is the number of leads its
 * click lists.
 */

import { ownerTeamStripEnabled, teamStripHref } from "@/lib/team-strip";

export const LEAD_TEAM_STRIP_FLAG = "leadTeamStrip";

export function leadTeamStripEnabled(session: { tenantId: string; roles: string[] }): Promise<boolean> {
  return ownerTeamStripEnabled(session, LEAD_TEAM_STRIP_FLAG);
}

/** The same page, view and filters, with the RM filter for that person. */
export function leadChipHref(params: Record<string, string | undefined>, id: string | null): string {
  return teamStripHref("/dashboard/leads", "owner", params, id);
}
