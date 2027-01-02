/**
 * What completing a meeting, or marking it a no-show, does to the rest of the
 * CRM. Shared by PATCH /api/review-meetings/[id] and the bulk route, so a
 * meeting closed from the list gets exactly what one closed from its page gets:
 *
 *   completed — the client's lastReviewAt / nextReviewAt, the same review on
 *               the rest of the family, the lead's Meeting-Done advance, any
 *               action item still without a task, and the next review.
 *   no_show   — a re-engage task for the RM, due tomorrow.
 *
 * The caller has already written the meeting's new status — or has just
 * inserted the meeting as completed (a meeting logged after it happened, from
 * the New meeting form or the Excel import): the same automations apply.
 *
 * Review dates only move FORWARD: completing (or logging) a meeting older than
 * the client's last review leaves their review dates as they are, and books
 * no "next review" from that old date.
 */

import { v4 as uuid } from "uuid";
import { eq, and, sql } from "drizzle-orm";
import { propagateReviewToFamily, stampFamilyReview, type FamilyPropagationResult } from "@/lib/reviews/family-propagation";
import { recomputeFamilyHealth } from "@/lib/families/health-persist";
import { autoAdvance, resolveLeadIdForInvestor } from "@/lib/blueprints/auto-advance";
import { computeNextReview, type ReviewFrequency } from "@/lib/investors/review-cadence";
import { formatDate } from "@/lib/format";
import { onOpportunityMeetingCompleted } from "@/lib/opportunities/steps";
import { reviewMeetings, investors, tasks, families } from "@/db/schema";
import { nextFamilyReview } from "@/lib/families/cadence";
import { actionItemDue, type ActionItemIn } from "./sync";
import { meetingTaskSubject } from "./subject";
import { getClientHealth } from "@/lib/metrics/health";
import { autoTasksOn } from "@/lib/tasks/auto";
import { autoNextReviewOn } from "./auto-next";

type Tx = any;
type MeetingRow = typeof reviewMeetings.$inferSelect;

