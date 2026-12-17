/**
 * Daily Activities' fields and rules — pure, shared by the form, the API and the
 * pages. One entry is one team member's day: a list of task lines, each with a
 * status. Nothing here reads the database.
 */

import { z } from "zod";
import { isRealDate, isUuid } from "@/lib/visitors/entry";

export const ACTIVITY_LABELS = {
  userId: "Team Member",
  activityDate: "Date",
  tasks: "Tasks done",
  status: "Status",
} as const;

export const ACTIVITY_STATUSES = ["completed", "in_progress", "pending"] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

export const ACTIVITY_STATUS_LABELS: Record<ActivityStatus, string> = {
  completed: "Completed",
  in_progress: "In Progress",
  pending: "Pending",
};

export const ACTIVITY_LIMITS = { task: 500, lines: 50 } as const;

export type ActivityLine = { task: string; status: ActivityStatus };

export const NO_TASKS = "Add at least one task.";

const line = z.object({
  task: z.string().max(ACTIVITY_LIMITS.task, `A task can be ${ACTIVITY_LIMITS.task} characters at most.`),
  status: z.enum(ACTIVITY_STATUSES, { errorMap: () => ({ message: "Choose a status from the list." }) }),
});

const taskOf = (l: unknown) => (l && typeof l === "object" ? (l as { task?: unknown }).task : undefined);

function tidyLine(l: unknown): unknown {
  const task = taskOf(l);
  return typeof task === "string" ? { ...(l as object), task: task.replace(/\s+/g, " ").trim() } : l;
}

/** Lines left blank are dropped; spaces and line breaks in a task become one space. */
const tasks = z.preprocess(
  (v) => (Array.isArray(v) ? v.map(tidyLine).filter((l) => taskOf(l) !== "") : v),
  z
    .array(line, { required_error: NO_TASKS, invalid_type_error: NO_TASKS })
    .min(1, NO_TASKS)
    .max(ACTIVITY_LIMITS.lines, `An entry holds ${ACTIVITY_LIMITS.lines} tasks at most.`),
);

const userId = z.preprocess((v) => (typeof v === "string" ? v.trim() : (v ?? "")), z.string().uuid("Choose the team member."));

const activityDate = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() : (v ?? "")),
  z.string().refine(isRealDate, "Choose the date."),
);

export const ActivityCreateBody = z.object({ userId, activityDate, tasks });

/** An edit: only the fields sent are changed. `tasks`, when sent, replaces every line. */
export const ActivityPatchBody = z.object({
  userId: userId.optional(),
  activityDate: activityDate.optional(),
  tasks: tasks.optional(),
});

export type ActivityInput = z.infer<typeof ActivityCreateBody>;
export type ActivityPatch = z.infer<typeof ActivityPatchBody>;

/* ── The list's search and filters ─────────────────────────────────────────── */

export const ACTIVITY_PAGE_SIZE = 25;

export type ActivityFilter = {
  q: string;
  /** Date range, both ends included. */
  from: string;
  to: string;
  /** Any of these team members. */
  members: string[];
  /** An entry holding a task in any of these statuses. */
  statuses: ActivityStatus[];
  page: number;
};

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => ((Array.isArray(v) ? v[0] : v) ?? "").trim();

/**
 * URL params → filter: `q`, `activity_from`, `activity_to`, `member` (ids,
 * comma-separated), `status`, `page`. A value that is not a date, an id or a
 * status is ignored; dates picked backwards are swapped.
 */
export function parseActivityFilter(params: Params): ActivityFilter {
  const date = (v: string) => (isRealDate(v) ? v : "");
  let from = date(one(params.activity_from));
  let to = date(one(params.activity_to));
  if (from && to && from > to) [from, to] = [to, from];
  const page = Number.parseInt(one(params.page), 10);
  return {
    q: one(params.q).slice(0, 100),
    from,
    to,
    members: one(params.member).split(",").filter(isUuid).slice(0, 100),
    statuses: one(params.status).split(",").filter((s): s is ActivityStatus => (ACTIVITY_STATUSES as readonly string[]).includes(s)),
    page: Number.isFinite(page) && page > 1 ? page : 1,
  };
}

/** Whether the list is narrowed at all (the page number is not a narrowing). */
export function isFiltered(f: ActivityFilter): boolean {
  return !!(f.q || f.from || f.to || f.members.length || f.statuses.length);
}
