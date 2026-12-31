import { dropTeamsLink, prepareTeamsLink } from "@/lib/integrations/teams/links";
import { autoTasksOn } from "@/lib/tasks/auto";
import { handleApiError } from "@/lib/api/error-handler";
/**
 * POST /api/leads/[id]/call-outcome
 *   Body: { outcome, notes?, meeting?, followUpDate?, lostReason? }
 *
 * Logs the call outcome + advances the blueprint stage + creates side-effect
 * rows (meeting, follow-up task, etc.) as required.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { v4 as uuid } from "uuid";
import { activities, leads, tasks, reviewMeetings, eventsOutbox } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense } from "@/lib/auth/license";
import { transitionTo } from "@/lib/blueprints/engine";
import { loadEditableLead } from "@/lib/leads/access";

export const dynamic = "force-dynamic";

const Body = z.object({
  outcome: z.enum(["connected", "not_reachable", "call_later", "not_interested", "wrong_number", "appointment_booked"]),
  notes: z.string().max(2000).optional(),
  meeting: z
    .object({
      date: z.string(),
      time: z.string(),
      mode: z.enum(["office", "client_place", "online", "phone"]).default("online"),
      location: z.string().optional(),
      agenda: z.string().optional(),
    })
    .optional(),
  followUpDate: z.string().optional(),
  lostReason: z.string().max(500).optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    await assertActiveLicense(session.tenantId, session.roles);
    const { id } = await params;
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "invalid body", issues: parsed.error.issues }, { status: 400 });
    const body = parsed.data;
    const now = new Date();

    // An online appointment with no link gets a Teams one (firm flag), before anything is written.
    const teams = body.outcome === "appointment_booked" && body.meeting
      ? await prepareTeamsLink(session.tenantId, session.userId, {
          meetingMode: body.meeting.mode, status: "scheduled", locationOrLink: body.meeting.location,
          meetingDate: `${body.meeting.date}T${body.meeting.time}:00+05:30`, durationMinutes: 30, meetingType: "discovery_call", leadId: id,
        })
      : {};
    if (teams.link && body.meeting) body.meeting.location = teams.link.url;

    const out = await withTenant(session.tenantId, async (tx) => {
      const lead = await loadEditableLead(tx, session, id);

      // 1. Log the call as a completed task
      await tx.insert(tasks).values({
        tenantId: session.tenantId,
        subjectType: "lead",
        subjectId: id,
        relatedLeadId: id,
        type: "call",
        title: `Call: ${body.outcome.replace(/_/g, " ")}`,
        description: body.notes ?? null,
        priority: "normal",
        status: "completed",
        assigneeId: session.userId,
        department: "sales",
        startedAt: now,
        completedAt: now,
        remarks: body.notes ?? null,
        meta: { outcome: body.outcome } as any,
      } as any);

      // 2. A call that reached the lead is their last contact; one that did not
      //    (not reachable, wrong number) is only a follow-up attempt — the
      //    rule POST /api/activities applies.
      const reached = body.outcome !== "not_reachable" && body.outcome !== "wrong_number";
      await tx
        .update(leads)
        .set({ ...(reached ? { lastContactAt: now } : {}), lastFollowUpAt: now, updatedAt: now })
        .where(eq(leads.id, id));

      // …and it is in the interaction log, as a call logged from the lead's notes is.
      await tx.insert(activities).values({
        tenantId: session.tenantId,
        branchId: session.branchId ?? null,
        subjectType: "lead",
        subjectId: id,
        subjectName: lead.name ?? null,
        subjectPhone: lead.phone ?? null,
        kind: "call",
        direction: "outbound",
        status: reached ? "answered" : body.outcome === "not_reachable" ? "no_answer" : "failed",
        subject: `Call: ${body.outcome.replace(/_/g, " ")}`,
        notes: body.notes ?? null,
        occurredAt: now,
        ownerUserId: session.userId,
      });

      // 3. Side-effect: meeting / follow-up / close
      let toStageKey: string | null = null;

      if (body.outcome === "appointment_booked" && !body.meeting) {
        throw Object.assign(new Error("meeting details are required"), { status: 400 });
      }

      if (body.outcome === "appointment_booked" && body.meeting) {
        // India time: the server runs on UTC, so a bare date-time was 5½ hours late.
        const dt = new Date(`${body.meeting.date}T${body.meeting.time}:00+05:30`);
        const meetingId = uuid();
        const rmId = lead.ownerId ?? session.userId;
        // The RM's T-1 reminder, as a meeting scheduled from Meetings gets.
        const reminderAt = new Date(dt.getTime() - 24 * 60 * 60 * 1000);
        // The eve-of reminder is an automatic task (lib/tasks/auto): only when the firm has them on.
        const reminderTaskId = (await autoTasksOn(tx, session.tenantId)) ? uuid() : null;
        if (reminderTaskId) await tx.insert(tasks).values({
          id: reminderTaskId,
          tenantId: session.tenantId,
          branchId: session.branchId ?? null,
          assigneeId: rmId,
          subjectType: "lead",
          subjectId: id,
          relatedLeadId: id,
          type: "review_meeting_reminder",
          title: `Reminder: Discovery call with ${lead.name} tomorrow`,
          description: `Mode: ${body.meeting.mode.replace(/_/g, " ")}${body.meeting.location ? " · " + body.meeting.location : ""}.${body.meeting.agenda ? " Agenda: " + body.meeting.agenda : ""}`,
          priority: "normal",
          status: "open",
          dueAt: reminderAt,
        } as any);
        await tx.insert(reviewMeetings).values({
          id: meetingId,
          reminderTaskId,
          tenantId: session.tenantId,
          leadId: id,
          category: "new" as any,
          meetingType: "discovery_call" as any,
          meetingDate: dt,
          durationMinutes: "30",
          meetingMode: body.meeting.mode as any,
          locationOrLink: body.meeting.location ?? null,
          teamsMeetingId: teams.link?.id ?? null,
          discussionPoints: body.meeting.agenda ?? null,
          status: "scheduled" as any,
          rmId,
        } as any);

        toStageKey = "meeting_scheduled";

        // The event the meeting-confirmation recipe listens for — the same one
        // and the same shape as POST /api/review-meetings (it was
        // "meeting.scheduled", which nothing consumed: no confirmation went out).
        await tx.insert(eventsOutbox).values({
          tenantId: session.tenantId,
          kind: "review_meeting.scheduled",
          entityType: "lead",
          entityId: id,
          after: {
            reviewMeetingId: meetingId,
            investorId: null,
            leadId: id,
            meetingType: "discovery_call",
            meetingDate: dt.toISOString(),
            reminderAt: reminderAt.toISOString(),
            mode: body.meeting.mode,
            locationOrLink: body.meeting.location ?? null,
          },
          meta: { userId: session.userId },
        } as any);
      }

      if (body.outcome === "call_later" && body.followUpDate) {
        const dueAt = new Date(`${body.followUpDate}T09:00:00+05:30`);
        if (await autoTasksOn(tx, session.tenantId)) {
          await tx.insert(tasks).values({
            tenantId: session.tenantId,
            subjectType: "lead",
            subjectId: id,
            relatedLeadId: id,
            type: "follow_up",
            title: `Follow-up call: ${lead.name}`,
            description: body.notes ?? null,
            priority: "normal",
            status: "open",
            assigneeId: lead.ownerId ?? session.userId,
            department: "sales",
            dueAt,
          } as any);
        }
        await tx
          .update(leads)
          .set({ nextFollowUpAt: dueAt, updatedAt: now } as any)
          .where(eq(leads.id, id));
        toStageKey = "call_back_later";
      }

      if (body.outcome === "not_interested" || body.outcome === "wrong_number") {
        await tx
          .update(leads)
          .set({
            lostReason: body.lostReason ?? body.outcome.replace(/_/g, " "),
            lostAt: now,
            updatedAt: now,
            followUpNotes: (lead.followUpNotes ? lead.followUpNotes + "\n\n---\n\n" : "") +
              `[${now.toISOString().slice(0, 16).replace("T", " ")} · ${body.outcome} · ${session.userId}]\n${body.lostReason ?? "no reason"}`,
          } as any)
          .where(eq(leads.id, id));
        toStageKey = "not_qualified";
      }

      // "connected" without an appointment → move to post-meeting qualification
      if (body.outcome === "not_reachable") toStageKey = "call_not_connected";
      if (body.outcome === "connected") toStageKey = "call_done";

      // 4. Advance blueprint stage if we picked one — systemBypass so we
      //    can jump from any source stage (e.g. directly new → meeting_done).
      let transition = null as null | { fromStage?: string; toStage?: string; reason?: string };
      if (toStageKey) {
        transition = await transitionTo(tx, session.tenantId, id, toStageKey, {
          actorUserId: session.userId,
          actorRoles: session.roles ?? [],
          systemBypass: true,
          remarks: body.notes,
        });
      }

      // Emit lead.updated (after all the outcome side-effects) so record_action
      // "edit" workflow rules can react to a logged call outcome — the dedicated
      // blueprint events alone don't satisfy a generic lead-edit rule.
      const [after] = await tx.select().from(leads).where(eq(leads.id, id)).limit(1);
      await tx.insert(eventsOutbox).values({
        tenantId: session.tenantId,
        kind: "lead.updated",
        entityType: "lead",
        entityId: id,
        before: lead as any,
        after: (after ?? lead) as any,
        meta: { userId: session.userId, source: "call_outcome", outcome: body.outcome } as any,
      } as any);

      return { outcome: body.outcome, transition };
    }).catch(async (err) => {
      if (teams.link) await dropTeamsLink(session.tenantId, teams.link.id);
      throw err;
    });

    return NextResponse.json({ ...out, teamsError: teams.error }, { status: 201 });
  } catch (err: any) {
    return handleApiError(err);
  }
}