export async function applyMeetingCompleted(tx: Tx, args: {
  tenantId: string;
  actorId: string;
  /** The meeting as it was before this save. */
  before: MeetingRow;
  /** The meeting's date as saved (a reschedule in the same save wins). */
  reviewedAt: Date | string;
  /** A next-review date the user chose; otherwise the client's cadence decides. */
  explicitNextReview?: string;
  /** Action items as saved in this request, if it carried any. */
  items?: ActionItemIn[] | null;
  /** The request carried a non-empty action-item list. */
  itemsSent?: boolean;
}): Promise<FamilyPropagationResult | null> {
  const { tenantId, actorId, before, reviewedAt } = args;
  const id = before.id;
  // Link spawned tasks to whichever party this meeting is about — a lead
  // meeting must NOT create investor-typed tasks with a null subjectId.
  const subject = meetingTaskSubject(before);
  // Next review date: an explicit one from the form wins; otherwise derive
  // it from THIS client's configured review cadence (preset or custom days)
  // so the reminder reflects what the RM actually set. Falls back to 180
  // days only when the client has no cadence configured.
  // A meeting marked done has happened by now: one completed ahead of its
  // booked time is reviewed today, not on a future date.
  const reviewed = new Date(Math.min(new Date(reviewedAt).getTime(), Date.now()));
  const [iv] = before.investorId
    ? await tx
        .select({ rf: investors.reviewFrequency, rfd: investors.reviewFrequencyDays, last: investors.lastReviewAt })
        .from(investors)
        .where(and(eq(investors.id, before.investorId), eq(investors.tenantId, tenantId)))
        .limit(1)
    : [];
  // Is this the client's latest review? An older meeting completed late (or
  // logged after a newer one) must not pull the last review back in time.
  const isLatestReview = !!args.explicitNextReview || !iv?.last || new Date(iv.last).getTime() <= reviewed.getTime();
  let nextReviewDate = args.explicitNextReview;
  if (!nextReviewDate) {
    const next = before.investorId ? computeNextReview(reviewed, iv?.rf as ReviewFrequency | null, iv?.rfd) : null;
    // No cadence: 180 days from the review (it was "from today", which for a
    // meeting logged late is not what the cadence means).
    nextReviewDate = (next ?? new Date(reviewed.getTime() + 180 * 24 * 60 * 60 * 1000)).toISOString().slice(0, 10);
  }

  // Only update the investor's review cadence if this meeting was
  // actually with an investor. Lead-side meetings don't have a
  // review cycle (leads have a different lifecycle).
  let familyPropagation: FamilyPropagationResult | null = null;
  // A meeting with the family counts for each member, even when the one who
  // attended has a newer review of their own.
  const withFamily = !!before.withFamily && !!before.familyId;
  if (before.investorId && isLatestReview) {
    await tx
      .update(investors)
      .set({
        lastReviewAt: reviewed,
        nextReviewAt: new Date(nextReviewDate),
        // Contact: the later of what is on record and this meeting.
        lastContactAt: sql`GREATEST(${investors.lastContactAt}, ${reviewed.toISOString()}::timestamptz)`,
        updatedAt: new Date(),
      } as any)
      .where(and(eq(investors.id, before.investorId), eq(investors.tenantId, tenantId)));
    // The stored health score reads these dates (the Clients list sorts and
    // filters on it): re-score now, as logging an activity does. Best-effort.
    await rescoreHealth(tx, tenantId, before.investorId);
  }

  // One sitting reviews the household. Without this, every other member
  // of the family stayed "review overdue" and the RM's due list was
  // full of people they had just sat with — clearable only by logging a
  // fake meeting each. Contact dates are NOT propagated (but see below) and each
  // member keeps their own cadence; see lib/reviews/family-propagation.ts.
  if (before.investorId && (isLatestReview || withFamily)) {
    familyPropagation = await propagateReviewToFamily(tx, {
      tenantId,
      investorId: before.investorId,
      reviewedAt: reviewed,
      explicitNextReview: args.explicitNextReview ?? null,
    });
  }
  // …and, unlike a meeting with one person, it is contact with every member.
  if (withFamily) {
    const members = (await tx.execute(sql`
      UPDATE investors
         SET last_contact_at = GREATEST(last_contact_at, ${reviewed.toISOString()}::timestamptz), updated_at = now()
       WHERE tenant_id = ${tenantId}::uuid AND family_id = ${before.familyId}::uuid
         AND deleted_at IS NULL AND merged_into_id IS NULL
      RETURNING id::text AS id
    `)).rows as Array<{ id: string }>;
    for (const m of members) await rescoreHealth(tx, tenantId, m.id);
  }

  // …and the family's own review dates, so the family stops reading
  // "review due" the moment its review is done.
  const reviewedFamilyId = (before as any).familyId ?? familyPropagation?.familyId ?? null;
  if (reviewedFamilyId) {
    await stampFamilyReview(tx, {
      tenantId,
      familyId: reviewedFamilyId,
      reviewedAt: reviewed,
      explicitNextReview: args.explicitNextReview ?? null,
    });
    await recomputeFamilyHealth(tx, reviewedFamilyId);
  }

  // ─── Smart blueprint advance — meeting completed ──────────────
  // For lead-side meetings, push the blueprint to `meeting_done` so
  // the user sees their journey progress without a manual click.
  if (before.leadId) {
    await autoAdvance(tx, tenantId, before.leadId, "meeting.completed", {
      remarks: `Auto: meeting marked completed on ${formatDate(new Date())}.`,
    });
  } else if (before.investorId) {
    // Client-side meeting completion → if the client was converted
    // from a lead, advance the source lead's blueprint too (covers
    // post-conversion review meetings).
    const leadId = await resolveLeadIdForInvestor(tx, before.investorId);
    if (leadId) {
      await autoAdvance(tx, tenantId, leadId, "meeting.completed", {
        remarks: "Auto: client review meeting completed.",
      });
    }
  }

  // An opportunity whose meeting this is moves past "Discussion / meeting"
  // (lib/opportunities/steps.ts) — the same as its "Meeting done" button.
  await onOpportunityMeetingCompleted(tx, { tenantId, userId: actorId }, id);

  // ─── Automation: fan out action items into tasks ──────────────
  // Saved items already carry their task (synced on save); this only reaches
  // rows stored before action items became tasks on save.
  const items = (args.items ?? (before.actionItems as any[] | null) ?? []) as Array<{
    title: string;
    assigneeId?: string;
    dueAt?: string;
    taskId?: string;
  }>;
  // Build the new task rows, then insert them in ONE awaited batch. The
  // previous code called tx.insert(...) WITHOUT await inside a .map(), so
  // the inserts were fire-and-forget — the meeting got stamped
  // "followUpTaskCreated" while the tasks themselves were never reliably
  // committed. Collect → await → stamp.
  const newTaskRows: any[] = [];
  const stamped = items.map((it) => {
    if (it.taskId) return it; // already created
    const taskId = uuid();
    newTaskRows.push({
      id: taskId,
      tenantId,
      assigneeId: it.assigneeId ?? before.rmId ?? actorId,
      subjectType: subject.subjectType,
      subjectId: subject.subjectId,
      relatedInvestorId: before.investorId ?? null,
      relatedLeadId: before.leadId ?? null,
      relatedMeetingId: id,
      type: "review_action_item",
      title: it.title,
      priority: "normal",
      status: "open",
      dueAt: it.dueAt ? actionItemDue(it.dueAt) : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      workflowRunId: null,
    });
    return { ...it, taskId };
  });
  const createdAny = newTaskRows.length > 0;
  if (createdAny) {
    await tx.insert(tasks).values(newTaskRows);
  }
  if (createdAny || args.itemsSent) {
    await tx
      .update(reviewMeetings)
      .set({
        actionItems: stamped as any,
        followUpTaskCreated: "true",
        updatedAt: new Date(),
      } as any)
      .where(and(eq(reviewMeetings.id, id), eq(reviewMeetings.tenantId, tenantId)));
  }

  // (The "write up your notes" task is gone with the notes box: the
  // meeting page no longer has one, so the task could never be done.)

  // ─── Auto-schedule the NEXT review (recurring cadence) ─────────
  // Reviews recur. On completing a review-category INVESTOR meeting,
  // create the next scheduled review at nextReviewDate so it shows in
  // Upcoming + fires its own T-1 reminder — unless a future review is
  // already on this client's calendar. Best-effort (savepoint) so it can
  // never fail the completion itself.
  // Only from the client's latest review, and only for a date still ahead —
  // an old meeting logged late must not book a "next review" in the past.
  // A firm may book its reviews itself (./auto-next).
  const nextAhead = new Date(`${nextReviewDate}T11:00:00`).getTime() > Date.now();
  if (before.category === "review" && before.investorId && isLatestReview && nextAhead && (await autoNextReviewOn(tx, tenantId))) {
    try {
      await tx.transaction(async (sp: Tx) => {
        const existing = await sp.execute(sql`
          SELECT 1 FROM review_meetings
          WHERE tenant_id = ${tenantId}::uuid
            AND investor_id = ${before.investorId}::uuid
            AND category = 'review'
            AND status IN ('scheduled', 'confirmed')
            AND meeting_date >= now()
          LIMIT 1
        `);
        if (existing.rows.length === 0) {
          const nextId = uuid();
          // The meeting is booked either way; its eve-of reminder is an automatic task (lib/tasks/auto).
          const nextReminderId = (await autoTasksOn(sp, tenantId)) ? uuid() : null;
          const nextMeetingDate = new Date(`${nextReviewDate}T11:00:00`);
          if (nextReminderId) await sp.insert(tasks).values({
            id: nextReminderId,
            tenantId,
            assigneeId: before.rmId ?? actorId,
            subjectType: "investor",
            subjectId: before.investorId,
            relatedInvestorId: before.investorId,
            relatedMeetingId: nextId,
            type: "review_meeting_reminder",
            title: "Reminder: next portfolio review coming up",
            priority: "normal",
            status: "open",
            dueAt: new Date(nextMeetingDate.getTime() - 24 * 60 * 60 * 1000),
          } as any);
          await sp.insert(reviewMeetings).values({
            id: nextId,
            tenantId,
            investorId: before.investorId,
            familyId: before.familyId ?? null,
            withFamily: !!before.withFamily,
            rmId: before.rmId,
            category: "review",
            parentMeetingId: before.id,
            meetingType: before.meetingType,
            subject: AUTO_NEXT_SUBJECT,
            meetingDate: nextMeetingDate,
            durationMinutes: before.durationMinutes ?? "30",
            meetingMode: before.meetingMode,
            status: "scheduled",
            reminderTaskId: nextReminderId,
          } as any);
        }
      });
    } catch (e) {
      console.warn("[review_meeting] auto-next-review skipped:", (e as Error)?.message);
    }
  }

  return familyPropagation;
}

