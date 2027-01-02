/**
 * Cloning a meeting: what the New meeting form opens filled with. Pure; tested.
 *
 * A clone is the form, not a saved copy: nothing is booked, told to the client or checked
 * against the RM's calendar until the person saves, and the meeting page could not change who
 * it is with, its type or how long it is. Copied: the booking as typed. Not copied: what came
 * of it (status, outcome, notes, action items, files, the next review date), a Teams link the
 * CRM made, and attendees who are not team members.
 */

import { toIstInput } from "@/lib/dates/ist-input";

export type MeetingCloneSource = {
  investorId?: string | null;
  leadId?: string | null;
  withName?: string | null;
  companyContactId?: string | null;
  familyId?: string | null;
  withFamily?: boolean | null;
  rmId?: string | null;
  category?: string | null;
  parentMeetingId?: string | null;
  meetingType?: string | null;
  subject?: string | null;
  meetingDate: Date | string;
  durationMinutes?: string | number | null;
  meetingMode?: string | null;
  locationOrLink?: string | null;
  teamsMeetingId?: string | null;
  discussionPoints?: string | null;
  attendees?: unknown;
  reminderMinutes?: number[] | null;
  remindAttendees?: boolean | null;
};

export type MeetingClone = {
  kind: "client" | "lead" | "family" | "other";
  investorId: string;
  leadId: string;
  withName: string;
  companyContactId: string | null;
  familyId: string | null;
  parentMeetingId: string | null;
  category: string;
  meetingType: string;
  subject: string;
  /** India day and time. The day is null when the meeting's own moment has passed. */
  day: string | null;
  time: string;
  /** The meeting being copied, ISO — the form says when it was. */
  sourceAt: string;
  durationMinutes: string;
  meetingMode: string;
  locationOrLink: string;
  discussionPoints: string;
  rmId: string;
  coAttendeeIds: string[];
  reminderMinutes: number[] | null;
  remindAttendees: boolean;
};

/** `active` are the firm's active team members: someone who has left is not booked again. */
export function meetingClone(m: MeetingCloneSource, opts: { active: ReadonlySet<string>; now?: Date }): MeetingClone {
  const at = new Date(m.meetingDate);
  const [day, time] = toIstInput(at).split("T");
  const rmId = m.rmId && opts.active.has(m.rmId) ? m.rmId : "";
  const attendees = Array.isArray(m.attendees) ? (m.attendees as Array<{ kind?: string; refId?: string } | null>) : [];
  const team = attendees.flatMap((a) => (a?.kind === "user" && a.refId && a.refId !== rmId && opts.active.has(a.refId) ? [a.refId] : []));
  return {
    kind: m.withFamily && m.familyId ? "family" : m.investorId ? "client" : m.leadId ? "lead" : "other",
    investorId: m.investorId ?? "",
    leadId: m.leadId ?? "",
    withName: m.withName ?? "",
    companyContactId: m.companyContactId ?? null,
    familyId: m.familyId ?? null,
    parentMeetingId: m.parentMeetingId ?? null,
    category: m.category ?? "review",
    meetingType: m.meetingType ?? "portfolio_review",
    subject: m.subject ?? "",
    day: at > (opts.now ?? new Date()) ? day : null,
    time: time ?? "11:00",
    sourceAt: at.toISOString(),
    durationMinutes: String(m.durationMinutes || 30),
    meetingMode: m.meetingMode ?? "office",
    // A Teams link the CRM made belongs to that meeting; left blank, a new one is made.
    locationOrLink: m.teamsMeetingId ? "" : m.locationOrLink ?? "",
    discussionPoints: m.discussionPoints ?? "",
    rmId,
    coAttendeeIds: [...new Set(team)].slice(0, 10),
    reminderMinutes: m.reminderMinutes ?? null,
    remindAttendees: m.remindAttendees ?? false,
  };
}
