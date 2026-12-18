/**
 * Duplicate leads — find, merge, or mark "not duplicates". SERVER-ONLY.
 *
 * Clients already have this (Find Duplicates, Merge Clients); leads did not,
 * so the same person entered twice — a website form and a walk-in, two RMs,
 * an import run again — stayed twice, with two owners following them up.
 *
 * Two leads are the same person when they share a mobile (last ten digits,
 * main or other number), an email (main or other) or a PAN. Groups are joined
 * transitively. A pair a person has marked "not duplicates" is kept apart
 * (ignored_duplicates, entity_type 'lead').
 *
 * Merging keeps one lead:
 *   • blanks on the kept lead are filled from the others; a different mobile or
 *     email goes into its empty "other" slot rather than being lost;
 *   • tasks, meetings, messages, activities, proposals, opportunities and every
 *     other row pointing at a merged lead (any *lead_id column, and
 *     subject_type 'lead' on tasks / activities / fact-finds) move to the kept
 *     one — except blueprint journeys, which stay with their own lead;
 *   • the merged leads are deleted the way the Leads page deletes
 *     (lost_reason '__deleted__'), and the audit trail records where each went.
 * A converted lead is never merged away (its client record points at it); it
 * can only be the one kept.
 *
 * Separately, `leadsAlreadyClients` lists open leads whose mobile, email or
 * PAN belongs to a live client — a lead that should be an opportunity on the
 * client's record (see CLAUDE.md "Opportunities"), not a new person.
 */
import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { aliveClient } from "@/lib/metrics/scope";
import { recordAudit } from "@/lib/audit";
import { phoneKey } from "./rules";

export type LeadMember = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  pan: string | null;
  stage: string;
  owner: string | null;
  createdAt: string;
  converted: boolean;
};

export type LeadGroup = { key: string; reason: string; members: LeadMember[] };

type Row = LeadMember & { altPhone: string | null; altEmail: string | null };

const lower = (s: string | null) => (s ?? "").trim().toLowerCase() || null;

/** Union-find over shared keys. Pure, so it is tested without a database. */
export function groupLeads(rows: Row[], ignored: Set<string> = new Set()): LeadGroup[] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let p = parent.get(x) ?? x;
    while (p !== (parent.get(p) ?? p)) p = parent.get(p) ?? p;
    parent.set(x, p);
    return p;
  };
  const reasons = new Map<string, Set<string>>();
  const byKey = new Map<string, Row[]>();
  for (const r of rows) {
    const keys: Array<[string, string]> = [];
    for (const p of [r.phone, r.altPhone]) {
      const k = phoneKey(p);
      if (k) keys.push([`p:${k}`, "Same mobile"]);
    }
    for (const e of [r.email, r.altEmail]) {
      const k = lower(e);
      if (k && k.includes("@")) keys.push([`e:${k}`, "Same email"]);
    }
    const pan = (r.pan ?? "").trim().toUpperCase();
    if (/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) keys.push([`n:${pan}`, "Same PAN"]);
    for (const [k, why] of keys) {
      byKey.set(k, [...(byKey.get(k) ?? []), r]);
      const set = reasons.get(k) ?? new Set();
      set.add(why);
      reasons.set(k, set);
    }
  }
  const why = new Map<string, Set<string>>();
  for (const [k, list] of byKey) {
    const ids = [...new Set(list.map((r) => r.id))];
    if (ids.length < 2) continue;
    let joined = false;
    for (let i = 1; i < ids.length; i++) {
      // Join to the first earlier lead this one is not marked "not a duplicate" of.
      const j = ids.slice(0, i).find((x) => !ignored.has([x, ids[i]].sort().join("|")));
      if (j == null) continue;
      joined = true;
      const a = find(j);
      const b = find(ids[i]);
      if (a !== b) parent.set(b, a);
    }
    if (!joined) continue;
    for (const id of ids) {
      const s = why.get(id) ?? new Set();
      for (const w of reasons.get(k) ?? []) s.add(w);
      why.set(id, s);
    }
  }
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const root = find(r.id);
    groups.set(root, [...(groups.get(root) ?? []), r]);
  }
  const out: LeadGroup[] = [];
  for (const [root, list] of groups) {
    if (list.length < 2) continue;
    const rs = new Set<string>();
    for (const m of list) for (const w of why.get(m.id) ?? []) rs.add(w);
    list.sort((a, b) => Number(b.converted) - Number(a.converted) || a.createdAt.localeCompare(b.createdAt));
    out.push({
      key: root,
      reason: [...rs].join(" · "),
      members: list.map(({ altPhone: _a, altEmail: _e, ...m }) => m),
    });
  }
  return out.sort((a, b) => b.members.length - a.members.length || a.members[0].name.localeCompare(b.members[0].name));
}