/**
 * Marking a meeting no_show should leave a trail of action: task the RM to
 * re-engage the client within a day instead of letting it drop silently.
 */
export async function applyMeetingNoShow(tx: Tx, args: { tenantId: string; actorId: string; before: MeetingRow }) {
  const { tenantId, actorId, before } = args;
  const subject = meetingTaskSubject(before);
  // "Other": name who did not come — there is no client to call them.
  const other = subject.subjectId ? null : before.withName ?? "the other party";
  // An automatic task (lib/tasks/auto): only when the firm has them on.
  if (!(await autoTasksOn(tx, tenantId))) return;
  await tx.insert(tasks).values({
    id: uuid(),
    tenantId,
    assigneeId: before.rmId ?? actorId,
    subjectType: subject.subjectType,
    subjectId: subject.subjectId,
    relatedInvestorId: before.investorId ?? null,
    relatedLeadId: before.leadId ?? null,
    relatedMeetingId: before.id,
    type: "follow_up",
    title: `Re-engage — ${other ?? "client"} missed the scheduled meeting`,
    description: `${other ?? "The client"} didn't attend. Reach out to understand why and reschedule.`,
    priority: "high",
    status: "open",
    dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  } as any);
}

/** A cancelled meeting's T-1 "meeting tomorrow" reminder is cancelled with it. */
export async function cancelMeetingReminders(tx: Tx, tenantId: string, meetingIds: string[]) {
  if (meetingIds.length === 0) return;
  await tx.execute(sql`
    UPDATE tasks SET status = 'cancelled', updated_at = now()
     WHERE tenant_id = ${tenantId}::uuid
       AND status NOT IN ('completed', 'cancelled')
       AND id IN (
         SELECT reminder_task_id FROM review_meetings
          WHERE tenant_id = ${tenantId}::uuid
            AND reminder_task_id IS NOT NULL
            AND id IN (${sql.join(meetingIds.map((i) => sql`${i}::uuid`), sql`, `)})
       )
  `);
}

