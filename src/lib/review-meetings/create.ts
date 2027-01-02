/**
 * Creating a meeting — the one server path, shared by POST /api/review-meetings
 * (the New meeting form) and the public booking page (lib/booking/book.ts).
 *
 * What it does, in the caller's transaction: checks the client / lead is one the
 * session may see, the double-booking guard, the eve-of reminder task, the row,
 * the completed-meeting automations, the review_meeting.scheduled event, the
 * audit row, the joint-meeting notices and the lead's journey.
 *
 * The caller has already authorised the session to manage meetings.
 */

import { v4 as uuid } from "uuid";
import { sql, eq, and } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { autoTasksOn } from "@/lib/tasks/auto";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { createNotification } from "@/lib/notifications/create";
import { autoAdvance } from "@/lib/blueprints/auto-advance";
import { formatDate } from "@/lib/format";
import { loadViewableInvestor } from "@/lib/investors/access";
import { loadViewableLead } from "@/lib/leads/access";
import { loadTenantLicense } from "@/lib/auth/license";
import { FAMILY_MEETING_FLAG } from "./family-flag";
import {
  reviewMeetings,
  investors,
  leads,
  tasks,
  eventsOutbox,
  REVIEW_MEETING_TYPES,
  REVIEW_MEETING_MODES,
  MEETING_CATEGORIES,
} from "@/db/schema";
import type { MeetingAttendee } from "./attendee-kinds";
import { findRmConflicts, type MeetingConflict } from "./conflicts";
import { applyMeetingCompleted } from "./complete";
import { isRecordOnlyStatus } from "./status-choices";
import { ReminderMinutes } from "./reminders";
import { meetingTaskSubject } from "./subject";
import { assertPerson } from "@/lib/company-master/link";
import { personLabel } from "@/lib/company-master/entry";

export const MeetingCreateBody = z
  .object({
    // Exactly one of investorId / leadId / withName must be set — refined below.
    investorId: z.string().uuid().optional(),
    leadId: z.string().uuid().optional(),
    /** "Other": someone who is not a client, lead or family, typed. */
    withName: z.string().trim().min(1).max(200).optional(),
    /** "Other" who is in the Company Master (lib/company-master): the name is then taken from the record. */
    companyContactId: z.string().uuid().optional(),
    familyId: z.string().uuid().optional(),
    /** With the family: familyId is the family, investorId the member who attended (firm switch meetingWithFamily). */
    withFamily: z.boolean().optional(),
    rmId: z.string().uuid().optional(),
    /** Colleagues on a joint meeting, besides the RM. Saved as attendees
     *  (kind "user") — the same shape the meeting page's attendee lookup
     *  writes, which is what shows the meeting to each of them. */
    coAttendeeIds: z.array(z.string().uuid()).max(10).default([]),
    category: z.enum(MEETING_CATEGORIES).default("review"),
    parentMeetingId: z.string().uuid().optional(),
    meetingType: z.enum(REVIEW_MEETING_TYPES),
    /** Optional free-text headline. */
    subject: z.string().max(300).optional(),
    meetingDate: z.string(), // ISO datetime
    durationMinutes: z.number().int().positive().default(30),
    meetingMode: z.enum(REVIEW_MEETING_MODES),
    locationOrLink: z.string().optional(),
    discussionPoints: z.string().optional(),
    /** When to remind, minutes before; null or absent = once, 15 minutes before. */
    reminderMinutes: ReminderMinutes.optional(),
    remindAttendees: z.boolean().default(false),
    /** Initial status — defaults to scheduled. Completed / cancelled record a meeting
     *  that is already over: see isRecordOnlyStatus. */
    status: z.enum(["scheduled", "confirmed", "completed", "cancelled"]).default("scheduled"),
    /** Override the RM double-booking guard (user clicked "Schedule anyway"). */
    force: z.boolean().default(false),
  })
  .refine((b) => [b.investorId, b.leadId, b.withName].filter(Boolean).length === 1, {
    message: "Provide exactly one of investorId, leadId or withName",
    path: ["investorId"],
  })
  .refine((b) => !b.companyContactId || !!b.withName, {
    message: "A meeting with a company employee is not with a client or lead",
    path: ["companyContactId"],
  })
  .refine((b) => !(b.withName && b.familyId), {
    message: "A meeting with someone else has no family",
    path: ["familyId"],
  })
  .refine((b) => !b.withFamily || (!!b.familyId && !!b.investorId), {
    message: "Choose the family and the member who attended",
    path: ["familyId"],
  });


