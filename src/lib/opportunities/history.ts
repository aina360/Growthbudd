/**
 * The opportunity Timeline, for GET /api/opportunities/[id]/history. Its
 * records, merged newest first:
 *   - the opportunity's own creation and edits (`opportunity_history`, written
 *     by the trigger of migration 0312);
 *   - its journey: every stage move with its remark (`blueprint_stage_history`);
 *   - its tasks — follow-ups, hand-offs, the RTA check, refunds — created,
 *     moved, completed (`task_history`);
 *   - on an insurance one, the quotes asked from insurers (`audit_log`).
 * The wording is history-format.ts. The caller has already checked that the
 * viewer may see the opportunity.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { ChangeLine, RawChange } from "@/lib/tasks/history-format";
import {
  describeOpportunityChanges, describeRfqEvent, describeStageMove, describeTaskChanges, describeTaskCreated, type OpportunityLookups,
} from "./history-format";
import { OPPORTUNITY_SOURCE_LABELS, type OpportunitySource } from "./products";

export type OpportunityTimelineEntry = {
  id: string;
  /** ISO instant. */
  at: string;
  /** Null = a system change. */
  actorName: string | null;
  event: "created" | "updated";
  changes: ChangeLine[];
  /** Under the opening line: how it was opened. */
  note?: string;
};

export type OpportunityTimeline = {
  entries: OpportunityTimelineEntry[];
  /** It predates the field history: edits made before it was switched on are not itemised. */
  earlierEditsNotItemised: boolean;
};

type HistoryRow = { id: string; actor_user_id: string | null; event: string; changes: Record<string, RawChange> | null; at: string | Date };
type TaskHistoryRow = HistoryRow & { task_id: string };
type StageRow = { id: string; stage_key: string; entered_at: string | Date; exited_at: string | Date | null; completed_by: string | null; remarks: string | null };
type TaskRow = { id: string; title: string; assignee_id: string | null; due_at: string | Date | null; created_at: string | Date; created_by_id: string | null };

const iso = (v: string | Date) => (v instanceof Date ? v : new Date(v)).toISOString();
const cleanName = (n: string) => n.replace(/\s*\([^)]*\)\s*$/, "") || n;