/** What a completion booked as the next review: this subject, under that meeting. */
const AUTO_NEXT_SUBJECT = "Next review (auto-scheduled)";

/** The completion is taken back, so the review it booked goes too — unless someone has worked on it since. */
export async function cancelAutoNextReview(tx: Tx, tenantId: string, meetingId: string): Promise<void> {
  const gone = (await tx.execute(sql`
    UPDATE review_meetings SET status = 'cancelled', updated_at = now()
     WHERE tenant_id = ${tenantId}::uuid AND parent_meeting_id = ${meetingId}::uuid
       AND subject = ${AUTO_NEXT_SUBJECT} AND status = 'scheduled' AND COALESCE(reschedule_count, 0) = 0
    RETURNING id::text AS id
  `)).rows as Array<{ id: string }>;
  await cancelMeetingReminders(tx, tenantId, gone.map((r) => r.id));
}

/** Re-score a client's stored health; never fails the save it follows. */
async function rescoreHealth(tx: Tx, tenantId: string, investorId: string): Promise<void> {
  try {
    await tx.transaction(async (sp: Tx) => {
      await getClientHealth(sp, tenantId, investorId);
    });
  } catch {
    /* the nightly / on-open refresh catches it */
  }
}

/**
 * The date of a meeting already held was corrected. When that meeting IS the
 * client's last review (its date is what last_review_at holds), the review
 * follows the corrected date and the next review is re-derived from the
 * client's cadence. A review that came from somewhere else is left alone.
 */
