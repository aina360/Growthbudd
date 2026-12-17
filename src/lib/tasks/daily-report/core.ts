/**
 * The daily task report (Investment Options, 2026-12-17): what was on each team member's plate on
 * one India day, a summary per member, and what is still pending today.
 *
 * Pure — the dates, who may download it and every figure in it are decided here.
 */

export const DAILY_TASK_REPORT_FLAG = "dailyTaskReport";
export const DAILY_TASK_REPORT_CAP = "task.report.download";

const IST_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** YYYY-MM-DD of this moment in India. */
export function indiaDay(at: Date = new Date()): string {
  return new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);
}

/** The India hour (0–23) of this moment. */
export function indiaHour(at: Date = new Date()): number {
  return new Date(at.getTime() + IST_MS).getUTCHours();
}

export function previousDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
}

/** A real calendar date that has begun in India — a report cannot be asked for a day to come. */
export function isReportDay(day: unknown, today: string = indiaDay()): day is string {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const t = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day && day <= today && day >= "2000-01-01";
}

/** "16 Dec 2026" — or "—" for no date. */
export function showDay(day: string | null | undefined): string {
  if (!day) return "—";
  const [y, m, d] = day.split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${MONTHS[m - 1]} ${y}`;
}

/**
 * Owner / Admin logins of a firm with the report switched on. The permission
 * ("Download daily task report") can be unticked for one admin under Customize Access Permissions:
 * an owner passes every other check whatever their list says, so this one reads the list itself.
 */
export function mayDownloadDailyReport(v: {
  flagOn: boolean;
  roles: string[] | undefined;
  permissions?: string[] | null;
}): boolean {
  if (!v.flagOn || !v.roles?.includes("owner")) return false;
  return !v.permissions?.length || v.permissions.includes(DAILY_TASK_REPORT_CAP);
}

export type ReportTaskRow = {
  id: string;
  title: string;
  assignedOn: string | null;
  dueOn: string | null;
  /** India day it was completed, if it has been. */
  completedOn: string | null;
  status: string;
  assigneeId: string | null;
  createdById: string | null;
};

export type ReportMember = { id: string; name: string; active: boolean };

export type PendingCount = { memberId: string | null; pending: number; overdue: number; oldestDueOn: string | null };

export type ReportLine = {
  title: string;
  assignedOn: string | null;
  dueOn: string | null;
  assignedBy: string;
  assignedTo: string;
  status: string;
  completed: boolean;
  /** Not completed by the end of the report day, and due on or before it. */
  late: boolean;
};

export type MemberSection = { memberId: string | null; name: string; completed: number; pending: number; lines: ReportLine[] };

export type SummaryRow = { name: string; assignedBy: number; assignedTo: number; completed: number; pending: number };

export type PendingRow = { name: string; pending: number; overdue: number; oldestDueOn: string | null };

export type DailyReport = {
  date: string;
  sections: MemberSection[];
  summary: SummaryRow[];
  summaryTotal: SummaryRow;
  pending: PendingRow[];
  pendingTotal: PendingRow;
  totalTasks: number;
};

const NO_ASSIGNEE = "Unassigned";
const NO_CREATOR = "System (automatic)";
const GONE = "Former member";

const STATUS_WORDS: Record<string, string> = { open: "Pending", in_progress: "In progress", blocked: "Blocked" };

/**
 * A task's status AT THE END of the report day, so a report asked for again later says the same
 * thing. One completed afterwards was still pending then, and says when it was done.
 */
export function statusOnDay(t: Pick<ReportTaskRow, "status" | "completedOn">, day: string): { label: string; completed: boolean } {
  if (t.status === "completed") {
    if (!t.completedOn || t.completedOn <= day) return { label: "Completed", completed: true };
    return { label: `Pending (done ${showDay(t.completedOn).slice(0, 6)})`, completed: false };
  }
  return { label: STATUS_WORDS[t.status] ?? t.status, completed: false };
}

export function buildDailyReport(
  date: string,
  tasks: ReportTaskRow[],
  members: ReportMember[],
  pending: PendingCount[],
): DailyReport {
  const byId = new Map(members.map((m) => [m.id, m]));
  const nameOf = (id: string | null, none: string) =>
    id === null ? none : byId.has(id) ? `${byId.get(id)!.name}${byId.get(id)!.active ? "" : " (inactive)"}` : GONE;

  // Every active member has a row, with zeros; someone who has left only while a task names them.
  const named = new Set<string>();
  for (const t of tasks) {
    if (t.assigneeId) named.add(t.assigneeId);
    if (t.createdById) named.add(t.createdById);
  }
  for (const p of pending) if (p.memberId) named.add(p.memberId);
  const everyone = [
    ...members.filter((m) => m.active || named.has(m.id)).map((m) => m.id),
    ...[...named].filter((id) => !byId.has(id)),
  ].sort((a, b) => nameOf(a, "").localeCompare(nameOf(b, "")));

  const lines = tasks.map((t) => {
    const s = statusOnDay(t, date);
    return {
      assigneeId: t.assigneeId,
      createdById: t.createdById,
      line: {
        title: t.title,
        assignedOn: t.assignedOn,
        dueOn: t.dueOn,
        assignedBy: nameOf(t.createdById, NO_CREATOR),
        assignedTo: nameOf(t.assigneeId, NO_ASSIGNEE),
        status: s.label,
        completed: s.completed,
        late: !s.completed && t.dueOn !== null && t.dueOn <= date,
      } satisfies ReportLine,
    };
  });

  const order = (a: ReportLine, b: ReportLine) =>
    Number(a.completed) - Number(b.completed) ||
    (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") ||
    a.title.localeCompare(b.title);

  const sections: MemberSection[] = [];
  for (const memberId of [...everyone, null]) {
    const own = lines.filter((l) => l.assigneeId === memberId).map((l) => l.line).sort(order);
    if (!own.length) continue;
    const completed = own.filter((l) => l.completed).length;
    sections.push({ memberId, name: nameOf(memberId, NO_ASSIGNEE), completed, pending: own.length - completed, lines: own });
  }

  const summaryFor = (id: string | null, name: string): SummaryRow => {
    const to = lines.filter((l) => l.assigneeId === id);
    const completed = to.filter((l) => l.line.completed).length;
    return {
      name,
      assignedBy: lines.filter((l) => l.createdById === id).length,
      assignedTo: to.length,
      completed,
      pending: to.length - completed,
    };
  };
  const summary = everyone.map((id) => summaryFor(id, nameOf(id, "")));
  // Work nobody created by hand, or nobody holds, still has to add up.
  const unowned = summaryFor(null, "");
  if (unowned.assignedBy) summary.push({ name: NO_CREATOR, assignedBy: unowned.assignedBy, assignedTo: 0, completed: 0, pending: 0 });
  if (unowned.assignedTo) summary.push({ ...unowned, name: NO_ASSIGNEE, assignedBy: 0 });
  const summaryTotal = summary.reduce<SummaryRow>(
    (t, r) => ({
      name: "Total",
      assignedBy: t.assignedBy + r.assignedBy,
      assignedTo: t.assignedTo + r.assignedTo,
      completed: t.completed + r.completed,
      pending: t.pending + r.pending,
    }),
    { name: "Total", assignedBy: 0, assignedTo: 0, completed: 0, pending: 0 },
  );

  const counts = new Map(pending.map((p) => [p.memberId, p]));
  const pendingRow = (id: string | null, name: string): PendingRow => ({
    name,
    pending: counts.get(id)?.pending ?? 0,
    overdue: counts.get(id)?.overdue ?? 0,
    oldestDueOn: counts.get(id)?.oldestDueOn ?? null,
  });
  const pendingRows = everyone.map((id) => pendingRow(id, nameOf(id, "")));
  if (counts.get(null)?.pending) pendingRows.push(pendingRow(null, NO_ASSIGNEE));
  pendingRows.sort((a, b) => b.pending - a.pending || a.name.localeCompare(b.name));
  const pendingTotal = pendingRows.reduce<PendingRow>(
    (t, r) => ({
      name: "Total",
      pending: t.pending + r.pending,
      overdue: t.overdue + r.overdue,
      oldestDueOn: r.oldestDueOn && (!t.oldestDueOn || r.oldestDueOn < t.oldestDueOn) ? r.oldestDueOn : t.oldestDueOn,
    }),
    { name: "Total", pending: 0, overdue: 0, oldestDueOn: null },
  );

  return { date, sections, summary, summaryTotal, pending: pendingRows, pendingTotal, totalTasks: tasks.length };
}

export function dailyReportFileName(date: string): string {
  return `daily-task-report-${date}.pdf`;
}