export async function findLeadDuplicates(tx: Tx, tenantId: string, scope: SQL): Promise<LeadGroup[]> {
  const r = await tx.execute(sql`
    SELECT l.id, l.name, l.phone, l.alt_phone, l.email, l.alt_email, l.pan, l.stage,
           u.name AS owner, l.created_at, (l.converted_investor_id IS NOT NULL) AS converted
    FROM leads l LEFT JOIN users u ON u.id = l.owner_id
    WHERE l.tenant_id = ${tenantId} AND l.lost_reason IS DISTINCT FROM '__deleted__' AND (${scope})
  `);
  type DbLead = { id: string; name: string; phone: string | null; alt_phone: string | null; email: string | null; alt_email: string | null; pan: string | null; stage: string; owner: string | null; created_at: string | Date; converted: boolean };
  const rows: Row[] = (r.rows as DbLead[]).map((x) => ({
    id: x.id,
    name: x.name,
    phone: x.phone,
    altPhone: x.alt_phone,
    email: x.email,
    altEmail: x.alt_email,
    pan: x.pan,
    stage: x.stage,
    owner: x.owner,
    createdAt: new Date(x.created_at).toISOString(),
    converted: !!x.converted,
  }));
  const ig = await tx.execute(sql`SELECT key1_id, key2_id FROM ignored_duplicates WHERE tenant_id = ${tenantId} AND entity_type = 'lead'`);
  const ignored = new Set((ig.rows as Array<{ key1_id: string; key2_id: string }>).map((x) => [x.key1_id, x.key2_id].sort().join("|")));
  return groupLeads(rows, ignored);
}

export type LeadIsClient = { leadId: string; leadName: string; stage: string; clientId: string; clientName: string; match: string };

/** Open leads whose mobile, email or PAN belongs to a live client the viewer can see. */
export async function leadsAlreadyClients(tx: Tx, tenantId: string, leadScope: SQL, clientScope: SQL): Promise<LeadIsClient[]> {
  const r = await tx.execute(sql`
    SELECT DISTINCT ON (l.id) l.id AS lead_id, l.name AS lead_name, l.stage, i.id AS client_id, i.name AS client_name,
      CASE WHEN l.pan IS NOT NULL AND upper(l.pan) = i.pan THEN 'Same PAN'
           WHEN lower(trim(l.email)) = lower(trim(i.email)) THEN 'Same email'
           ELSE 'Same mobile' END AS match
    FROM leads l
    JOIN investors i ON i.tenant_id = l.tenant_id AND ${aliveClient("i")} AND (${clientScope}) AND (
         (l.pan IS NOT NULL AND upper(l.pan) = i.pan)
      OR (NULLIF(trim(l.email), '') IS NOT NULL AND lower(trim(l.email)) = lower(trim(i.email)))
      OR (length(regexp_replace(COALESCE(l.phone, ''), '[^0-9]', '', 'g')) >= 10 AND (
            right(regexp_replace(COALESCE(i.phone, ''), '[^0-9]', '', 'g'), 10) = right(regexp_replace(l.phone, '[^0-9]', '', 'g'), 10)
         OR right(regexp_replace(COALESCE(i.whatsapp_phone, ''), '[^0-9]', '', 'g'), 10) = right(regexp_replace(l.phone, '[^0-9]', '', 'g'), 10))))
    WHERE l.tenant_id = ${tenantId} AND l.lost_reason IS DISTINCT FROM '__deleted__'
      AND l.converted_investor_id IS NULL AND l.lost_at IS NULL
      AND l.stage NOT IN ('converted', 'won_lead', 'not_qualified')
      AND (${leadScope})
    ORDER BY l.id, i.created_at
    LIMIT 500
  `);
  return (r.rows as Array<{ lead_id: string; lead_name: string; stage: string; client_id: string; client_name: string; match: string }>).map((x) => ({
    leadId: x.lead_id,
    leadName: x.lead_name,
    stage: x.stage,
    clientId: x.client_id,
    clientName: x.client_name,
    match: x.match,
  }));
}

