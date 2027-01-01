/**
 * A Financial task's work status (We Care, 2026-12-16; flag
 * `taskFinancialWorkStatus`): the seven steps the firm's team used in Zoho's
 * Task Tracker, picked in place of the plain status on a Financial task.
 *
 * Each step sits ON TOP of the task's own status (tasks.status), which every
 * list, dashboard, reminder and report keeps reading, so nothing else changes:
 *
 *   Started            → open
 *   In Process         → in progress
 *   Link Sent          → in progress
 *   Link Approved      → completed   (the firm's rule of 2026-11-18)
 *   Link Not Approved  → cancelled   + a reason
 *   Not Solved         → cancelled   + a reason
 *   Rejected           → cancelled   + a reason
 *
 * The same mapping the Zoho importer uses (lib/imports/zoho/modules.ts
 * TASK_STATUS), so an imported task and one worked in Aina read alike.
 *
 * Stored on the task: meta.workStatus (the key) and meta.workStatusReason. A
 * task imported from Zoho carries Zoho's word in meta.zohoStatus, read when
 * no step was picked in Aina. A stored step counts only while it agrees with
 * the task's status (`workStatusOf`) — a task completed with the Complete
 * button no longer reads "Link Sent". Plain module, safe on both sides.
 */

import { categoryOfType, MULTI_FINANCIAL } from "@/lib/tasks/request-types";

export const TASK_WORK_STATUS_FLAG = "taskFinancialWorkStatus";

export type TaskStatus = "open" | "in_progress" | "blocked" | "completed" | "cancelled";

export const WORK_STATUSES = [
  { key: "started", label: "Started", status: "open", reason: false },
  { key: "in_process", label: "In Process", status: "in_progress", reason: false },
  { key: "link_sent", label: "Link Sent", status: "in_progress", reason: false },
  { key: "link_approved", label: "Link Approved", status: "completed", reason: false },
  { key: "link_not_approved", label: "Link Not Approved", status: "cancelled", reason: true },
  { key: "not_solved", label: "Not Solved", status: "cancelled", reason: true },
  { key: "rejected", label: "Rejected", status: "cancelled", reason: true },
] as const satisfies ReadonlyArray<{ key: string; label: string; status: TaskStatus; reason: boolean }>;

export type WorkStatusKey = (typeof WORK_STATUSES)[number]["key"];
export const WORK_STATUS_KEYS = WORK_STATUSES.map((w) => w.key) as [WorkStatusKey, ...WorkStatusKey[]];

const BY_KEY = new Map<string, (typeof WORK_STATUSES)[number]>(WORK_STATUSES.map((w) => [w.key, w]));
const BY_LABEL = new Map<string, (typeof WORK_STATUSES)[number]>(WORK_STATUSES.map((w) => [w.label.toLowerCase(), w]));

export function workStatusLabel(key: string): string {
  return BY_KEY.get(key)?.label ?? (key === "completed" ? "Completed" : key);
}
export function workStatusNeedsReason(key: string): boolean {
  return BY_KEY.get(key)?.reason === true;
}
/** The task status a step puts the task in. */
export function statusForWorkStatus(key: WorkStatusKey): TaskStatus {
  return BY_KEY.get(key)!.status;
}

/** Open, in progress and blocked are one "still being worked" group. */
const group = (s: string) => (s === "completed" ? "done" : s === "cancelled" ? "closed" : "active");

/** A Financial task: a financial request (one or several), the old bare
 *  `financial` type, or a Zoho task whose Type of Request was Financial. */
export function isFinancialTask(t: { type?: string | null; meta?: unknown }): boolean {
  if (t.type === MULTI_FINANCIAL || categoryOfType(t.type) === "financial") return true;
  const m = (t.meta ?? {}) as Record<string, unknown>;
  return typeof m.zohoType === "string" && m.zohoType.trim().toLowerCase() === "financial";
}

/**
 * The step a task reads as now: the one picked in Aina, else Zoho's word, as
 * long as it agrees with the task's status; otherwise the plain status's own
 * word (open → Started, in progress / blocked → In Process, cancelled → Not
 * Solved, completed → "completed", which is not one of the seven).
 */
export function workStatusOf(t: { status: string; meta?: unknown }): WorkStatusKey | "completed" {
  const m = (t.meta ?? {}) as Record<string, unknown>;
  const picked = typeof m.workStatus === "string" ? BY_KEY.get(m.workStatus) : undefined;
  const zoho = typeof m.zohoStatus === "string" ? BY_LABEL.get(m.zohoStatus.trim().toLowerCase()) : undefined;
  for (const w of [picked, zoho]) if (w && group(w.status) === group(t.status)) return w.key;
  if (t.status === "completed") return "completed";
  if (t.status === "cancelled") return "not_solved";
  if (t.status === "open") return "started";
  return "in_process";
}

/**
 * On a task that is not Financial (flag taskAllWorkStatus): the step it reads
 * as, or null for its plain status. Stricter than `workStatusOf`: its box holds
 * the plain statuses too, so a step counts only while the task's status is
 * exactly the step's own. meta.workStatus "" = a plain status picked since, so
 * Zoho's word is not read again.
 */
export function stepShown(t: { status: string; meta?: unknown }): WorkStatusKey | null {
  const m = (t.meta ?? {}) as Record<string, unknown>;
  const step = typeof m.workStatus === "string" ? BY_KEY.get(m.workStatus)
    : typeof m.zohoStatus === "string" ? BY_LABEL.get(m.zohoStatus.trim().toLowerCase())
    : undefined;
  return step && step.status === t.status ? step.key : null;
}

/** True when the step was picked in Aina (not read from Zoho or the status). */
export function workStatusPicked(t: { status: string; meta?: unknown }): boolean {
  const m = (t.meta ?? {}) as Record<string, unknown>;
  return typeof m.workStatus === "string" && workStatusOf(t) === m.workStatus;
}