export async function restampCorrectedReview(tx: Tx, args: {
  tenantId: string;
  investorId: string;
  oldDate: Date;
  newDate: Date;
}): Promise<void> {
  const [iv] = await tx
    .select({ rf: investors.reviewFrequency, rfd: investors.reviewFrequencyDays, last: investors.lastReviewAt })
    .from(investors)
    .where(and(eq(investors.id, args.investorId), eq(investors.tenantId, args.tenantId)))
    .limit(1);
  if (!iv?.last || new Date(iv.last).getTime() !== args.oldDate.getTime()) return;
  const reviewed = new Date(Math.min(args.newDate.getTime(), Date.now()));
  const next = computeNextReview(reviewed, iv.rf as ReviewFrequency | null, iv.rfd) ?? new Date(reviewed.getTime() + 180 * 24 * 60 * 60 * 1000);
  await tx
    .update(investors)
    .set({ lastReviewAt: reviewed, nextReviewAt: next, updatedAt: new Date() })
    .where(and(eq(investors.id, args.investorId), eq(investors.tenantId, args.tenantId)));
  await rescoreHealth(tx, args.tenantId, args.investorId);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A completed meeting undone — cancelled, deleted, or moved back off
 * "completed" — gives back the review it recorded. Completing it moved the
 * client's (and the household's, and the family's) last / next review; left
 * there, a meeting logged by mistake kept the client "reviewed" forever.
 *
 * Only a review date this meeting could have written is touched: one between
 * the day it was logged (a meeting marked done early is reviewed that day) and
 * its own date. If another completed meeting of the household covers that
 * window or later, nothing moves. Otherwise the review falls back to the
 * latest remaining completed meeting, or to none, and the next review is
 * worked out again from the cadence. Call with the row as it was BEFORE the
 * change.
 */
export async function unwindMeetingReview(tx: Tx, tenantId: string, m: MeetingRow): Promise<void> {
  if (m.status !== "completed" || (!m.investorId && !m.familyId)) return;
  await cancelAutoNextReview(tx, tenantId, m.id);
  const md = new Date(m.meetingDate).getTime();
  const created = m.createdAt ? new Date(m.createdAt).getTime() : md;
  const lo = new Date(Math.min(md, created) - DAY_MS);
  const hi = new Date(md + DAY_MS);

  const [head] = m.investorId
    ? await tx
        .select({ familyId: investors.familyId })
        .from(investors)
        .where(and(eq(investors.id, m.investorId), eq(investors.tenantId, tenantId)))
        .limit(1)
    : [];
  const familyId = (m.familyId ?? head?.familyId ?? null) as string | null;

  const people = (await tx.execute(sql`
    SELECT id, last_review_at, review_frequency, review_frequency_days, onboarded_at, created_at
      FROM investors
     WHERE tenant_id = ${tenantId}::uuid
       AND (id = ${m.investorId ?? null}::uuid
            ${familyId ? sql`OR (family_id = ${familyId}::uuid AND deleted_at IS NULL AND merged_into_id IS NULL)` : sql``})
  `)).rows as Array<{
    id: string; last_review_at: string | null; review_frequency: string | null;
    review_frequency_days: number | null; onboarded_at: string | null; created_at: string;
  }>;
  const ids = people.map((p) => p.id);

  // The household's latest completed meeting other than this one.
  const r = (await tx.execute(sql`
    SELECT MAX(LEAST(meeting_date, now())) AS last
      FROM review_meetings
     WHERE tenant_id = ${tenantId}::uuid
       AND id <> ${m.id}::uuid
       AND status = 'completed'
       AND (${ids.length ? sql`investor_id IN (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})` : sql`false`}
            ${familyId ? sql`OR family_id = ${familyId}::uuid` : sql``})
  `)).rows[0] as { last: string | null } | undefined;
  const remaining = r?.last ? new Date(r.last) : null;
  if (remaining && remaining.getTime() >= lo.getTime()) return;

  const inWindow = (v: string | Date | null) => {
    if (!v) return false;
    const t = new Date(v).getTime();
    return t >= lo.getTime() && t <= hi.getTime();
  };

  for (const p of people) {
    if (!inWindow(p.last_review_at)) continue;
    const base = remaining ?? new Date(p.onboarded_at ?? p.created_at);
    const next = computeNextReview(base, p.review_frequency as ReviewFrequency | null, p.review_frequency_days)
      ?? new Date(base.getTime() + 180 * DAY_MS);
    await tx
      .update(investors)
      .set({ lastReviewAt: remaining, nextReviewAt: next, updatedAt: new Date() } as any)
      .where(and(eq(investors.id, p.id), eq(investors.tenantId, tenantId)));
    await rescoreHealth(tx, tenantId, p.id);
  }

  if (familyId) {
    const [fam] = await tx
      .select({ rf: families.reviewFrequency, first: families.firstMeetingDate, last: families.lastReviewAt })
      .from(families)
      .where(and(eq(families.id, familyId), eq(families.tenantId, tenantId)))
      .limit(1);
    if (fam && inWindow(fam.last)) {
      const next = nextFamilyReview({ frequency: fam.rf, firstMeeting: fam.first, lastReview: remaining, now: new Date() });
      await tx
        .update(families)
        .set({ lastReviewAt: remaining, nextReviewAt: next ?? null, updatedAt: new Date() } as any)
        .where(and(eq(families.id, familyId), eq(families.tenantId, tenantId)));
      await recomputeFamilyHealth(tx, familyId);
    }
  }
}
