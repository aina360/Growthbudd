/**
 * A task's status changed: its request rows take it, and its Business entry follows the rows
 * (lib/tasks/row-status-sync). Used by the task PATCH and the bulk change, before the task's
 * own entry step (syncTaskBusinessEntry), which runs on the meta returned here. SERVER-ONLY.
 */
import type { Tx } from "@/db/client";
import { ENTRY_ON_STATUS_FLAG, entryFollowsStatus, entryIdsOf } from "@/lib/business/entry-on-status";
import { bookRowsOnStatus, rebookBusinessFromLines, type BookCtx } from "./book-business";
import { requestClientId, setRowsBooked } from "./request-edit";
import { bookableLines, type TableLine } from "./request-table-rules";
import { isFinancialTask } from "./work-status";
import { metaWithStatuses, rowSyncScope, rowsAfterTask, rowsRead, syncLines, taskWord, withStatuses } from "./row-status-sync";

type Meta = Record<string, unknown>;
type Task = {
  id: string; title: string; type: string | null; status: string; meta: unknown;
  relatedInvestorId?: string | null; subjectType?: string | null; subjectId?: string | null;
};

const withEntries = (meta: Meta, entryIds: string[]): Meta => {
  const { businessEntryId: _i, businessEntryIds: _s, ...rest } = meta;
  return entryIds.length ? { ...rest, businessEntryId: entryIds[0], businessEntryIds: entryIds } : rest;
};

/**
 * The meta to save with the task's new status, or null when no row changes.
 * `after.meta` is what the task will hold otherwise; `reopened` when an approver sent it back,
 * so the rows marked finished are work again though the task's status is as it was.
 */
export async function rowsFollowTask(
  tx: Tx,
  ctx: BookCtx,
  before: Task,
  after: { status: string; meta: unknown },
  flags: Record<string, unknown> | null | undefined,
  reopened = false,
): Promise<{ meta: Meta; left: boolean } | null> {
  const scope = rowSyncScope(flags);
  if (!scope || (scope !== "all" && !isFinancialTask(before))) return null;
  const was = reopened ? "completed" : taskWord(before, scope);
  const now = taskWord({ type: before.type, status: after.status, meta: after.meta }, scope);
  if (was === now) return null;
  // Nothing typed inside: the one row it shows reads as the task does.
  if (!(before.meta as Meta | null)?.request) return null;
  const held = syncLines(before);
  const onStatus = entryFollowsStatus(flags?.[ENTRY_ON_STATUS_FLAG] === true, before.meta);
  const rows = rowsAfterTask(rowsRead(before, held, flags), was, now, held.map((l) => onStatus && l.booked === true));
  if (rows.every((s) => s === null)) return null;
  const lines = withStatuses(held, rows);
  let meta = metaWithStatuses(after.meta, rows);
  let left = false;

  if (requestClientId(before)) {
    const entryIds = entryIdsOf(before.meta);
    const m = (before.meta ?? {}) as Meta;
    const book = (b: TableLine[], a: TableLine[]) =>
      rebookBusinessFromLines(tx, ctx, { taskId: before.id, title: before.title, entryIds, before: b, after: a });
    if (onStatus) {
      // Only the rows at Business Entry are booked. A cancelled task's entries wait for it to be reopened.
      if (before.status !== "cancelled" && held.some((l) => l.booked)) {
        const r = await bookRowsOnStatus(tx, ctx, { taskId: before.id, title: before.title, entryIds, before: held, after: lines });
        meta = { ...withEntries(setRowsBooked(meta, r.lines.map((l) => l.booked)), r.entryIds), entryOnStatus: true };
        left = r.left > 0;
      }
    } else if (before.status === "cancelled") {
      // Reopened: the entry cancelled with the task comes back with it; one its rejected rows let go of is booked again.
      if (after.status !== "cancelled" && !entryIds.length && m.businessEntryDropped) meta = withEntries(meta, (await book([], bookableLines(lines))).entryIds);
    } else if (before.status !== "completed" && (entryIds.length || (m.businessEntryDropped && after.status !== "cancelled"))) {
      const r = await book(bookableLines(held), bookableLines(lines));
      meta = withEntries(meta, r.entryIds);
      if (r.cancelled) meta.businessEntryDropped = true;
      // Closing the task cancels what is left anyway.
      left = r.left > 0 && after.status !== "cancelled";
    }
  }
  return { meta, left };
}
