/**
 * One status, seen from two places (We Care, 2027-01-01; firm switch `taskRowStatusSync`):
 * the task's own Status (the list, the task page's box) and the Status of each request row
 * inside it follow each other, on Financial and Non-financial tasks.
 *
 *  - The task's status changes → its rows take it. With several rows, one that is already
 *    finished (Completed, Rejected …) keeps its own.
 *  - A row's status changes → the task takes what its rows say together: the same on all of
 *    them, that one; some still being worked, In Process; all finished, Completed (or, when
 *    none was completed, the closing status just picked).
 *
 * A row with nothing stored reads as the task does. Needs `taskFinancialWorkStatus` and
 * `taskRowWorkStatuses`, whose words it joins. Pure, safe on both sides; tested.
 */
import { requestClientId, setRowStatus, storedLines } from "./request-edit";
import { ROW_STATUSES_FLAG, hasTxnStatus, txnStatusOf, type TableLine, type TxnStatus } from "./request-table-rules";
import { categoryOfType } from "./request-types";
import { statusBoxOf, workScopeOf, type WorkScope } from "./status-choices";
import { isFinancialTask, statusForWorkStatus, workStatusNeedsReason, type TaskStatus, type WorkStatusKey } from "./work-status";

export const ROW_STATUS_SYNC_FLAG = "taskRowStatusSync";

type TaskLike = { type?: string | null; status: string; meta?: unknown };
type Flags = Record<string, unknown> | null | undefined;
/** What the two sides have in common. */
export type SharedStatus = Exclude<TxnStatus, "pending" | "business_entry">;

/** Which tasks follow their rows in this firm, or null when it has not switched this on. */
export const rowSyncScope = (flags: Flags): WorkScope | null =>
  flags?.[ROW_STATUS_SYNC_FLAG] === true && flags[ROW_STATUSES_FLAG] === true && workScopeOf(flags) !== "none" ? workScopeOf(flags) : null;

const DONE = new Set<TxnStatus>(["completed", "link_approved"]);
const CLOSED = new Set<TxnStatus>(["rejected", "not_solved", "link_not_approved"]);
const groupOf = (s: TxnStatus) => (DONE.has(s) ? "done" : CLOSED.has(s) ? "closed" : "active");

const PLAIN: Record<string, SharedStatus> = { open: "started", in_progress: "in_process", blocked: "in_process", completed: "completed", cancelled: "not_solved" };

/** The task's status in the rows' words (a plain Cancelled reads Not Solved on a row). */
export function taskWord(t: TaskLike, scope: WorkScope): SharedStatus {
  const value = statusBoxOf({ status: t.status, type: t.type, meta: t.meta }, scope).value;
  return PLAIN[value] ?? (value as SharedStatus);
}

/** Business Entry is a step of the rows alone: the task reads In Process, or stays finished if it is. */
const wordOf = (s: TxnStatus, task: SharedStatus): SharedStatus =>
  s === "business_entry" ? (DONE.has(task) ? task : "in_process") : s === "pending" ? task : s;

/**
 * What each row reads: its own mark, or the task's status where it has none. Null for a request with no
 * status. `asMarked` takes the marks as they are, for rows being saved.
 */
export function rowsRead(t: TaskLike, lines: TableLine[], flags: Flags, asMarked = false): (TxnStatus | null)[] {
  const scope = rowSyncScope(flags) ?? "none";
  const task = taskWord(t, scope);
  const category = categoryOfType(t.type);
  const has = lines.map((l) => hasTxnStatus(l.requestKey, category, flags?.taskServiceRowStatus === true));
  const single = has.filter(Boolean).length === 1;
  return lines.map((l, i) => {
    if (!has[i]) return null;
    const own = txnStatusOf(l);
    // A lone row is the task: one the CRM finished or reopened elsewhere (a cancelled journey) is read from it.
    if (own === "pending" || (!asMarked && single && groupOf(wordOf(own, task)) !== groupOf(task))) return task;
    return own;
  });
}

