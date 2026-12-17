/**
 * The client Timeline, for GET /api/investors/[id]/history. Merged newest first:
 *   - the record's creation, edits and documents (`client_history`, written by
 *     the triggers of migration 0370);
 *   - its onboarding journey: the stage moves made since the person became a
 *     client (`lead_stage_history` of the lead they came from);
 *   - records merged into this one.
 * The wording is history-format.ts. The caller has already checked that the
 * viewer may see the client.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { ChangeLine, RawChange } from "@/lib/tasks/history-format";
import { loadClientCategories } from "./client-categories-server";
import { describeClientChanges, describeClientDocument, emptyClientLookups } from "./history-format";

export type ClientTimelineEntry = {
  id: string;
  /** ISO instant. */
  at: string;
  /** Null = a system change. */
  actorName: string | null;
  event: "created" | "updated";
  changes: ChangeLine[];
  note?: string;
};

export type ClientTimeline = {
  entries: ClientTimelineEntry[];
  /** The client predates the history: what happened before it was switched on is not listed. */
  earlierEditsNotItemised: boolean;
};

type HistoryRow = {
  id: string; actor_user_id: string | null; event: string;
  changes: Record<string, unknown> | null; at: string | Date;
};
type StageRow = { id: string; stage_key: string; entered_at: string | Date; exited_at: string | Date | null; completed_by: string | null; instance_id: string };

const iso = (v: string | Date) => (v instanceof Date ? v : new Date(v)).toISOString();
const cleanName = (n: string) => n.replace(/\s*\([^)]*\)\s*$/, "") || n;
const ids = (set: Set<string>) => sql.join([...set].map((v) => sql`${v}::uuid`), sql`, `);

const USER_FIELDS = ["rm_id"];
const BRANCH_FIELDS = ["branch_id"];
const FAMILY_FIELDS = ["family_id"];
const CLIENT_FIELDS = ["guardian_investor_id", "referred_by_investor_id", "merged_into_id"];

