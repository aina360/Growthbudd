/**
 * Task payloads made safe to render. GET /api/tasks[/id] hands back the raw row
 * — `meta` is free jsonb that imports (Zoho, Excel) and older app versions wrote
 * in other shapes — so every list the task page maps over is an array, every
 * label is a string and every amount a number (or absent) before a screen sees
 * it. Pure and idempotent; used in the queries' `select`.
 */

import { arr, bool, idStr, isObj, num, oneOf, str, strArr, type Obj } from "../work/coerce";
import type { ChecklistItem, InfoRequest, Task, TaskComment, TaskLink, TaskRequest } from "./api";
import type { TaskAttachment } from "./attachments";
import type { RequestLine } from "./request-lines";

const CHECK_STATES = ["not_started", "in_progress", "completed", "assigned_to_other"] as const;
const APPROVAL = ["pending", "approved", "rejected"] as const;
const LINK_KINDS = ["client", "lead", "meeting", "request"] as const;

/** Sub-tasks: a bare string becomes an item; anything without text is dropped. Ids are unique. */
export function normalizeChecklist(v: unknown): ChecklistItem[] {
  const seen = new Set<string>();
  const out: ChecklistItem[] = [];
  arr(v).forEach((raw, i) => {
    const c: Obj = typeof raw === "string" ? { text: raw } : isObj(raw) ? raw : {};
    const text = str(c.text) ?? str(c.title) ?? str(c.label);
    if (!text) return;
    let id = idStr(c.id) ?? `item-${i}`;
    while (seen.has(id)) id = `${id}-${i}`;
    seen.add(id);
    const status = oneOf(c.status, CHECK_STATES) ?? undefined;
    out.push({
      ...c,
      id,
      text,
      status,
      done: bool(c.done) || status === "completed",
      doneAt: str(c.doneAt),
      actionDate: str(c.actionDate),
      remark: str(c.remark),
      assigneeId: idStr(c.assigneeId),
      assigneeName: str(c.assigneeName),
    } as ChecklistItem);
  });
  return out;
}

function normalizeInfoRequest(v: unknown): InfoRequest | null {
  if (!isObj(v)) return null;
  const question = str(v.question);
  if (!question) return null;
  return {
    ...v,
    question,
    askedById: idStr(v.askedById) ?? "",
    askedByName: str(v.askedByName),
    askedToId: idStr(v.askedToId) ?? "",
    askedToName: str(v.askedToName),
    askedAt: str(v.askedAt) ?? "",
    answer: str(v.answer),
    answeredAt: str(v.answeredAt),
  } as InfoRequest;
}

function normalizeLine(v: unknown): RequestLine | null {
  if (!isObj(v)) return null;
  return {
    ...v,
    investorId: idStr(v.investorId) ?? "",
    investorName: str(v.investorName) ?? "",
    requestKey: str(v.requestKey) ?? "",
    schemeName: str(v.schemeName) ?? undefined,
    fromSchemeName: str(v.fromSchemeName) ?? undefined,
    amount: num(v.amount) ?? undefined,
    units: num(v.units) ?? undefined,
    allUnits: bool(v.allUnits),
    folio: str(v.folio) ?? undefined,
    sipDay: str(v.sipDay) ?? undefined,
    frequency: str(v.frequency) ?? undefined,
    mode: oneOf(v.mode, ["online", "offline", "physical"] as const) ?? undefined,
    note: str(v.note) ?? undefined,
  } as RequestLine;
}

function normalizeRequest(v: unknown): TaskRequest | null {
  if (!isObj(v)) return null;
  return {
    ...v,
    kycMode: str(v.kycMode) ?? undefined,
    folio: str(v.folio) ?? undefined,
    rows: arr(v.rows).filter(isObj).map((r) => ({
      ...r,
      schemeName: str(r.schemeName) ?? undefined,
      fromSchemeName: str(r.fromSchemeName) ?? undefined,
      amount: num(r.amount) ?? undefined,
      units: num(r.units) ?? undefined,
      allUnits: bool(r.allUnits),
      folio: str(r.folio) ?? undefined,
      sipDay: str(r.sipDay) ?? undefined,
      frequency: str(r.frequency) ?? undefined,
    })),
    lines: arr(v.lines).map(normalizeLine).filter((l): l is RequestLine => !!l),
  };
}

function normalizeSops(v: unknown): NonNullable<Task["sops"]> {
  return arr(v).filter(isObj).map((s, i) => ({
    ...s,
    sopId: idStr(s.sopId) ?? `sop-${i}`,
    key: str(s.key) ?? "",
    title: str(s.title) ?? "Procedure",
    category: str(s.category),
    versionNumber: num(s.versionNumber) ?? 0,
    markdown: str(s.markdown) ?? "",
    matched: str(s.matched) ?? "",
  }));
}

