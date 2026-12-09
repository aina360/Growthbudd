/**
 * Tasks → "By team member" (2026-12-03, Akshar Invest): a button per team member
 * with how many tasks they have on the tab being shown; a click lists theirs.
 * Switch `taskTeamStrip`, Owner / Admin only (lib/team-strip.ts).
 *
 * A count is taken over exactly what the list shows (tab, search and filters),
 * the Assignee filter aside — so a button's number is the number of rows its
 * click lists. Like that filter, it follows the assignee alone, not
 * collaborators (lib/tasks/collaborators.ts).
 */

import { ownerTeamStripEnabled, teamStripHref } from "@/lib/team-strip";

export { teamChips, type TeamChip, type TeamPerson } from "@/lib/team-strip";

export const TASK_TEAM_STRIP_FLAG = "taskTeamStrip";

export function teamStripEnabled(session: { tenantId: string; roles: string[] }): Promise<boolean> {
  return ownerTeamStripEnabled(session, TASK_TEAM_STRIP_FLAG);
}

/** The Assignee filter for that person; any "open this task" param is dropped too. */
export function teamChipHref(params: Record<string, string | undefined>, id: string | null): string {
  return teamStripHref("/dashboard/tasks", "assignee", params, id, ["task", "focus"]);
}