/**
 * The rows after the task moved from `was` to `now`. `booked` says which are in Business Entries: one of those
 * is never pulled back to an earlier step from outside, which would take its entry out. Only its own Status, or
 * the task rejected, does that.
 */
export function rowsAfterTask(rows: (TxnStatus | null)[], was: SharedStatus, now: SharedStatus, booked: boolean[] = []): (TxnStatus | null)[] {
  const marked = rows.filter((s) => s !== null).length;
  // Still being worked, or finished the way the task was: it goes along.
  const along = rows.map((s) => s !== null && (marked === 1 || groupOf(s) === "active" || groupOf(s) === groupOf(was)));
  // Reopened with every row finished another way: they all reopen, or nothing would be left to do.
  const all = !along.some(Boolean) && groupOf(now) === "active";
  return rows.map((s, i) => {
    if (s === null || !(along[i] || all) || wordOf(s, "started") === now) return s;
    if (groupOf(now) === "active" && (s === "business_entry" || (booked[i] && DONE.has(s)))) return "business_entry";
    // A row in Business Entries stays there when the work is finished: Completed keeps it, Link Approved would not.
    return s === "business_entry" && DONE.has(now) ? "completed" : now;
  });
}

/** The task's status from its rows; `picked` is the one just set, which settles a tie between closing statuses. */
export function taskFromRows(rows: (TxnStatus | null)[], task: SharedStatus, picked?: TxnStatus): SharedStatus | null {
  const words = rows.filter((s): s is TxnStatus => s !== null).map((s) => wordOf(s, task));
  if (!words.length) return null;
  if (words.every((w) => w === words[0])) return words[0];
  if (words.some((w) => groupOf(w) === "active")) return "in_process";
  const done = words.filter((w) => DONE.has(w));
  if (done.length) return done.every((w) => w === "link_approved") ? "link_approved" : "completed";
  const pick = picked && wordOf(picked, task);
  return pick && words.includes(pick) ? pick : words[0];
}

/** What a task must save to read `word`. `reason` says a reason is asked with it. */
export function taskMoveTo(word: SharedStatus): { status: TaskStatus; workStatus: WorkStatusKey | ""; reason: boolean } {
  if (word === "completed") return { status: "completed", workStatus: "", reason: false };
  return { status: statusForWorkStatus(word), workStatus: word, reason: workStatusNeedsReason(word) };
}

/** The task's rows as the sync reads them. */
export const syncLines = (t: TaskLike & { relatedInvestorId?: string | null; subjectType?: string | null; subjectId?: string | null }): TableLine[] =>
  storedLines(t.type, t.meta, { id: requestClientId(t) ?? "", name: "" });

/** The status a row edit gives the task, or null when the task's own does not change. */
export function taskMoveForRows(t: TaskLike, before: TableLine[], after: TableLine[], flags: Flags, picked?: TxnStatus): SharedStatus | null {
  const scope = rowSyncScope(flags);
  if (!scope || (scope !== "all" && !isFinancialTask(t))) return null;
  const now = taskWord(t, scope);
  const next = taskFromRows(rowsRead(t, after, flags, true), now, picked);
  if (!next || next === now) return null;
  // An edit that leaves the rows' statuses as they were (an amount, a new row) does not move the task.
  return picked === undefined && taskFromRows(rowsRead(t, before, flags, true), now) === next ? null : next;
}

/** `lines` with each row's status written on it. */
export const withStatuses = (lines: TableLine[], rows: (TxnStatus | null)[]): TableLine[] =>
  lines.map((l, i) => (rows[i] === null || rows[i] === undefined || rows[i] === "pending" ? l : { ...l, txnStatus: rows[i] as TableLine["txnStatus"] }));

/** The task's meta with each row's status written on it, in whichever shape it keeps its rows. */
export const metaWithStatuses = (meta: unknown, rows: (TxnStatus | null)[]): Record<string, unknown> =>
  rows.reduce<Record<string, unknown>>((m, s, i) => (s === null ? m : setRowStatus(m, i, s)), { ...((meta ?? {}) as Record<string, unknown>) });
