/**
 * Removing meetings for good (the meeting page, the list's ⋯ menu and its
 * selection bar). Any meeting may go, completed ones too (the owner's decision,
 * 2027-01-01), by someone who may delete records and manage that meeting —
 * the caller checks both. SERVER-ONLY.
 *
 * What it tidies: the review a completed meeting recorded is given back and the
 * next review it booked is cancelled; its reminder tasks are cancelled; tasks
 * and follow-up meetings pointing at it are unlinked, not deleted (an action
 * item's task is the assignee's work). Its portfolio review and Timeline go
 * with the row; the audit log keeps the whole meeting.
 */

import { sql, and, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { reviewMeetings } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { cancelAutoNextReview, unwindMeetingReview } from "@/lib/review-meetings/complete";

type Meeting = typeof reviewMeetings.$inferSelect;

/** Removes the rows given. Returns the Teams meetings still to be taken off calendars, after the commit. */
export async function purgeMeetings(
  tx: Tx,
  who: { tenantId: string; userId: string; clientMeta?: Record<string, unknown> },
  rows: Meeting[],
): Promise<string[]> {
  if (!rows.length) return [];
  const ids = rows.map((m) => m.id);
  const list = sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);

  // Before the follow-ups are unlinked: the booked next review is found through that link.
  for (const m of rows) if (m.status === "completed") await cancelAutoNextReview(tx, who.tenantId, m.id);

  const reminders = rows.flatMap((m) => [m.reminderTaskId, (m as { notesReminderTaskId?: string | null }).notesReminderTaskId]).filter((t): t is string => !!t);
  if (reminders.length) {
    await tx.execute(sql`
      UPDATE tasks SET status = 'cancelled', updated_at = now()
       WHERE tenant_id = ${who.tenantId}::uuid
         AND id IN (${sql.join(reminders.map((t) => sql`${t}::uuid`), sql`, `)})
         AND status IN ('open', 'in_progress', 'blocked')
    `);
  }
  // Keep the work, drop the pointer.
  await tx.execute(sql`
    UPDATE tasks SET related_meeting_id = NULL, updated_at = now()
     WHERE tenant_id = ${who.tenantId}::uuid AND related_meeting_id IN (${list})
  `);
  await tx.execute(sql`
    UPDATE review_meetings SET parent_meeting_id = NULL, updated_at = now()
     WHERE tenant_id = ${who.tenantId}::uuid AND parent_meeting_id IN (${list})
  `);
  await tx.delete(reviewMeetings).where(and(eq(reviewMeetings.tenantId, who.tenantId), inArray(reviewMeetings.id, ids)));

  // With every row gone, so none of them stands in as another's "latest review".
  for (const m of rows) {
    await unwindMeetingReview(tx, who.tenantId, m);
    await recordAudit(tx, {
      tenantId: who.tenantId,
      actorUserId: who.userId,
      action: "review_meeting.delete",
      entityType: "review_meeting",
      entityId: m.id,
      before: JSON.parse(JSON.stringify(m)),
      ...who.clientMeta,
    });
  }

  const now = Date.now();
  return rows.flatMap((m) => (m.teamsMeetingId && new Date(m.meetingDate).getTime() > now ? [m.teamsMeetingId] : []));
}