export async function loadOpportunityTimeline(tx: Tx, tenantId: string, id: string): Promise<OpportunityTimeline | null> {
  const opp = (await tx.execute(sql`
    SELECT created_at, updated_at, created_by, source, pipeline FROM client_opportunities
     WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid
  `)).rows[0] as { created_at: string | Date; updated_at: string | Date; created_by: string | null; source: string; pipeline: string } | undefined;
  if (!opp) return null;

  const own = (await tx.execute(sql`
    SELECT id, actor_user_id, event, changes, at FROM opportunity_history
     WHERE tenant_id = ${tenantId}::uuid AND opportunity_id = ${id}::uuid
     ORDER BY at DESC, id DESC LIMIT 500
  `)).rows as unknown as HistoryRow[];

  const stages = (await tx.execute(sql`
    SELECT id, stage_key, entered_at, exited_at, completed_by, remarks FROM blueprint_stage_history
     WHERE tenant_id = ${tenantId}::uuid AND subject_type = 'opportunity' AND subject_id = ${id}::uuid
     ORDER BY entered_at ASC, exited_at ASC NULLS LAST LIMIT 200
  `)).rows as unknown as StageRow[];

  const tasks = (await tx.execute(sql`
    SELECT id::text AS id, title, assignee_id::text AS assignee_id, due_at, created_at, created_by_id::text AS created_by_id
      FROM tasks
     WHERE tenant_id = ${tenantId}::uuid
       AND (meta ->> 'opportunityId' = ${id} OR meta ->> 'opportunityStepOf' = ${id}
            OR meta ->> 'wonOpportunityId' = ${id} OR meta ->> 'refundOf' = ${id})
     ORDER BY created_at ASC LIMIT 100
  `)).rows as unknown as TaskRow[];

  const taskRows = tasks.length
    ? ((await tx.execute(sql`
        SELECT id, task_id::text AS task_id, actor_user_id, event, changes, at FROM task_history
         WHERE tenant_id = ${tenantId}::uuid AND event IN ('created', 'updated')
           AND task_id IN (${sql.join(tasks.map((t) => sql`${t.id}::uuid`), sql`, `)})
         ORDER BY at ASC, id ASC LIMIT 600
      `)).rows as unknown as TaskHistoryRow[])
    : [];

  const quotes = opp.pipeline === "insurance"
    ? ((await tx.execute(sql`
        SELECT id::text AS id, actor_user_id::text AS actor_user_id, action, after, at FROM audit_log
         WHERE tenant_id = ${tenantId}::uuid AND entity_type = 'opportunity' AND entity_id = ${id}::uuid AND action LIKE 'insurance_rfq.%'
         ORDER BY at ASC LIMIT 200
      `)).rows as Array<{ id: string; actor_user_id: string | null; action: string; after: Record<string, unknown> | null; at: string | Date }>)
    : [];

  // Names behind the ids, fetched once.
  const userIds = new Set<string>();
  const meetingIds = new Set<string>();
  const take = (set: Set<string>, v: unknown) => { if (typeof v === "string" && v) set.add(v); };
  take(userIds, opp.created_by);
  for (const r of [...own, ...taskRows]) take(userIds, r.actor_user_id);
  for (const r of quotes) take(userIds, r.actor_user_id);
  for (const s of stages) take(userIds, s.completed_by);
  for (const t of tasks) { take(userIds, t.assignee_id); take(userIds, t.created_by_id); }
  for (const r of own) {
    for (const field of ["owner_id", "co_owner_id"]) {
      take(userIds, r.changes?.[field]?.from);
      take(userIds, r.changes?.[field]?.to);
    }
    take(meetingIds, r.changes?.meeting_id?.from);
    take(meetingIds, r.changes?.meeting_id?.to);
  }
  for (const r of taskRows) {
    take(userIds, r.changes?.assignee_id?.from);
    take(userIds, r.changes?.assignee_id?.to);
  }

  const lookups: OpportunityLookups = { users: new Map(), meetings: new Map() };
  if (userIds.size) {
    const rows = (await tx.execute(sql`
      SELECT id::text AS id, name FROM users
       WHERE tenant_id = ${tenantId}::uuid AND id IN (${sql.join([...userIds].map((u) => sql`${u}::uuid`), sql`, `)})
    `)).rows as Array<{ id: string; name: string }>;
    for (const u of rows) lookups.users.set(u.id, cleanName(u.name));
  }
  if (meetingIds.size) {
    const rows = (await tx.execute(sql`
      SELECT id::text AS id, meeting_date FROM review_meetings
       WHERE tenant_id = ${tenantId}::uuid AND id IN (${sql.join([...meetingIds].map((m) => sql`${m}::uuid`), sql`, `)})
    `)).rows as Array<{ id: string; meeting_date: string | Date }>;
    for (const m of rows) lookups.meetings.set(m.id, iso(m.meeting_date));
  }
  const nameOf = (userId: string | null) => (userId ? lookups.users.get(userId) ?? "A removed user" : null);

  const entries: OpportunityTimelineEntry[] = [];

  // The opportunity itself.
  const created = own.find((r) => r.event === "created");
  entries.push({
    id: created?.id ?? `created-${id}`,
    at: iso(created?.at ?? opp.created_at),
    actorName: nameOf(created ? created.actor_user_id : opp.created_by),
    event: "created",
    changes: [],
    note: `Came from: ${OPPORTUNITY_SOURCE_LABELS[opp.source as OpportunitySource] ?? opp.source}`,
  });
  for (const r of own) {
    if (r.event !== "updated") continue;
    entries.push({ id: r.id, at: iso(r.at), actorName: nameOf(r.actor_user_id), event: "updated", changes: describeOpportunityChanges(r.changes, lookups) });
  }

  // The journey: a finished stay, and the stage that came after it.
  stages.forEach((s, i) => {
    const next = stages[i + 1];
    if (!s.exited_at || !next) return;
    entries.push({
      id: `stage-${s.id}`,
      at: iso(s.exited_at),
      actorName: nameOf(s.completed_by),
      event: "updated",
      changes: describeStageMove(s.stage_key, next.stage_key, s.remarks),
    });
  });

  // Its tasks. What a task was created with is read back from its first change.
  const byTask = new Map<string, TaskHistoryRow[]>();
  for (const r of taskRows) byTask.set(r.task_id, [...(byTask.get(r.task_id) ?? []), r]);
  for (const t of tasks) {
    const rows = byTask.get(t.id) ?? [];
    const born = rows.find((r) => r.event === "created");
    const first = (field: string, now: unknown) => {
      const change = rows.find((r) => r.event === "updated" && r.changes && field in r.changes);
      return change ? change.changes![field].from : now;
    };
    entries.push({
      id: `task-${t.id}`,
      at: iso(born?.at ?? t.created_at),
      actorName: nameOf(born ? born.actor_user_id : t.created_by_id),
      event: "updated",
      // A task older than the task history may have moved since: say only that it was added.
      changes: describeTaskCreated(
        born
          ? { id: t.id, title: t.title, due: first("due_at", t.due_at ? iso(t.due_at) : null), assigneeId: first("assignee_id", t.assignee_id) as string | null }
          : { id: t.id, title: t.title },
        lookups,
      ),
    });
    for (const r of rows) {
      if (r.event !== "updated") continue;
      entries.push({ id: r.id, at: iso(r.at), actorName: nameOf(r.actor_user_id), event: "updated", changes: describeTaskChanges(t.id, t.title, r.changes, lookups) });
    }
  }

  // Insurer quotes asked, answered and sent to the client (lib/insurance/rfq).
  for (const r of quotes) entries.push({ id: `rfq-${r.id}`, at: iso(r.at), actorName: r.actor_user_id ? nameOf(r.actor_user_id) : null, event: "updated", changes: describeRfqEvent(r.action, r.after) });

  const shown = entries.filter((e) => e.event === "created" || e.changes.length > 0);
  // Newest first; the creation stays at the bottom when instants tie.
  shown.sort((a, b) => (a.at !== b.at ? (a.at < b.at ? 1 : -1) : a.event === "created" ? 1 : b.event === "created" ? -1 : 0));

  const editedSince = new Date(opp.updated_at).getTime() - new Date(opp.created_at).getTime() > 60_000;
  return { entries: shown, earlierEditsNotItemised: !created && editedSince };
}
