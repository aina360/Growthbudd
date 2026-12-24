/**
 * The free times on a booking page, and booking one of them.
 *
 * A booking is an ordinary meeting: it goes through createMeeting, the same
 * path as the CRM's New meeting form, as the person whose page it is. Rules
 * worth knowing before changing this:
 *
 *   - The time is checked again inside the booking's own transaction, under a
 *     lock on that person, so two visitors can never take the same one.
 *   - It is linked to a client only when the mobile or email matches exactly
 *     one client (the complaint form's rule), else to the one open lead that
 *     matches, else it is a meeting with a guest. A client or lead the person
 *     may not open is NOT linked — typing a colleague's client's number into
 *     one's own link would otherwise reveal who they are.
 *   - Nothing about the match goes back to the visitor.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import type { clientMetaFromHeaders } from "@/lib/audit";
import { can } from "@/lib/auth/rbac";
import { loadViewableInvestor } from "@/lib/investors/access";
import { loadViewableLead } from "@/lib/leads/access";
import { leadOpenSql, leadWhere } from "@/lib/metrics/leads";
import { matchClient } from "@/lib/complaints/web-form";
import { createNotification } from "@/lib/notifications/create";
import { attendeeIs } from "@/lib/review-meetings/attendees";
import { MeetingCreateBody, createMeeting } from "@/lib/review-meetings/create";
import { formatDate } from "@/lib/format";
import type { PublicBookingPage } from "./page";
import { BOOKING_MODE_LABEL } from "./settings";
import { addDays, availableDays, isOffered, istDateOf, istMoment, type BookingDay, type Calendar } from "./slots";
import type { BookingSubmission } from "./submission";

/** Everything that fills the person's calendar between two India dates. */
async function loadCalendar(tx: Tx, tenantId: string, userId: string, from: string, to: string): Promise<Calendar> {
  // A day either side, so a long meeting that runs into the window counts.
  const start = new Date(istMoment(from) - 24 * 60 * 60_000).toISOString();
  const end = new Date(istMoment(addDays(to, 2))).toISOString();
  const meetings = await tx.execute(sql`
    SELECT m.meeting_date, m.duration_minutes
      FROM review_meetings m
     WHERE m.tenant_id = ${tenantId}::uuid
       AND m.meeting_date >= ${start}::timestamptz AND m.meeting_date < ${end}::timestamptz
       AND m.status NOT IN ('cancelled', 'completed', 'no_show')
       AND (m.rm_id = ${userId}::uuid OR ${attendeeIs("user", userId)})
  `);
  const leave = await tx.execute(sql`
    SELECT to_char(from_date, 'YYYY-MM-DD') AS from_date, to_char(to_date, 'YYYY-MM-DD') AS to_date
      FROM leave_applications
     WHERE tenant_id = ${tenantId}::uuid AND employee_user_id = ${userId}::uuid AND status = 'approved'
       AND from_date <= ${to}::date AND to_date >= ${from}::date
  `);
  const holidays = await tx.execute(sql`
    SELECT to_char(holiday_date, 'YYYY-MM-DD') AS d
      FROM holidays
     WHERE tenant_id = ${tenantId}::uuid AND holiday_date BETWEEN ${from}::date AND ${to}::date
  `);
  return {
    busy: (meetings.rows as Array<{ meeting_date: string | Date; duration_minutes: string | null }>).map((m) => {
      const at = new Date(m.meeting_date).getTime();
      return { start: at, end: at + (Number(m.duration_minutes) || 30) * 60_000 };
    }),
    // A half day blocks the whole day: the leave record does not say which half.
    leave: (leave.rows as Array<{ from_date: string; to_date: string }>).map((l) => ({ from: l.from_date, to: l.to_date })),
    holidays: (holidays.rows as Array<{ d: string }>).map((h) => h.d),
  };
}

/** The days and times this page offers right now. */
export async function freeDays(tx: Tx, page: PublicBookingPage): Promise<BookingDay[]> {
  const now = Date.now();
  const from = istDateOf(now);
  const calendar = await loadCalendar(tx, page.firm.tenantId, page.owner.userId, from, addDays(from, page.settings.maxDaysAhead));
  return availableDays(page.settings, calendar, now);
}

