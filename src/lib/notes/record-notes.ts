/**
 * The Notes card on a lead or a client — every note written about the
 * person, newest first. SERVER-ONLY.
 *
 * Notes live in two stores, and the card used to read only one of them:
 *   - `activities` — the interaction log. "Add note", "Log call / visit",
 *     check-ins and the mobile call sync all write here, for leads and
 *     clients alike.
 *   - `leads.follow_up_notes` — a lead's older text log. The lead notes route
 *     still appends to it (and mirrors each entry into `activities`).
 * A lead's card read only the text log, so a note logged anywhere else never
 * showed ("No notes yet." on a lead with notes). Both are merged here with the
 * timeline's own rules (lib/timeline), so one note logged into both stores
 * appears once. Only entries that carry text are notes.
 *
 * A note can be edited (`withEditState`, 2026-12-04): by whoever wrote it, or
 * a firm-wide manager — PATCH /api/activities/[id]'s own rule. A lead's entry
 * that is only in the text log is saved with PATCH /api/leads/[id]/notes.
 */

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { activities, users } from "@/db/schema";
import { fromActivities, fromLeadNotes, mergeTimeline, type TimelineItem } from "@/lib/timeline";

export type RecordNote = Pick<TimelineItem, "id" | "kind" | "at" | "title" | "body" | "meta"> & {
  /**
   * Set when this viewer may change it: the stored text, without the subject
   * line, and where it lives — a logged activity, or a lead's text-log entry.
   */
  edit?: { activityId?: string; blockAt?: string; text: string };
  /** The last time its text was rewritten, and by whom. */
  edited?: { at: string; by: string | null };
};

export async function loadRecordNotes(
  tx: Tx,
  tenantId: string,
  subject: { type: "lead" | "investor"; id: string },
  followUpNotes?: string | null,
): Promise<RecordNote[]> {
  const rows = await tx
    .select({
      id: activities.id,
      kind: activities.kind,
      direction: activities.direction,
      status: activities.status,
      subject: activities.subject,
      notes: activities.notes,
      occurredAt: activities.occurredAt,
      durationSec: activities.durationSec,
      locationLabel: activities.locationLabel,
      nextFollowupAt: activities.nextFollowupAt,
      ownerName: users.name,
    })
    .from(activities)
    .leftJoin(users, eq(users.id, activities.ownerUserId))
    .where(
      and(
        eq(activities.tenantId, tenantId),
        eq(activities.subjectType, subject.type),
        eq(activities.subjectId, subject.id),
        sql`NULLIF(btrim(COALESCE(${activities.notes}, '')), '') IS NOT NULL`,
      ),
    )
    .orderBy(desc(activities.occurredAt))
    .limit(200);

  return mergeTimeline(fromActivities(rows), fromLeadNotes(followUpNotes ?? ""))
    .filter((i) => i.body && i.body.trim())
    .map(({ id, kind, at, title, body, meta }) => ({ id, kind, at, title, body, meta }));
}

/**
 * Mark each logged note with whether the viewer may edit it, and when its text
 * was last rewritten (read from the audit trail: the row's updated_at also
 * moves for a status or follow-up change).
 */
export async function withEditState(
  tx: Tx,
  tenantId: string,
  notes: RecordNote[],
  viewer: {
    userId: string;
    canEditAny: boolean;
    /** On a lead's card: its text-log entries may be edited too. */
    lead?: { id: string; userName: string | null; canEdit: boolean };
  },
): Promise<RecordNote[]> {
  const withBlocks = viewer.lead ? await withBlockState(tx, tenantId, notes, viewer, viewer.lead) : notes;
  const ids = withBlocks.flatMap((n) => (n.id.startsWith("act-") ? [n.id.slice(4)] : []));
  if (!ids.length) return withBlocks;
  const rows = await tx
    .select({ id: activities.id, ownerUserId: activities.ownerUserId, notes: activities.notes })
    .from(activities)
    .where(and(eq(activities.tenantId, tenantId), inArray(activities.id, ids)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const rewrites = (await tx.execute(sql`
    SELECT DISTINCT ON (a.entity_id) a.entity_id::text AS id, a.at, u.name AS by
      FROM audit_log a
      LEFT JOIN users u ON u.id = a.actor_user_id
     WHERE a.tenant_id = ${tenantId}::uuid AND a.entity_type = 'activity'
       AND a.action = 'activity.update' AND a.meta ->> 'notesRewritten' = 'true'
       AND a.entity_id IN (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})
     ORDER BY a.entity_id, a.at DESC
  `)).rows as Array<{ id: string; at: string | Date; by: string | null }>;
  const editedById = new Map(rewrites.map((r) => [r.id, { at: new Date(r.at).toISOString(), by: r.by }]));

  return withBlocks.map((n) => {
    if (!n.id.startsWith("act-")) return n;
    const activityId = n.id.slice(4);
    const row = byId.get(activityId);
    const mine = !!row && (viewer.canEditAny || row.ownerUserId === viewer.userId);
    return {
      ...n,
      ...(mine ? { edit: { activityId, text: row!.notes ?? "" } } : {}),
      ...(editedById.has(activityId) ? { edited: editedById.get(activityId) } : {}),
    };
  });
}

/** The same for a lead's entries that are only in its text log (`note-…`). */
async function withBlockState(
  tx: Tx,
  tenantId: string,
  notes: RecordNote[],
  viewer: { userId: string; canEditAny: boolean },
  lead: { id: string; userName: string | null; canEdit: boolean },
): Promise<RecordNote[]> {
  if (!notes.some((n) => n.id.startsWith("note-"))) return notes;
  const rewrites = (await tx.execute(sql`
    SELECT DISTINCT ON (a.meta ->> 'blockAt') a.meta ->> 'blockAt' AS block_at, a.at, u.name AS by
      FROM audit_log a
      LEFT JOIN users u ON u.id = a.actor_user_id
     WHERE a.tenant_id = ${tenantId}::uuid AND a.entity_type = 'lead' AND a.entity_id = ${lead.id}::uuid
       AND a.action = 'lead.note_edit'
     ORDER BY a.meta ->> 'blockAt', a.at DESC
  `)).rows as Array<{ block_at: string; at: string | Date; by: string | null }>;
  const editedAt = new Map(rewrites.map((r) => [r.block_at, { at: new Date(r.at).toISOString(), by: r.by }]));
  // The log names its author by name (or, from a call outcome, by user id).
  const mine = [`by ${viewer.userId}`, ...(lead.userName ? [`by ${lead.userName}`] : [])];

  return notes.map((n) => {
    if (!n.id.startsWith("note-")) return n;
    const mayEdit = lead.canEdit && (viewer.canEditAny || mine.includes(n.meta ?? ""));
    const edited = editedAt.get(n.at);
    return {
      ...n,
      ...(mayEdit ? { edit: { blockAt: n.at, text: n.body ?? "" } } : {}),
      ...(edited ? { edited } : {}),
    };
  });
}
