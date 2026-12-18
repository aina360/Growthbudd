/**
 * The meeting Timeline, for GET /api/review-meetings/[id]/history: when the meeting
 * was scheduled and by whom, then every edit — field, from → to — newest first.
 * The rows are written by the `review_meetings_record_history` trigger (migration
 * 0380); this puts names to the ids in them. The wording is history-format.ts. The
 * caller has already checked that the viewer may see the meeting.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { ChangeLine, RawChange } from "@/lib/tasks/history-format";
import { describeMeetingChanges, type MeetingLookups } from "./history-format";

export type MeetingTimelineEntry = {
  id: string;
  /** ISO instant. */
  at: string;
  /** Null = a system change. */
  actorName: string | null;
  event: "created" | "updated";
  changes: ChangeLine[];
  note?: string;
};

export type MeetingTimeline = {
  entries: MeetingTimelineEntry[];
  /** It predates the field history: edits made before it was switched on are not itemised. */
  earlierEditsNotItemised: boolean;
};

type HistoryRow = { id: string; actor_user_id: string | null; event: string; changes: Record<string, RawChange> | null; at: string | Date };

const iso = (v: string | Date) => (v instanceof Date ? v : new Date(v)).toISOString();
const cleanName = (n: string) => n.replace(/\s*\([^)]*\)\s*$/, "") || n;

export async function loadMeetingTimeline(tx: Tx, tenantId: string, id: string): Promise<MeetingTimeline | null> {
  const meeting = (await tx.execute(sql`
    SELECT created_at, updated_at, rm_id::text AS rm_id FROM review_meetings
     WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid
  `)).rows[0] as { created_at: string | Date; updated_at: string | Date; rm_id: string | null } | undefined;
  if (!meeting) return null;

  const rows = (await tx.execute(sql`
    SELECT id, actor_user_id::text AS actor_user_id, event, changes, at FROM meeting_history
     WHERE tenant_id = ${tenantId}::uuid AND meeting_id = ${id}::uuid
     ORDER BY at DESC, id DESC LIMIT 500
  `)).rows as unknown as HistoryRow[];

  // A meeting scheduled before the history existed: who made it is in the audit trail.
  const created = rows.find((r) => r.event === "created");
  let creatorId: string | null = created ? created.actor_user_id : null;
  if (!created) {
    const a = (await tx.execute(sql`
      SELECT actor_user_id::text AS actor_user_id FROM audit_log
       WHERE tenant_id = ${tenantId}::uuid AND entity_type = 'review_meeting' AND entity_id = ${id}::uuid
         AND action = 'review_meeting.create'
       ORDER BY at ASC LIMIT 1
    `)).rows[0] as { actor_user_id: string | null } | undefined;
    creatorId = a?.actor_user_id ?? null;
  }

  // Names behind the ids, fetched once.
  const userIds = new Set<string>();
  const recordIds = new Set<string>();
  const take = (set: Set<string>, v: unknown) => { if (typeof v === "string" && v) set.add(v); };
  take(userIds, creatorId);
  for (const r of rows) {
    take(userIds, r.actor_user_id);
    take(userIds, r.changes?.rm_id?.from);
    take(userIds, r.changes?.rm_id?.to);
    for (const f of ["investor_id", "lead_id", "family_id"]) {
      take(recordIds, r.changes?.[f]?.from);
      take(recordIds, r.changes?.[f]?.to);
    }
    for (const side of ["from", "to"] as const) {
      const items = r.changes?.action_items?.[side];
      if (Array.isArray(items)) for (const i of items) take(userIds, (i as { assigneeId?: unknown })?.assigneeId);
    }
  }

  const lookups: MeetingLookups = { users: new Map(), records: new Map() };
  if (userIds.size) {
    const list = (await tx.execute(sql`
      SELECT id::text AS id, name FROM users
       WHERE tenant_id = ${tenantId}::uuid AND id IN (${sql.join([...userIds].map((u) => sql`${u}::uuid`), sql`, `)})
    `)).rows as Array<{ id: string; name: string }>;
    for (const u of list) lookups.users.set(u.id, cleanName(u.name));
  }
  if (recordIds.size) {
    const ids = sql.join([...recordIds].map((r) => sql`${r}::uuid`), sql`, `);
    const list = (await tx.execute(sql`
      SELECT id::text AS id, name FROM investors WHERE tenant_id = ${tenantId}::uuid AND id IN (${ids})
      UNION ALL
      SELECT id::text AS id, name FROM leads WHERE tenant_id = ${tenantId}::uuid AND id IN (${ids})
      UNION ALL
      SELECT id::text AS id, COALESCE(family_name, head_name) AS name FROM families WHERE tenant_id = ${tenantId}::uuid AND id IN (${ids})
    `)).rows as Array<{ id: string; name: string }>;
    for (const r of list) lookups.records.set(r.id, r.name);
  }
  const nameOf = (userId: string | null) => (userId ? lookups.users.get(userId) ?? "A removed user" : null);

  const entries: MeetingTimelineEntry[] = [{
    id: created?.id ?? `created-${id}`,
    at: iso(created?.at ?? meeting.created_at),
    actorName: nameOf(creatorId),
    event: "created",
    changes: [],
  }];
  for (const r of rows) {
    if (r.event !== "updated") continue;
    entries.push({ id: r.id, at: iso(r.at), actorName: nameOf(r.actor_user_id), event: "updated", changes: describeMeetingChanges(r.changes, lookups) });
  }

  const shown = entries.filter((e) => e.event === "created" || e.changes.length > 0);
  // Newest first; the creation stays at the bottom when instants tie.
  shown.sort((a, b) => (a.at !== b.at ? (a.at < b.at ? 1 : -1) : a.event === "created" ? 1 : b.event === "created" ? -1 : 0));

  const editedSince = new Date(meeting.updated_at).getTime() - new Date(meeting.created_at).getTime() > 60_000;
  return { entries: shown, earlierEditsNotItemised: !created && editedSince };
}
