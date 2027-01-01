/**
 * Cloning a task: what the copy is created with, as a POST /api/tasks body, so it goes through
 * every rule a new task does. Pure; tested.
 *
 * Copied: the task as typed — what, who it is for and with, priority, due date, requests,
 * sub-tasks, tags. Not copied: how far it got (status, ticked sub-tasks, each row's Completed /
 * Rejected), its comments, files and history, a repeat (the copy would start a second series,
 * and the task page cannot switch one off), and anything that ties it to a journey or a booked
 * entry.
 */

import { requestClientId } from "./request-edit";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const text = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

export type CloneSource = {
  title: string;
  description?: string | null;
  remarks?: string | null;
  type: string;
  priority: string;
  subjectType?: string | null;
  subjectId?: string | null;
  relatedInvestorId?: string | null;
  relatedLeadId?: string | null;
  relatedServiceRequestId?: string | null;
  relatedMeetingId?: string | null;
  companyContactId?: string | null;
  department?: string | null;
  assigneeId?: string | null;
  collaboratorIds?: string[] | null;
  dueAt?: Date | string | null;
  remindAt?: Date | string | null;
  requiresApproval?: boolean | null;
  estimateMinutes?: number | null;
  tags?: string[] | null;
  meta?: unknown;
};

/** A request (its rows, lines or flat fields) with every transaction back to Pending. */
function pendingRequest(request: unknown): Obj | undefined {
  const r = obj(request);
  if (!Object.keys(r).length) return undefined;
  const pending = (x: unknown) => {
    const { txnStatus: _s, booked: _b, ...rest } = obj(x);
    return rest;
  };
  const out = pending(r);
  for (const key of ["lines", "rows"] as const) {
    if (Array.isArray(r[key])) out[key] = (r[key] as unknown[]).map(pending);
  }
  return out;
}

/**
 * `active` are the firm's active team members: someone who has left is not given the copy — the
 * person cloning takes it, and they drop off its collaborators and sub-tasks.
 */
export function cloneTaskBody(task: CloneSource, opts: { userId: string; active: ReadonlySet<string>; now?: Date }): Obj {
  const meta = obj(task.meta);
  const now = opts.now ?? new Date();
  const there = (id: unknown): id is string => typeof id === "string" && opts.active.has(id);
  const assigneeId = there(task.assigneeId) ? task.assigneeId : opts.userId;
  const iso = (v: Date | string | null | undefined) => (v ? new Date(v).toISOString() : undefined);

  const checklist = (Array.isArray(meta.checklist) ? (meta.checklist as unknown[]).map(obj) : [])
    .filter((c) => text(c.text))
    .map((c, i) => ({
      id: text(c.id) ?? `c${i + 1}`,
      text: c.text,
      done: false,
      ...(there(c.assigneeId) ? { assigneeId: c.assigneeId } : {}),
      ...(/^\d{4}-\d{2}-\d{2}$/.test(String(c.actionDate ?? "")) ? { actionDate: c.actionDate } : {}),
    }));

  const request = pendingRequest(meta.request);
  const remindAt = task.remindAt && new Date(task.remindAt) > now ? iso(task.remindAt) : undefined;
  const boValue = meta.boValue != null && Number.isFinite(Number(meta.boValue)) ? Number(meta.boValue) : undefined;

  const body: Obj = {
    title: task.title,
    description: task.description ?? undefined,
    remarks: task.remarks ?? undefined,
    type: task.type,
    priority: task.priority,
    status: "open",
    subjectType: task.subjectType ?? undefined,
    subjectId: task.subjectId ?? undefined,
    // The request table is for a client: an older task may hold them only as its subject.
    relatedInvestorId: (Array.isArray(request?.lines) ? requestClientId(task) : task.relatedInvestorId) ?? undefined,
    relatedLeadId: task.relatedLeadId ?? undefined,
    relatedServiceRequestId: task.relatedServiceRequestId ?? undefined,
    relatedMeetingId: task.relatedMeetingId ?? undefined,
    companyContactId: task.companyContactId ?? undefined,
    department: task.department ?? undefined,
    assigneeId,
    collaboratorIds: (task.collaboratorIds ?? []).filter((id) => there(id) && id !== assigneeId),
    dueAt: iso(task.dueAt),
    remindAt,
    requiresApproval: task.requiresApproval || undefined,
    estimateMinutes: task.estimateMinutes ?? undefined,
    tags: task.tags?.length ? task.tags : undefined,
    checklist: checklist.length ? checklist : undefined,
    boParticular: text(meta.boParticular),
    boChannel: text(meta.boChannel),
    boValue,
    request,
    templateId: text(meta.templateId),
    proposalId: text(meta.proposalId),
  };
  return Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined));
}
