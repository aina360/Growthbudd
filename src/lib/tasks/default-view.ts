/**
 * Whose tasks the Tasks list opens on: everyone's, or — with the firm switch
 * `tasksDefaultMine` — the viewer's own ("Assigned to me"). One rule for the page,
 * its Excel export and the saved-filter counts. Pure, tested.
 *
 * A link or filter about somebody else's work (a dashboard's count, the Assigned To
 * filter, an approval waiting on the viewer) opens on everyone's: with "Assigned to
 * me" on top of it the list would come up empty.
 */
export const TASKS_DEFAULT_MINE_FLAG = "tasksDefaultMine";

const ABOUT_OTHERS = ["assignee", "assigned_by", "branch", "approval", "state", "investor"] as const;
/** Flags that bring a teammate's task to the viewer. */
const BROUGHT_TO_ME = ["awaiting_my_reply", "escalated_to_me"];

/** "" = everyone's, "to_me", "by_me" — or "kanban", an old link's board. */
export function tasksView(params: Record<string, string | undefined>, defaultMine: boolean): string {
  const v = params.view;
  if (v === "assigned_to_me") return "to_me";
  if (v === "all") return "";
  if (v !== undefined) return v;
  const others = ABOUT_OTHERS.some((k) => params[k]) || (params.flag ?? "").split(",").some((f) => BROUGHT_TO_ME.includes(f));
  return defaultMine && !others ? "to_me" : "";
}