/** One task, list row or full record. */
export function normalizeTask(raw: unknown): Task {
  const t: Obj = isObj(raw) ? raw : {};
  const meta = isObj(t.meta) ? t.meta : null;
  return {
    ...t,
    id: idStr(t.id) ?? "",
    title: str(t.title),
    description: str(t.description),
    type: str(t.type),
    priority: str(t.priority),
    status: str(t.status),
    department: str(t.department),
    dueAt: str(t.dueAt),
    slaDueAt: str(t.slaDueAt),
    completedAt: str(t.completedAt),
    entryDate: str(t.entryDate),
    createdAt: str(t.createdAt),
    assigneeId: idStr(t.assigneeId),
    assignee: str(t.assignee),
    createdById: idStr(t.createdById),
    collaboratorIds: strArr(t.collaboratorIds),
    subjectType: str(t.subjectType),
    subjectId: idStr(t.subjectId),
    relatedInvestorId: idStr(t.relatedInvestorId),
    relatedLeadId: idStr(t.relatedLeadId),
    relatedServiceRequestId: idStr(t.relatedServiceRequestId),
    relatedMeetingId: idStr(t.relatedMeetingId),
    investorName: str(t.investorName),
    leadName: str(t.leadName),
    remarks: str(t.remarks),
    recurrence: str(t.recurrence),
    requiresApproval: bool(t.requiresApproval),
    approvalStatus: oneOf(t.approvalStatus, APPROVAL),
    approvalNote: str(t.approvalNote),
    meta: meta
      ? {
          ...meta,
          checklist: normalizeChecklist(meta.checklist),
          infoRequest: normalizeInfoRequest(meta.infoRequest),
          request: normalizeRequest(meta.request),
          boValue: num(meta.boValue) ?? undefined,
          boChannel: str(meta.boChannel) ?? undefined,
          businessEntryId: idStr(meta.businessEntryId),
        }
      : null,
    sops: normalizeSops(t.sops),
  } as Task;
}

/** A page of the task list: rows with no id are dropped (they cannot be opened or keyed). */
export function normalizeTaskPage(raw: unknown): { tasks: Task[]; total: number } {
  const p: Obj = isObj(raw) ? raw : {};
  const tasks = arr(p.tasks).map(normalizeTask).filter((t) => t.id);
  return { ...p, tasks, total: num(p.total) ?? tasks.length };
}

export function normalizeComments(v: unknown): TaskComment[] {
  return arr(v).filter(isObj).map((c, i) => ({
    ...c,
    id: idStr(c.id) ?? `comment-${i}`,
    body: str(c.body) ?? "",
    authorId: idStr(c.authorId) ?? "",
    authorName: str(c.authorName),
    createdAt: str(c.createdAt) ?? "",
    updatedAt: str(c.updatedAt),
    mentions: strArr(c.mentions),
  }));
}

export function normalizeAttachments(v: unknown): TaskAttachment[] {
  return arr(v).filter(isObj).filter((a) => idStr(a.id)).map((a) => ({
    ...a,
    id: idStr(a.id)!,
    fileName: str(a.fileName) ?? "File",
    contentType: str(a.contentType),
    sizeBytes: num(a.sizeBytes),
    uploadedBy: idStr(a.uploadedBy),
    uploaderName: str(a.uploaderName),
    createdAt: str(a.createdAt) ?? "",
  }));
}

export function normalizeRelated(v: unknown): { links: TaskLink[]; canEdit: boolean } {
  const r: Obj = isObj(v) ? v : {};
  const links = arr(r.links).filter(isObj).flatMap((l): TaskLink[] => {
    const kind = oneOf(l.kind, LINK_KINDS);
    const id = idStr(l.id);
    if (!kind || !id) return [];
    return [{ kind, id, name: str(l.name) ?? "—", sub: str(l.sub), href: str(l.href) ?? "#", fixed: bool(l.fixed) }];
  });
  return { links, canEdit: bool(r.canEdit) };
}

/** A count the server did not send is unknown (null), not zero. */
export function normalizeKpis(v: unknown): { open: number | null; today: number | null; overdue: number | null; slaRisk: number | null } {
  const k: Obj = isObj(v) ? v : {};
  return { open: num(k.open), today: num(k.today), overdue: num(k.overdue), slaRisk: num(k.slaRisk) };
}
