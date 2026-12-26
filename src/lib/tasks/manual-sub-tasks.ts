/**
 * Firm flag `manualSubTasks` (Investment Options, 2026-12-26: "remove auto
 * sub-task creation"): choosing a request adds no sub-tasks to a new task. The
 * task has the ones somebody typed, or those of a template they picked. Pure.
 */
import { checklistForLines, type RequestLine } from "./request-lines";

export const MANUAL_SUB_TASKS_FLAG = "manualSubTasks";

type Item = { text: string; assigneeId?: string | null; actionDate?: string | null };

/**
 * What a released phone app sends for such a firm: it still fills the list
 * itself, so the lines the request brought go, and only those — one that was
 * reworded, given to someone or dated is somebody's own and stays.
 */
export function withoutRequestSteps<T extends Item>(items: T[], lines: Pick<RequestLine, "requestKey" | "mode">[]): T[] {
  const auto = new Set([...checklistForLines(lines), ...checklistForLines(lines, { redemptionRoute: true })]);
  return items.filter((c) => c.assigneeId || c.actionDate || !auto.has(c.text));
}
