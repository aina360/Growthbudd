/**
 * What is open with a client — the Overview tab's tasks and meetings. Pure,
 * so the rules are tested without a screen.
 *
 * Tasks come from GET /api/investors/[id]/full, which reads BOTH links a task
 * has to a client (related_investor_id, or subject investor — CLAUDE.md "A task
 * reaches a client through TWO links"). Meetings are the client's own or ones
 * they attend; "upcoming" is from the start of today in India to 30 days on.
 */

const CLOSED_TASK = new Set(["completed", "cancelled"]);
/** A meeting still to happen (the CRM's REVIEW_MEETING_STATUSES minus the ended ones). */
const LIVE_MEETING = new Set(["scheduled", "confirmed", "in_progress", "rescheduled"]);

const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
/** 00:00 today in India, as an instant. */
export function istDayStart(now: Date): number {
  return Math.floor((now.getTime() + IST_MS) / DAY_MS) * DAY_MS - IST_MS;
}

const time = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const t = new Date(v as any).getTime();
  return Number.isFinite(t) ? t : null;
};

export interface ClientTaskLike { id?: string; status?: string | null; dueAt?: string | null; createdAt?: string | null }

/** Open tasks, the soonest due first; undated ones after, newest first. */
export function openClientTasks<T extends ClientTaskLike>(tasks: readonly T[] | null | undefined): T[] {
  return (Array.isArray(tasks) ? tasks : [])
    .filter((t) => t != null && !!t.id)
    .filter((t) => !CLOSED_TASK.has(String(t.status ?? "open")))
    .sort((a, b) => {
      const da = time(a.dueAt), db = time(b.dueAt);
      if (da != null && db != null) return da - db;
      if (da != null) return -1;
      if (db != null) return 1;
      return (time(b.createdAt) ?? 0) - (time(a.createdAt) ?? 0);
    });
}

/** Overdue = due before now. A task with no due date is never overdue. */
export function isOverdue(t: ClientTaskLike, now: Date = new Date()): boolean {
  const d = time(t.dueAt);
  return d != null && d < now.getTime();
}

export interface MeetingLike { id?: string; status?: string | null; meetingDate?: string | null }

/** Meetings still to happen, from today (India) to `days` ahead, soonest first. */
export function upcomingMeetings<T extends MeetingLike>(meetings: readonly T[] | null | undefined, now: Date = new Date(), days = 30): T[] {
  const from = istDayStart(now);
  const to = now.getTime() + days * DAY_MS;
  return (Array.isArray(meetings) ? meetings : [])
    .filter((m) => m != null && !!m.id)
    .filter((m) => LIVE_MEETING.has(String(m.status ?? "scheduled")))
    .filter((m) => {
      const t = time(m.meetingDate);
      return t != null && t >= from && t <= to;
    })
    .sort((a, b) => (time(a.meetingDate) ?? 0) - (time(b.meetingDate) ?? 0));
}

export interface TaskAccessLike {
  assigneeId?: string | null;
  createdById?: string | null;
  collaboratorIds?: unknown;
  meta?: { checklist?: Array<{ assigneeId?: string | null }> | null } | null;
}

/**
 * Whether the quick-complete button is offered — the task PATCH's own rule:
 * task.edit.all reaches any task in scope; task.edit.assigned only one the
 * person is assigned to, created, works on, or holds a sub-task of.
 */
export function canCompleteTask(t: TaskAccessLike, userId: string | null | undefined, caps: readonly string[] | null | undefined): boolean {
  const has = (c: string) => !!caps?.includes(c);
  if (has("task.edit.all")) return true;
  if (!has("task.edit.assigned") || !userId) return false;
  if (t.assigneeId === userId || t.createdById === userId) return true;
  if (Array.isArray(t.collaboratorIds) && t.collaboratorIds.includes(userId)) return true;
  const checklist = t.meta?.checklist;
  return Array.isArray(checklist) && checklist.some((i) => i?.assigneeId === userId);
}
