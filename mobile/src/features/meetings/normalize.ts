/**
 * Meeting payloads made safe to render and to save. /api/review-meetings is raw
 * SQL (snake_case, numerics as strings) and attendees / action items /
 * attachments are jsonb that imports and older versions wrote in other shapes:
 * a bare string, a missing name, an unknown kind. Pure and idempotent.
 */

import { arr, idStr, isObj, num, oneOf, str, type Obj } from "../work/coerce";
import type { AttendeeKind, Meeting, MeetingActionItem, MeetingAttendee, MeetingStats } from "./api";

const KINDS: readonly AttendeeKind[] = ["client", "lead", "user", "guest"];
const ROLES = ["rm", "investor", "spouse", "family", "ca", "amc_rm", "sub_distributor", "back_office", "compliance", "other"] as const;

/** Attendees with a name; a looked-up kind only when it is one the CRM knows. */
export function normalizeAttendees(v: unknown): MeetingAttendee[] {
  return arr(v).flatMap((raw): MeetingAttendee[] => {
    const a: Obj = typeof raw === "string" ? { name: raw } : isObj(raw) ? raw : {};
    const name = str(a.name);
    if (!name) return [];
    const kind = oneOf(a.kind, KINDS) ?? undefined;
    const refId = idStr(a.refId) ?? undefined;
    const notes = str(a.notes)?.slice(0, 500) ?? undefined;
    return [{
      name: name.slice(0, 120),
      role: oneOf(a.role, ROLES) ?? (kind === "user" ? "rm" : kind === "client" ? "investor" : "other"),
      isExternal: typeof a.isExternal === "boolean" ? a.isExternal : kind !== "user",
      ...(notes ? { notes } : {}),
      ...(kind ? { kind } : {}),
      ...(refId ? { refId } : {}),
    }];
  });
}

/** Action items: a title (a bare string counts), an optional owner, date and task. */
export function normalizeActionItems(v: unknown): MeetingActionItem[] {
  return arr(v).flatMap((raw): MeetingActionItem[] => {
    const it: Obj = typeof raw === "string" ? { title: raw } : isObj(raw) ? raw : {};
    const title = str(it.title) ?? str(it.text) ?? "";
    const assigneeId = idStr(it.assigneeId) ?? undefined;
    const dueAt = str(it.dueAt) ?? undefined;
    const taskId = idStr(it.taskId) ?? undefined;
    if (!title && !taskId) return [];
    return [{ title, ...(assigneeId ? { assigneeId } : {}), ...(dueAt ? { dueAt } : {}), ...(taskId ? { taskId } : {}) }];
  });
}

export type MeetingAttachment = { name: string; url: string; fileId?: string; size?: number; uploadedAt?: string };

export function normalizeMeetingAttachments(v: unknown): MeetingAttachment[] {
  return arr(v).filter(isObj).map((a) => {
    const fileId = idStr(a.fileId) ?? undefined;
    const size = num(a.size) ?? undefined;
    const uploadedAt = str(a.uploadedAt) ?? undefined;
    return {
      name: str(a.name) ?? str(a.fileName) ?? "File",
      url: str(a.url) ?? "",
      ...(fileId ? { fileId } : {}),
      ...(size != null ? { size } : {}),
      ...(uploadedAt ? { uploadedAt } : {}),
    };
  });
}

const TEXT = ["subject", "meeting_type", "category", "meeting_date", "meeting_mode", "location_or_link", "status", "outcome", "outcome_notes",
  "discussion_points", "meeting_notes", "next_review_date", "investor_name", "lead_name", "segment_tag", "investor_pan", "rm_name", "subject_name",
  "created_at", "updated_at"] as const;
const IDS = ["investor_id", "lead_id", "family_id", "rm_id"] as const;

export function normalizeMeeting(raw: unknown): Meeting {
  const m: Obj = isObj(raw) ? raw : {};
  const out: Obj = { ...m, id: idStr(m.id) ?? "" };
  for (const k of TEXT) out[k] = str(m[k]);
  for (const k of IDS) out[k] = idStr(m[k]);
  out.reschedule_count = num(m.reschedule_count);
  out.attendees = normalizeAttendees(m.attendees);
  out.action_items = normalizeActionItems(m.action_items);
  out.attachments = normalizeMeetingAttachments(m.attachments);
  out.subject_kind = oneOf(m.subject_kind, ["client", "lead"] as const);
  out.prep = isObj(m.prep) ? m.prep : null;
  return out as Meeting;
}

/** The list: rows with no id are dropped (they cannot be opened or keyed). */
export function normalizeMeetingList(raw: unknown): { meetings: Meeting[]; stats: MeetingStats | null } {
  const r: Obj = isObj(raw) ? raw : {};
  const s: Obj | null = isObj(r.stats) ? r.stats : null;
  return {
    ...r,
    meetings: arr(r.meetings).map(normalizeMeeting).filter((m) => m.id),
    stats: s ? { upcoming: num(s.upcoming) ?? 0, this_week: num(s.this_week) ?? 0, completed_mtd: num(s.completed_mtd) ?? 0, overdue: num(s.overdue) ?? 0 } : null,
  };
}

/** The action-item owners (/api/review-meetings/team): every one with a printable name. */
export function normalizeMeetingTeam(raw: unknown): { team: { id: string; name: string }[]; me: string } {
  const r: Obj = isObj(raw) ? raw : {};
  return {
    team: arr(r.team).filter(isObj).filter((u) => idStr(u.id)).map((u) => ({ id: idStr(u.id)!, name: str(u.name) ?? "—" })),
    me: idStr(r.me) ?? "",
  };
}