/** Who the visitor is on the CRM, when the page's owner may know it. */
async function matchVisitor(tx: Tx, owner: SessionUser, s: BookingSubmission): Promise<{ investorId: string } | { leadId: string } | null> {
  const client = await matchClient(tx, owner.tenantId, s);
  if (client) {
    const mayView = can(owner.roles, "investor.view.all", owner.permissions) || can(owner.roles, "investor.view.assigned", owner.permissions);
    return mayView && (await loadViewableInvestor(tx, owner, client.id)) ? { investorId: client.id } : null;
  }
  if (!can(owner.roles, "lead.view.all", owner.permissions) && !can(owner.roles, "lead.view.assigned", owner.permissions)) return null;
  const r = await tx.execute(sql`
    SELECT l.id FROM leads l
     WHERE ${leadWhere({ tenantId: owner.tenantId }, "l")} AND ${leadOpenSql("l")}
       AND (right(regexp_replace(coalesce(l.phone, ''), '[^0-9]', '', 'g'), 10) = ${s.phoneLast10}
            OR (${s.email}::text IS NOT NULL AND lower(trim(l.email)) = ${s.email}::text))
     LIMIT 2
  `);
  if (r.rows.length !== 1) return null;
  const leadId = (r.rows[0] as { id: string }).id;
  return (await loadViewableLead(tx, owner, leadId)) ? { leadId } : null;
}

export type BookingOutcome =
  | { ok: true; start: string; location: string | null }
  /** Someone else has it, or it is no longer offered; these are. */
  | { ok: false; days: BookingDay[] };

export async function bookSlot(
  tx: Tx,
  page: PublicBookingPage,
  s: BookingSubmission,
  clientMeta: ReturnType<typeof clientMetaFromHeaders>,
): Promise<BookingOutcome> {
  const { owner, settings } = page;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`booking:${owner.userId}`}, 0))`);
  const days = await freeDays(tx, page);
  if (!isOffered(days, s.start)) return { ok: false, days };

  const who = await matchVisitor(tx, owner, s);
  const start = new Date(s.start);
  const location = settings.mode === "client_place" ? s.address : settings.mode === "phone" ? s.phone : settings.location;
  const isClient = !!who && "investorId" in who;
  const body = MeetingCreateBody.parse({
    ...(who ?? { withName: s.name }),
    rmId: owner.userId,
    // As the New meeting form stores "Review Meeting" and "New Meeting".
    category: isClient ? "review" : "new",
    meetingType: isClient ? "portfolio_review" : "new_investment_discussion",
    subject: s.topic ?? settings.title ?? "Booked online",
    meetingDate: start.toISOString(),
    durationMinutes: settings.durationMinutes,
    meetingMode: settings.mode,
    locationOrLink: location ?? undefined,
    discussionPoints: [
      ...(s.topic ? [s.topic, ""] : []),
      "Booked online by:",
      `Name: ${s.name}`,
      `Mobile: ${s.phone}`,
      ...(s.email ? [`Email: ${s.email}`] : []),
    ].join("\n"),
    // Checked above, more strictly: meetings attended count too, and the gap.
    force: true,
  });
  const made = await createMeeting(tx, owner, body, {
    clientMeta,
    fromBookingPage: { guests: who ? [] : [{ name: s.name, role: "other", isExternal: true, kind: "guest" }] },
  });
  if (!("id" in made)) return { ok: false, days };

  await createNotification(tx, {
    tenantId: owner.tenantId,
    userId: owner.userId,
    kind: "meeting.booked",
    title: `New booking: ${s.name}`,
    body: `${formatDate(start, "weekday")}, ${formatDate(start, "time")} · ${BOOKING_MODE_LABEL[settings.mode]}${s.topic ? ` · ${s.topic}` : ""}`,
    linkUrl: `/dashboard/review-meetings/${made.id}`,
  });
  return { ok: true, start: start.toISOString(), location: settings.mode === "phone" ? null : location };
}
