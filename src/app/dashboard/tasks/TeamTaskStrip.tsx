/** Tasks → "By team member": each person's task count on this tab; a click lists theirs (lib/tasks/team-strip.ts). */

import { TeamStrip } from "@/components/common/TeamStrip";
import { teamChipHref, type TeamChip } from "@/lib/tasks/team-strip";

export function TeamTaskStrip({
  chips,
  selected,
  params,
}: {
  chips: TeamChip[];
  /** The ids the list is narrowed to (the Assignee filter). */
  selected: string[];
  /** The page's URL params, kept by every button. */
  params: Record<string, string | undefined>;
}) {
  return <TeamStrip label="Tasks by team member" chips={chips} selected={selected} hrefFor={(id) => teamChipHref(params, id)} />;
}