export type CreateMeetingResult =
  | { id: string; rmId: string; reminderTaskId: string | null }
  | { conflicts: MeetingConflict[] };

/** The member said to have attended is in that family. */
export async function assertFamilyMember(tx: Tx, tenantId: string, familyId: string, investorId: string) {
  const found = (await tx.execute(sql`SELECT 1 FROM investors
    WHERE tenant_id = ${tenantId}::uuid AND id = ${investorId}::uuid AND family_id = ${familyId}::uuid
      AND deleted_at IS NULL AND merged_into_id IS NULL`)).rows[0];
  if (!found) throw Object.assign(new Error("Choose a member of that family as the one who attended"), { status: 400 });
}

/** The person chosen to run the meeting works here. */
async function assertActiveMember(tx: Tx, tenantId: string, id: string) {
  const found = (await tx.execute(sql`SELECT 1 FROM users
    WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND status = 'active'`)).rows[0];
  if (!found) throw Object.assign(new Error("Choose an active team member as the RM"), { status: 400 });
}

export async function createMeeting(
  tx: Tx,
  session: SessionUser,
  body: z.output<typeof MeetingCreateBody>,
  opts: {
    clientMeta: ReturnType<typeof clientMetaFromHeaders>;
    /**
     * Booked by a visitor on `session`'s public booking page, not by them: the
     * audit row and the event name the page instead of a person, and a lead
     * already past Meeting Scheduled is not pulled back to it.
     */
    fromBookingPage?: { guests: MeetingAttendee[] };
    /** The Teams meeting behind `body.locationOrLink`, when the CRM made it (lib/integrations/teams). */
    teamsMeetingId?: string | null;
  },
): Promise<CreateMeetingResult> {
  const { clientMeta, fromBookingPage } = opts;
  // Already completed or cancelled: a record, not a booking (no reminder, event, advance or clash check).
  const recordOnly = isRecordOnlyStatus(body.status);

  // A meeting may only be booked with a client / lead the caller can see.
  if (body.investorId && !await loadViewableInvestor(tx, session, body.investorId)) throw Object.assign(new Error("Client not found"), { status: 404 });
  if (body.leadId && !await loadViewableLead(tx, session, body.leadId)) throw Object.assign(new Error("Lead not found"), { status: 404 });
  if (body.withFamily) {
    const license = await loadTenantLicense(session.tenantId, session.roles);
    if (license.featureFlags?.[FAMILY_MEETING_FLAG] !== true) throw Object.assign(new Error("Meetings with a family are not switched on for this firm"), { status: 400 });
    await assertFamilyMember(tx, session.tenantId, body.familyId!, body.investorId!);
  }
  // Who it is with — investor, lead, or a typed name. Zod allowed exactly one.
  let subjectName = "";
  let subjectRmId: string | null = null;
  const { subjectType, subjectId } = meetingTaskSubject(body);
  // A company employee is named from the record, never from the browser.
  const person = body.companyContactId ? await assertPerson(tx, session, body.companyContactId) : null;
  const withName = person ? personLabel(person.name, person.companyName) : body.withName;
  if (withName) {
    subjectName = withName;
  } else if (body.investorId) {
    const inv = (await tx.select().from(investors).where(and(eq(investors.id, body.investorId), eq(investors.tenantId, session.tenantId))).limit(1))[0];
    if (!inv) throw Object.assign(new Error("investor not found"), { status: 404 });
    subjectName = inv.name;
    subjectRmId = inv.rmId ?? null;
  } else {
    const ld = (await tx.select().from(leads).where(and(eq(leads.id, body.leadId!), eq(leads.tenantId, session.tenantId))).limit(1))[0];
    if (!ld) throw Object.assign(new Error("lead not found"), { status: 404 });
    subjectName = ld.name;
    subjectRmId = (ld as any).ownerId ?? null;
  }

  const id = uuid();
  const rmId = body.rmId ?? subjectRmId ?? session.userId;
  // A meeting is not a task: like the web, the app may name anyone active in
  // the firm. The client's own RM needs no check.
  if (body.rmId) await assertActiveMember(tx, session.tenantId, body.rmId);

  // ─── Joint meeting: the colleagues joining the RM ──────────────
  // Active team members of this firm only; the RM is not repeated.
  const coIds = [...new Set(body.coAttendeeIds)].filter((u) => u !== rmId);
  const coRows = coIds.length
    ? ((await tx.execute(sql`
        SELECT id, name, roles FROM users
         WHERE tenant_id = ${session.tenantId}::uuid AND status = 'active'
           AND id IN (${sql.join(coIds.map((u) => sql`${u}::uuid`), sql`, `)})
      `)).rows as Array<{ id: string; name: string | null; roles: string[] | null }>)
    : [];
  if (coRows.length !== coIds.length) throw Object.assign(new Error("A colleague on this meeting is not an active team member"), { status: 400 });
  const coAttendees = coRows.map((u) => {
    const roles = u.roles ?? [];
    const role = roles.includes("rm") || roles.includes("branch_head") || roles.includes("owner") ? "rm"
      : roles.includes("back_office") || roles.includes("ops") ? "back_office"
      : roles.includes("compliance") ? "compliance" : "other";
    return { name: u.name ?? "Team member", role, isExternal: false, kind: "user", refId: u.id };
  });
  const meetingDate = new Date(body.meetingDate);

  // ─── Double-booking guard ──────────────────────────────────────
  // Bail BEFORE any write if this RM already has an overlapping meeting,
  // unless the user explicitly chose "Schedule anyway". Returning here
  // leaves the transaction untouched (no partial reminder/meeting rows).
  if (!body.force && !recordOnly) {
    const conflicts = await findRmConflicts(
      tx,
      session.tenantId,
      rmId,
      meetingDate.toISOString(),
      body.durationMinutes
    );
    if (conflicts.length) return { conflicts };
  }

  // ─── Automation 1 — reminder task (1 day before) ───────────────
  // The eve-of reminder is an automatic task (lib/tasks/auto): only when the firm has them on.
  const reminderTaskId = recordOnly || !(await autoTasksOn(tx, session.tenantId)) ? null : uuid();
  const reminderAt = new Date(meetingDate.getTime() - 24 * 60 * 60 * 1000);
  if (reminderTaskId) {
    await tx.insert(tasks).values({
      id: reminderTaskId,
      tenantId: session.tenantId,
      branchId: session.branchId ?? null,
      assigneeId: rmId,
      subjectType,
      subjectId,
      companyContactId: person?.id ?? null,
      type: "review_meeting_reminder",
      title: `Reminder: ${labelForType(body.meetingType)} with ${subjectName} tomorrow`,
      description: `Mode: ${labelForMode(body.meetingMode)}${body.locationOrLink ? " · " + body.locationOrLink : ""}.${body.discussionPoints ? " Agenda: " + body.discussionPoints : ""}`,
      priority: "normal",
      status: "open",
      dueAt: reminderAt,
    } as any);
  }

  await tx.insert(reviewMeetings).values({
    id,
    tenantId: session.tenantId,
    investorId: body.investorId ?? null,
    leadId: body.leadId ?? null,
    familyId: body.familyId ?? null,
    withFamily: !!body.withFamily,
    withName: withName ?? null,
    companyContactId: person?.id ?? null,
    rmId,
    category: body.category,
    parentMeetingId: body.parentMeetingId ?? null,
    meetingType: body.meetingType,
    subject: body.subject ?? null,
    meetingDate,
    durationMinutes: String(body.durationMinutes),
    meetingMode: body.meetingMode,
    locationOrLink: body.locationOrLink ?? null,
    teamsMeetingId: opts.teamsMeetingId ?? null,
    discussionPoints: body.discussionPoints ?? null,
    status: body.status,
    attendees: [...coAttendees, ...(fromBookingPage?.guests ?? [])],
    reminderTaskId,
    reminderMinutes: body.reminderMinutes ?? null,
    remindAttendees: body.remindAttendees,
    // A meeting logged as completed ended when it was due to.
    ...(body.status === "completed" ? { actualEndAt: new Date(meetingDate.getTime() + body.durationMinutes * 60_000) } : {}),
  } as any);

  // Logged as already completed: the client's last / next review, the
  // family's review, the lead's Meeting Done and the next review booking —
  // exactly what completing a scheduled meeting does. Without this the
  // client stayed "review due" on their page, the dashboards and reports.
  if (body.status === "completed") {
    const [row] = await tx.select().from(reviewMeetings).where(and(eq(reviewMeetings.id, id), eq(reviewMeetings.tenantId, session.tenantId))).limit(1);
    if (row) await applyMeetingCompleted(tx, { tenantId: session.tenantId, actorId: session.userId, before: row, reviewedAt: meetingDate });
  }

  // Outbox so subscribed workflows can confirm + remind the client. The
  // entity pointer is the *person* (investor/lead) — not the meeting — so a
  // subscribed recipe's subject resolves to someone with a phone/email to
  // message. `reminderAt` (meeting − 1 day, already computed above for the
  // RM reminder task) lets a recipe wait_until_date and fire a day-before
  // reminder. Meeting linkage stays in `after`.
  // No event for "Other": there is no client or lead for a workflow to message.
  if (!recordOnly && subjectId) await tx.insert(eventsOutbox).values({
    tenantId: session.tenantId,
    kind: "review_meeting.scheduled",
    entityType: subjectType,
    entityId: subjectId,
    after: {
      reviewMeetingId: id,
      investorId: body.investorId ?? null,
      leadId: body.leadId ?? null,
      meetingType: body.meetingType,
      meetingDate: meetingDate.toISOString(),
      reminderAt: reminderAt.toISOString(),
      mode: body.meetingMode,
      locationOrLink: body.locationOrLink ?? null,
    },
    meta: (fromBookingPage ? { source: "booking_page" } : { userId: session.userId }) as any,
  } as any);

  await recordAudit(tx, {
    tenantId: session.tenantId,
    actorUserId: fromBookingPage ? null : session.userId,
    ...(fromBookingPage ? { actorType: "system" as const } : {}),
    action: "review_meeting.create",
    entityType: "review_meeting",
    entityId: id,
    after: {
      investorId: body.investorId ?? null,
      leadId: body.leadId ?? null,
      ...(withName ? { withName } : {}),
      ...(person ? { companyContactId: person.id } : {}),
      meetingType: body.meetingType,
      mode: body.meetingMode,
      coAttendees: coAttendees.map((a) => a.refId),
      ...(fromBookingPage ? { source: "booking_page" } : {}),
    } as any,
    ...clientMeta,
  });

  // Tell each colleague they are on it (the RM scheduled it or owns it).
  for (const a of recordOnly ? [] : coAttendees) {
    if (a.refId === session.userId) continue;
    await createNotification(tx, {
      tenantId: session.tenantId,
      userId: a.refId,
      kind: "review_meeting.joint",
      title: `Joint meeting: ${labelForType(body.meetingType)} with ${subjectName}`,
      body: `${formatDate(meetingDate)} · ${labelForMode(body.meetingMode)}${body.locationOrLink ? ` · ${body.locationOrLink}` : ""}`,
      linkUrl: `/dashboard/review-meetings/${id}`,
    });
  }

  // ─── Smart blueprint advance ───────────────────────────────────
  // If this meeting was scheduled against a lead, push the lead's
  // blueprint to `appointment_scheduled` so the user doesn't have to
  // hop to the lead detail page and click Advance.
  if (body.leadId && !recordOnly) {
    await autoAdvance(tx, session.tenantId, body.leadId, "meeting.scheduled.lead", {
      remarks: `Auto: ${labelForType(body.meetingType)} scheduled for ${formatDate(meetingDate)}.`,
      ...(fromBookingPage ? { forwardOnly: true } : {}),
    });
  }

  return { id, rmId, reminderTaskId };
}

function labelForType(t: string): string {
  return t.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
function labelForMode(m: string): string {
  return m === "client_place" ? "Client place" : m.charAt(0).toUpperCase() + m.slice(1);
}