// ─────────────────────────── merge ───────────────────────────

/** Tables whose lead link must NOT move: a journey belongs to its own lead. */
const KEEP_TABLE = /^(audit_log|data_fixes|ignored_duplicates|blueprint|zoho_)/;

/** Blank on the kept lead → taken from a merged one. */
const FILL_COLUMNS = ["email", "phone", "pan", "city", "pincode", "alt_phone", "alt_email", "referred_by_name", "notes", "follow_up_notes"] as const;

export type LeadMergeResult = { keptId: string; merged: string[]; moved: number; filled: string[] };

export async function mergeLeads(
  tx: Tx,
  opts: { tenantId: string; userId: string; keepId: string; mergeIds: string[]; scope: SQL }
): Promise<LeadMergeResult> {
  const ids = [...new Set(opts.mergeIds.filter((x) => x !== opts.keepId))];
  if (!ids.length) throw Object.assign(new Error("Choose at least one lead to merge"), { status: 400 });
  const all = [opts.keepId, ...ids];
  const r = await tx.execute(sql`
    SELECT l.* FROM leads l
    WHERE l.tenant_id = ${opts.tenantId} AND l.id IN (${sql.join(all.map((x) => sql`${x}::uuid`), sql`, `)})
      AND l.lost_reason IS DISTINCT FROM '__deleted__' AND (${opts.scope})
    FOR UPDATE OF l`);
  const rows = new Map((r.rows as Array<Record<string, string | null> & { id: string; name: string; stage: string }>).map((x) => [x.id, x]));
  if (rows.size !== all.length) throw Object.assign(new Error("A lead was not found, was deleted, or is not yours to change"), { status: 404 });
  const keep = rows.get(opts.keepId)!;
  for (const id of ids) {
    if (rows.get(id)!.converted_investor_id) {
      throw Object.assign(new Error(`"${rows.get(id)!.name}" is already a client — keep that lead and merge the others into it`), { status: 409 });
    }
  }

  // 1. Fill the kept lead's blanks; keep a second number / email in its "other" slot.
  const set: Record<string, string> = {};
  for (const id of ids) {
    const m = rows.get(id)!;
    for (const c of FILL_COLUMNS) {
      const v = m[c];
      if ((keep[c] == null || keep[c] === "") && set[c] == null && v != null && v !== "") set[c] = v;
    }
    const mPhone = phoneKey(m.phone);
    if (mPhone && phoneKey(keep.phone) && mPhone !== phoneKey(keep.phone) && !keep.alt_phone && !set.alt_phone) set.alt_phone = m.phone!;
    const mEmail = lower(m.email);
    if (mEmail && lower(keep.email) && mEmail !== lower(keep.email) && !keep.alt_email && !set.alt_email) set.alt_email = m.email!;
  }
  if (Object.keys(set).length) {
    const parts = Object.entries(set).map(([c, v]) => sql`${sql.raw(c)} = ${v}`);
    if (set.phone) parts.push(sql`phone_normalized = ${phoneKey(set.phone)}`);
    if (set.email) parts.push(sql`email_normalized = ${lower(set.email)}`);
    await tx.execute(sql`UPDATE leads SET ${sql.join(parts, sql`, `)}, updated_at = now() WHERE id = ${opts.keepId}::uuid AND tenant_id = ${opts.tenantId}`);
  }

  // 2. Move everything that points at a merged lead.
  const idArr = `{${ids.join(",")}}`;
  let moved = 0;
  const cols = (await tx.execute(sql`
    SELECT c.table_name, c.column_name
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'public' AND c.data_type = 'uuid' AND c.column_name LIKE '%lead_id'
      AND c.table_name <> 'leads'
      AND EXISTS (SELECT 1 FROM information_schema.columns x WHERE x.table_schema = 'public' AND x.table_name = c.table_name AND x.column_name = 'tenant_id')
  `)).rows as Array<{ table_name: string; column_name: string }>;
  const targets: Array<{ table: string; set: SQL; where: SQL }> = [];
  for (const c of cols) {
    if (KEEP_TABLE.test(c.table_name)) continue;
    const col = sql.raw(`"${c.column_name}"`);
    targets.push({ table: c.table_name, set: sql`${col} = ${opts.keepId}::uuid`, where: sql`${col} = ANY(${idArr}::uuid[])` });
  }
  for (const table of ["tasks", "activities", "financial_discovery"]) {
    targets.push({ table, set: sql`subject_id = ${opts.keepId}::uuid`, where: sql`subject_type = 'lead' AND subject_id = ANY(${idArr}::uuid[])` });
  }
  for (const t of targets) {
    await tx.execute(sql`SAVEPOINT lead_merge_move`);
    try {
      const res = await tx.execute(sql`UPDATE ${sql.raw(`"${t.table}"`)} SET ${t.set} WHERE tenant_id = ${opts.tenantId} AND ${t.where}`);
      moved += Number((res as { rowCount?: number | null }).rowCount ?? 0);
      await tx.execute(sql`RELEASE SAVEPOINT lead_merge_move`);
    } catch {
      // A one-per-lead row the kept lead already has (a unique index): leave it with the merged lead.
      await tx.execute(sql`ROLLBACK TO SAVEPOINT lead_merge_move`);
    }
  }

  // 3. Delete the merged leads the way the Leads page does.
  await tx.execute(sql`
    UPDATE leads SET stage = 'not_qualified', stage_changed_at = now(), lost_reason = '__deleted__', lost_at = now(), updated_at = now()
    WHERE tenant_id = ${opts.tenantId} AND id = ANY(${idArr}::uuid[])`);
  for (const id of ids) {
    await recordAudit(tx, {
      tenantId: opts.tenantId,
      actorUserId: opts.userId,
      action: "lead.merge",
      entityType: "lead",
      entityId: id,
      before: { name: rows.get(id)!.name, stage: rows.get(id)!.stage },
      after: { mergedInto: opts.keepId },
    });
  }
  await recordAudit(tx, {
    tenantId: opts.tenantId,
    actorUserId: opts.userId,
    action: "lead.merge_survivor",
    entityType: "lead",
    entityId: opts.keepId,
    after: { merged: ids, filled: Object.keys(set), moved },
  });
  return { keptId: opts.keepId, merged: ids, moved, filled: Object.keys(set) };
}

/** "Not duplicates" — every pair in the group is kept apart from now on. */
export async function ignoreLeadGroup(tx: Tx, tenantId: string, ids: string[]): Promise<number> {
  const uniq = [...new Set(ids)].sort();
  let n = 0;
  for (let i = 0; i < uniq.length; i++) {
    for (let j = i + 1; j < uniq.length; j++) {
      await tx.execute(sql`
        INSERT INTO ignored_duplicates (tenant_id, entity_type, key1_id, key2_id)
        VALUES (${tenantId}::uuid, 'lead', ${uniq[i]}::uuid, ${uniq[j]}::uuid)
        ON CONFLICT DO NOTHING`);
      n++;
    }
  }
  return n;
}