export async function loadClientTimeline(
  tx: Tx,
  tenantId: string,
  clientId: string,
  opts: {
    /** Columns the viewer's licence hides (hiddenClientColumns). */
    hidden?: Set<string>;
    /** Stage key → name, when the viewer may see the onboarding journey. */
    stageName?: ((key: string) => string) | null;
  } = {},
): Promise<ClientTimeline | null> {
  const client = (await tx.execute(sql`
    SELECT created_at, updated_at FROM investors WHERE id = ${clientId}::uuid AND tenant_id = ${tenantId}::uuid
  `)).rows[0] as { created_at: string | Date; updated_at: string | Date } | undefined;
  if (!client) return null;

  const own = (await tx.execute(sql`
    SELECT id, actor_user_id, event, changes, at FROM client_history
     WHERE tenant_id = ${tenantId}::uuid AND client_id = ${clientId}::uuid
     ORDER BY at DESC, id DESC LIMIT 500
  `)).rows as unknown as HistoryRow[];
  const created = own.find((r) => r.event === "created")
    // Past 500 changes the creation is off the end of the list.
    ?? ((await tx.execute(sql`
      SELECT id, actor_user_id, event, changes, at FROM client_history
       WHERE tenant_id = ${tenantId}::uuid AND client_id = ${clientId}::uuid AND event = 'created' LIMIT 1
    `)).rows[0] as unknown as HistoryRow | undefined);

  // Who added a client that is older than the history, where the audit log says.
  const added = created ? undefined : (await tx.execute(sql`
    SELECT actor_user_id::text AS actor_user_id FROM audit_log
     WHERE tenant_id = ${tenantId}::uuid AND entity_type = 'investor' AND entity_id = ${clientId}::uuid
       AND action = 'investor.create'
     ORDER BY at ASC LIMIT 1
  `)).rows[0] as { actor_user_id: string | null } | undefined;

  const cameFromLead = (await tx.execute(sql`
    SELECT 1 FROM leads WHERE converted_investor_id = ${clientId}::uuid AND tenant_id = ${tenantId}::uuid LIMIT 1
  `)).rows.length > 0;

  const stages = opts.stageName && cameFromLead
    ? ((await tx.execute(sql`
        SELECT h.id, h.stage_key, h.entered_at, h.exited_at, h.completed_by, h.instance_id::text AS instance_id
          FROM lead_stage_history h
          JOIN leads l ON l.id = h.lead_id AND l.tenant_id = h.tenant_id
         WHERE h.tenant_id = ${tenantId}::uuid AND l.converted_investor_id = ${clientId}::uuid
         ORDER BY h.instance_id, h.entered_at ASC, h.exited_at ASC NULLS LAST LIMIT 200
      `)).rows as unknown as StageRow[])
    : [];

  const merged = (await tx.execute(sql`
    SELECT id::text AS id, name, merged_at, merged_by_id::text AS merged_by_id FROM investors
     WHERE tenant_id = ${tenantId}::uuid AND merged_into_id = ${clientId}::uuid AND merged_at IS NOT NULL
     ORDER BY merged_at DESC LIMIT 50
  `)).rows as Array<{ id: string; name: string; merged_at: string | Date; merged_by_id: string | null }>;

  // Names behind the ids, fetched once.
  const userIds = new Set<string>();
  const branchIds = new Set<string>();
  const familyIds = new Set<string>();
  const clientIds = new Set<string>();
  const take = (set: Set<string>, v: unknown) => { if (typeof v === "string" && v) set.add(v); };
  take(userIds, added?.actor_user_id);
  take(userIds, created?.actor_user_id);
  for (const r of own) {
    take(userIds, r.actor_user_id);
    if (r.event !== "updated") continue;
    const changes = (r.changes ?? {}) as Record<string, RawChange>;
    const both = (set: Set<string>, fields: string[]) => {
      for (const f of fields) { take(set, changes[f]?.from); take(set, changes[f]?.to); }
    };
    both(userIds, USER_FIELDS);
    both(branchIds, BRANCH_FIELDS);
    both(familyIds, FAMILY_FIELDS);
    both(clientIds, CLIENT_FIELDS);
  }
  for (const s of stages) take(userIds, s.completed_by);
  for (const m of merged) take(userIds, m.merged_by_id);

  const lookups = emptyClientLookups();
  const names = async (into: Map<string, string>, set: Set<string>, query: (list: ReturnType<typeof ids>) => ReturnType<typeof sql>) => {
    if (!set.size) return;
    const rows = (await tx.execute(query(ids(set)))).rows as Array<{ id: string; name: string | null }>;
    for (const r of rows) if (r.name) into.set(r.id, r.name);
  };
  await names(lookups.users, userIds, (l) => sql`SELECT id::text AS id, name FROM users WHERE tenant_id = ${tenantId}::uuid AND id IN (${l})`);
  for (const [k, v] of lookups.users) lookups.users.set(k, cleanName(v));
  await names(lookups.branches, branchIds, (l) => sql`SELECT id::text AS id, name FROM branches WHERE tenant_id = ${tenantId}::uuid AND id IN (${l})`);
  await names(lookups.families, familyIds, (l) => sql`SELECT id::text AS id, COALESCE(family_name, head_name) AS name FROM families WHERE tenant_id = ${tenantId}::uuid AND id IN (${l})`);
  await names(lookups.clients, clientIds, (l) => sql`SELECT id::text AS id, name FROM investors WHERE tenant_id = ${tenantId}::uuid AND id IN (${l})`);

  const changed = new Set(own.flatMap((r) => (r.event === "updated" ? Object.keys(r.changes ?? {}) : [])));
  if (changed.has("client_category")) {
    for (const [code, label] of Object.entries((await loadClientCategories(tx)).labels)) lookups.categories.set(code, label);
  }
  if (changed.has("custom_fields")) {
    const defs = (await tx.execute(sql`
      SELECT key, label FROM custom_field_defs WHERE tenant_id = ${tenantId}::uuid AND entity = 'investor'
    `)).rows as Array<{ key: string; label: string }>;
    for (const d of defs) lookups.customFields.set(d.key, d.label);
  }

  const nameOf = (userId: string | null | undefined) => (userId ? lookups.users.get(userId) ?? "A removed user" : null);
  const entries: ClientTimelineEntry[] = [];

  entries.push({
    id: created?.id ?? `created-${clientId}`,
    at: iso(created?.at ?? client.created_at),
    // With no history row and nothing in the audit log, who added them is not known.
    actorName: created ? nameOf(created.actor_user_id) : added ? nameOf(added.actor_user_id) : "Not recorded",
    event: "created",
    changes: [],
    note: cameFromLead ? "Came from a lead" : undefined,
  });

  for (const r of own) {
    if (r.event === "created") continue;
    const changes = r.event === "updated"
      ? describeClientChanges(r.changes as Record<string, RawChange> | null, lookups, opts.hidden)
      : describeClientDocument(r.event as "document_added" | "document_removed", r.changes?.document);
    entries.push({ id: r.id, at: iso(r.at), actorName: nameOf(r.actor_user_id), event: "updated", changes });
  }

  // The journey: a finished stay, and the stage that came after it.
  const since = new Date(client.created_at).getTime() - 60_000;
  stages.forEach((s, i) => {
    const next = stages[i + 1];
    if (!s.exited_at || !next || next.instance_id !== s.instance_id || new Date(s.exited_at).getTime() < since) return;
    entries.push({
      id: `stage-${s.id}`,
      at: iso(s.exited_at),
      actorName: nameOf(s.completed_by),
      event: "updated",
      changes: [{ field: "stage", label: "Onboarding Stage", from: opts.stageName!(s.stage_key), to: opts.stageName!(next.stage_key), kind: "set" }],
    });
  });

  for (const m of merged) {
    entries.push({
      id: `merged-${m.id}`,
      at: iso(m.merged_at),
      actorName: nameOf(m.merged_by_id),
      event: "updated",
      changes: [{ field: "merged", label: "Merged record", from: null, to: `${m.name} was merged into this client`, kind: "note", topic: "Merged records" }],
    });
  }

  const shown = entries.filter((e) => e.event === "created" || e.changes.length > 0);
  // Newest first; the creation stays at the bottom when instants tie.
  shown.sort((a, b) => (a.at !== b.at ? (a.at < b.at ? 1 : -1) : a.event === "created" ? 1 : b.event === "created" ? -1 : 0));

  const editedSince = new Date(client.updated_at).getTime() - new Date(client.created_at).getTime() > 60_000;
  return { entries: shown, earlierEditsNotItemised: !created && editedSince };
}
