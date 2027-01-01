/**
 * Sheet view of Tasks (We Care, 2026-12-31): the columns, a task as cells, and changed cells as the
 * body of the PATCH the task's own page sends. The page builds the cells from here and the PATCH
 * route compares against the same function.
 *
 * A date-only due date is stored at midnight UTC and shows no time (lib/tasks/due-label).
 *
 * Plain module (no DB, no React).
 */
import { fromIstInput, toIstInput } from "@/lib/dates/ist-input";
import { PLAIN_STATUSES, statusBody, statusBoxOf, type WorkScope } from "@/lib/tasks/status-choices";
import { WORK_STATUSES } from "@/lib/tasks/work-status";
import type { SheetRequest } from "./cells";
import { personOptions, withHeld, type SheetPerson } from "./columns";
import type { SheetColumn, SheetOption, SheetRow } from "./core";

export type TaskLike = {
  title?: string | null; status: string; type?: string | null; meta?: unknown; priority?: string | null;
  dueAt?: Date | string | null; assigneeId?: string | null; description?: string | null;
};

const text = (v: unknown) => (v == null ? "" : String(v).trim());
const DAY_MS = 86_400_000;

function dueCells(v: Date | string | null | undefined): { dueDate: string; dueTime: string } {
  const d = v ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) return { dueDate: "", dueTime: "" };
  if (d.getTime() % DAY_MS === 0) return { dueDate: d.toISOString().slice(0, 10), dueTime: "" };
  const ist = toIstInput(d);
  return { dueDate: ist.slice(0, 10), dueTime: ist.slice(11, 16) };
}

/** The cells a person can change. `scope` is which tasks have the firm's work steps. */
export function taskCells(t: TaskLike, scope: WorkScope): Record<string, string> {
  const meta = (t.meta ?? {}) as Record<string, unknown>;
  return {
    name: text(t.title),
    status: statusBoxOf(t, scope).value,
    reason: scope === "none" ? "" : text(meta.workStatusReason),
    priority: text(t.priority),
    ...dueCells(t.dueAt),
    assigneeId: text(t.assigneeId),
    description: text(t.description).replace(/\r\n?/g, "\n"),
  };
}

const PRIORITIES: SheetOption[] = [
  { value: "low", label: "Low", dot: "slate" },
  { value: "normal", label: "Normal", dot: "blue" },
  { value: "high", label: "High", dot: "amber" },
  { value: "urgent", label: "Urgent", dot: "rose" },
];

const STATUS_DOT: Record<string, SheetOption["dot"]> = {
  open: "blue", started: "blue", in_progress: "purple", in_process: "purple", link_sent: "purple",
  completed: "emerald", link_approved: "emerald", blocked: "rose", link_not_approved: "rose", not_solved: "rose", rejected: "rose", cancelled: "slate",
};

/** Said on a cell that is changed only on the task's own page. */
const ON_PAGE = "Changed on the task's page";

export function taskSheetColumns(a: {
  rows: readonly SheetRow[];
  people: readonly SheetPerson[];
  personName: (id: string) => string;
  workStatusOn: boolean;
  /** May a saved description be emptied (flag taskClearDescription)? */
  clearDescription: boolean;
}): SheetColumn[] {
  const statuses: SheetOption[] = [
    ...(a.workStatusOn ? WORK_STATUSES.map((w) => ({ value: w.key, label: w.label })) : []),
    ...PLAIN_STATUSES,
  ].map((o) => ({ value: o.value, label: o.label, ...(STATUS_DOT[o.value] ? { dot: STATUS_DOT[o.value] } : {}) }));
  const reasonSteps = WORK_STATUSES.filter((w) => w.reason).map((w) => w.key);
  const reason: SheetColumn[] = a.workStatusOn
    ? [{ key: "reason", title: "Reason", width: 200, kind: "text", max: 2000, keep: "Give the reason", openWhen: { key: "status", in: reasonSteps, why: "A reason goes with Link Not Approved, Not Solved and Rejected", need: "Give the reason" } }]
    : [];
  const held = a.rows.map((r) => r.cells.assigneeId ?? "");
  return [
    { key: "name", title: "Task", width: 280, kind: "text", max: 200, needed: "A title is needed" },
    { key: "client", title: "Client / Lead", width: 170, kind: "text", lock: ON_PAGE },
    { key: "status", title: "Status", width: 170, kind: "choice", needed: "Choose a status", options: statuses },
    ...reason,
    { key: "priority", title: "Priority", width: 112, kind: "choice", needed: "Choose a priority", options: PRIORITIES },
    { key: "dueDate", title: "Due date", width: 126, kind: "date", due: true, keep: "A due date cannot be cleared here" },
    { key: "dueTime", title: "Due time", width: 104, kind: "time", keep: "A due time cannot be cleared here", openWhen: { key: "dueDate", why: "Give the due date first" } },
    { key: "assigneeId", title: "Assigned To", width: 180, kind: "choice", person: true, keep: "Choose a person", options: withHeld(personOptions(a.people), held, a.personName) },
    { key: "assignedBy", title: "Assigned By", width: 150, kind: "text", lock: ON_PAGE },
    { key: "description", title: "Description", width: 260, kind: "long", ...(a.clearDescription ? {} : { keep: "A description cannot be emptied" }) },
    { key: "entryDate", title: "Entry date", width: 126, kind: "date", lock: ON_PAGE },
  ];
}

/**
 * One task's changed cells as the task page's save. `row` is the whole row: a status or reason is
 * sent with both, and a due date or time with both, so each is compared before it is written.
 */
export function taskRequests(
  id: string,
  to: Record<string, string>,
  row: { cells: Record<string, string>; was: Record<string, string> },
): SheetRequest[] {
  const keys = Object.keys(to);
  if (!keys.length) return [];
  const body: Record<string, unknown> = {};
  const seen = new Set<string>(keys);
  const { cells, was } = row;
  if ("name" in to) body.title = to.name;
  for (const k of ["priority", "assigneeId", "description"] as const) if (k in to) body[k] = to[k];
  if ("status" in to || "reason" in to) {
    Object.assign(body, statusBody(cells.status, cells.reason, was.status));
    seen.add("status").add("reason");
  }
  if ("dueDate" in to || "dueTime" in to) {
    body.dueAt = cells.dueTime ? fromIstInput(`${cells.dueDate}T${cells.dueTime}`) : `${cells.dueDate}T00:00:00.000Z`;
    seen.add("dueDate").add("dueTime");
  }
  body.expected = Object.fromEntries([...seen].map((k) => [k, was[k] ?? ""]));
  return [{ url: `/api/tasks/${id}`, method: "PATCH", body, keys }];
}
