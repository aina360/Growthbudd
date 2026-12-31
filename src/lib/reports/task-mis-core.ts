/**
 * Task MIS (flag taskMis, Investment Options 2026-12-26): the tables of
 * /dashboard/reports/task-mis and of its Excel file, from one set of rows.
 * Pure — the reading is in task-mis.ts.
 */
import type { ReportColumn } from "@/components/reports/ReportTable";
import { humanise } from "@/lib/format";
import { REQUEST_TYPE_BY_KEY, type TaskCategory } from "@/lib/tasks/request-types";
import { TASK_CATEGORIES, TASK_CATEGORY_NAME } from "@/lib/tasks/category-sql";

export const TASK_MIS_FLAG = "taskMis";

/** One line of one table, as counted by the database. */
export type MisRow = {
  dim: "total" | "type" | "request" | "person" | "branch" | "platform";
  id: string | null;
  name: string | null;
  received: number;
  completed: number;
  /** Of the completed, those that had a due date, and those done by it. */
  with_due: number;
  on_time: number;
  days: number | null;
  open: number;
  overdue: number;
  amount: number;
};
export type MisMonth = { month: string; received: number; completed: number; amount: number };

export const parseCategory = (v: string | undefined): TaskCategory | null =>
  (TASK_CATEGORIES as readonly string[]).includes(v ?? "") ? (v as TaskCategory) : null;

/** Share finished by the due date; null when nothing finished had one. */
export const onTimePct = (r: Pick<MisRow, "with_due" | "on_time">) => (r.with_due ? Math.round((r.on_time / r.with_due) * 1000) / 10 : null);
export const roundDays = (d: number | null) => (d == null ? null : Math.round(d * 10) / 10);

const COMMON: ReportColumn[] = [
  { key: "received", label: "Received", format: "number" },
  { key: "completed", label: "Completed", format: "number" },
  { key: "open", label: "Open now", format: "number" },
  { key: "overdue", label: "Overdue now", format: "number" },
  { key: "onTime", label: "Done on time", format: "pct" },
  { key: "days", label: "Typical time (days)", format: "number" },
  { key: "amount", label: "Amount completed", format: "inr" },
];
export const misColumns = (label: string, link?: ReportColumn["link"]): ReportColumn[] => [{ key: "name", label, ...(link ? { link } : {}) }, ...COMMON];

export type MisLine = { id: string | null; name: string; received: number; completed: number; open: number; overdue: number; onTime: number | null; days: number | null; amount: number | null };

function nameOf(r: MisRow): string {
  if (r.dim === "request") return r.id ? REQUEST_TYPE_BY_KEY[r.id]?.label ?? humanise(r.id) : "Not set";
  if (r.dim === "person") return r.name ?? "Unassigned";
  if (r.dim === "branch") return r.name ?? "No branch";
  return r.name ?? "Not set";
}

export function misLines(rows: MisRow[], dim: MisRow["dim"]): MisLine[] {
  const lines = rows.filter((r) => r.dim === dim).map((r) => ({
    id: r.id, name: nameOf(r), received: r.received, completed: r.completed, open: r.open, overdue: r.overdue,
    onTime: onTimePct(r), days: roundDays(r.days), amount: r.amount || null,
  }));
  if (dim === "type") {
    const at = (n: string) => TASK_CATEGORIES.findIndex((c) => TASK_CATEGORY_NAME[c] === n);
    return lines.sort((a, b) => at(a.name) - at(b.name));
  }
  return lines.sort((a, b) => b.received + b.open - (a.received + a.open) || a.name.localeCompare(b.name));
}

/** The twelve months ending with `last` ("2026-12"), oldest first; a month with nothing is zeros. */
export function monthRows(rows: MisMonth[], last: string): MisMonth[] {
  const by = new Map(rows.map((r) => [r.month, r]));
  const [y, m] = last.split("-").map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const key = new Date(Date.UTC(y, m - 1 - (11 - i), 1)).toISOString().slice(0, 7);
    return by.get(key) ?? { month: key, received: 0, completed: 0, amount: 0 };
  });
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthName = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;

/** The tables in the order they are shown; one with a single line is not worth a table. */
export function misTables(rows: MisRow[]): { key: Exclude<MisRow["dim"], "total">; title: string; label: string; lines: MisLine[] }[] {
  const branches = misLines(rows, "branch");
  const platforms = misLines(rows, "platform");
  return [
    { key: "type" as const, title: "By type of task", label: "Type of task", lines: misLines(rows, "type") },
    { key: "request" as const, title: "By request", label: "Request", lines: misLines(rows, "request") },
    { key: "person" as const, title: "By team member", label: "Team member", lines: misLines(rows, "person") },
    ...(branches.length > 1 ? [{ key: "branch" as const, title: "By branch", label: "Branch", lines: branches }] : []),
    ...(platforms.some((p) => p.id) ? [{ key: "platform" as const, title: "Financial requests by platform", label: "Platform", lines: platforms }] : []),
  ];
}
