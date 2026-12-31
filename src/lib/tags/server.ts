/**
 * Tags — reading the firm's list and changing one record or many. SERVER-ONLY.
 *
 * Only the records the person may edit are touched: the same row rules as the
 * lead and client PATCH routes, written into the UPDATE itself so a list of ids
 * from the browser can never reach further.
 */
import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { investorScopeSql } from "@/lib/investors/access";
import { canEditAllLeads, isBranchScoped } from "@/lib/leads/access";
import { cleanTag, knownSpelling, TAGS_PER_RECORD } from "./core";

export type TagSubject = "lead" | "investor";

/** The firm's tags, most used first. One list for leads and clients, so both use the same words. */
export async function loadFirmTags(tx: Tx, tenantId: string): Promise<string[]> {
  return (await loadTagUse(tx, tenantId)).map((x) => x.tag);
}

/** The same list with how many leads and clients carry each. */
export async function loadTagUse(tx: Tx, tenantId: string): Promise<{ tag: string; n: number }[]> {
  const r = await tx.execute(sql`
    SELECT btrim(t) AS tag, count(*) AS n FROM (
      SELECT jsonb_array_elements_text(tags) AS t FROM investors
       WHERE tenant_id = ${tenantId}::uuid AND deleted_at IS NULL AND jsonb_typeof(tags) = 'array' AND tags <> '[]'::jsonb
      UNION ALL
      SELECT jsonb_array_elements_text(tags) FROM leads
       WHERE tenant_id = ${tenantId}::uuid AND jsonb_typeof(tags) = 'array' AND tags <> '[]'::jsonb
    ) x WHERE btrim(t) <> '' GROUP BY 1 ORDER BY n DESC, 1 LIMIT 300`);
  return (r.rows as { tag: string; n: string | number }[]).map((x) => ({ tag: x.tag, n: Number(x.n) }));
}

/**
 * Delete a tag from the firm: take it off every lead and client, trashed ones
 * included so restoring one does not bring the tag back. Any capitals match.
 * The caller checks mayDeleteTags. Returns what each changed record had.
 */
export async function deleteTag(
  tx: Tx,
  tenantId: string,
  tag: string,
): Promise<Record<TagSubject, { id: string; before: string[] }[]>> {
  const from = async (name: "leads" | "investors") => {
    const table = sql.raw(name);
    const r = await tx.execute(sql`
      WITH cur AS (
        SELECT id, tags AS was FROM ${table}
         WHERE tenant_id = ${tenantId}::uuid
           AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(tags) = 'array' THEN tags ELSE '[]'::jsonb END) e
                        WHERE lower(btrim(e)) = lower(btrim(${tag}::text)))
         FOR UPDATE
      )
      UPDATE ${table} t SET tags = COALESCE((
               SELECT jsonb_agg(e ORDER BY o) FROM jsonb_array_elements_text(cur.was) WITH ORDINALITY x(e, o)
                WHERE lower(btrim(e)) <> lower(btrim(${tag}::text))), '[]'::jsonb),
             updated_at = now()
        FROM cur WHERE t.id = cur.id
      RETURNING t.id, cur.was AS before`);
    return r.rows as { id: string; before: string[] }[];
  };
  return { lead: await from("leads"), investor: await from("investors") };
}

export function mayEditTags(session: SessionUser, subject: TagSubject): boolean {
  const all = subject === "lead" ? "lead.edit.all" : "investor.edit.all";
  const own = subject === "lead" ? "lead.edit.assigned" : "investor.edit.assigned";
  return can(session.roles, all, session.permissions) || can(session.roles, own, session.permissions);
}

/** The same rule for one record already loaded within the viewer's scope. */
export function mayTagRecord(session: SessionUser, subject: TagSubject, row: { personId: string | null; branchId: string | null }): boolean {
  if (!mayEditTags(session, subject)) return false;
  const all = subject === "lead" ? canEditAllLeads(session) : can(session.roles, "investor.edit.all", session.permissions);
  // A branch head's leads are always the branch's; a client only when they may not edit the whole book.
  if (isBranchScoped(session) && (subject === "lead" || !all)) return row.branchId === session.branchId;
  return all || row.personId === session.userId;
}

/** Two tag lists as one, first spelling kept: `keep` and `more` are jsonb column references. */
export function tagUnionSql(keep: SQL, more: SQL): SQL {
  const list = (c: SQL) => sql`jsonb_array_elements_text(CASE WHEN jsonb_typeof(${c}) = 'array' THEN ${c} ELSE '[]'::jsonb END) WITH ORDINALITY`;
  return sql`(SELECT COALESCE(jsonb_agg(u.t ORDER BY u.o), '[]'::jsonb) FROM (
    SELECT DISTINCT ON (lower(btrim(x.t))) x.t, x.o FROM (
      SELECT a.t, a.o FROM ${list(keep)} a(t, o) UNION ALL SELECT b.t, b.o + 1000 FROM ${list(more)} b(t, o)
    ) x WHERE btrim(x.t) <> '' ORDER BY lower(btrim(x.t)), x.o) u)`;
}

/** Rows this person may edit — the row rule of PATCH /api/leads/[id] and /api/investors/[id]. */
export async function editableRowsSql(tx: Tx, session: SessionUser, subject: TagSubject): Promise<SQL> {
  if (!mayEditTags(session, subject)) return sql`FALSE`;
  if (subject === "lead") {
    if (isBranchScoped(session)) return sql`leads.branch_id = ${session.branchId}::uuid`;
    if (canEditAllLeads(session)) return sql`TRUE`;
    return sql`leads.owner_id = ${session.userId}::uuid`;
  }
  const scope = await investorScopeSql(tx, session, "investors");
  if (can(session.roles, "investor.edit.all", session.permissions)) return scope;
  return isBranchScoped(session)
    ? sql`${scope} AND investors.branch_id = ${session.branchId}::uuid`
    : sql`${scope} AND investors.rm_id = ${session.userId}::uuid`;
}

/** Add one tag to, and / or take one off, many records. Returns the ids that changed. */
export async function changeTags(
  tx: Tx,
  session: SessionUser,
  a: { subject: TagSubject; ids: string[]; add?: string; remove?: string },
): Promise<{ changed: { id: string; before: string[]; tags: string[] }[]; tag: string | null }> {
  const table = sql.raw(a.subject === "lead" ? "leads" : "investors");
  const live = a.subject === "lead" ? sql`TRUE` : sql`investors.deleted_at IS NULL`;
  const add = a.add ? knownSpelling(a.add, await loadFirmTags(tx, session.tenantId)) : "";
  const remove = a.remove ? cleanTag(a.remove) : "";
  const kept = sql`COALESCE((SELECT jsonb_agg(e ORDER BY o) FROM jsonb_array_elements_text(cur.was) WITH ORDINALITY x(e, o)
                    WHERE ${remove ? sql`lower(btrim(e)) <> lower(${remove}::text)` : sql`TRUE`}), '[]'::jsonb)`;
  const next = add
    ? sql`CASE WHEN jsonb_array_length(cur.was) >= ${TAGS_PER_RECORD}::int
                 OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(cur.was) e WHERE lower(btrim(e)) = lower(${add}::text))
               THEN ${kept} ELSE ${kept} || jsonb_build_array(${add}::text) END`
    : kept;
  const r = await tx.execute(sql`
    WITH cur AS (
      SELECT id, CASE WHEN jsonb_typeof(tags) = 'array' THEN tags ELSE '[]'::jsonb END AS was
        FROM ${table}
       WHERE tenant_id = ${session.tenantId}::uuid AND ${live}
         AND id IN (${sql.join(a.ids.map((id) => sql`${id}::uuid`), sql`, `)})
         AND ${await editableRowsSql(tx, session, a.subject)}
       FOR UPDATE
    ), nxt AS (SELECT cur.id, cur.was, ${next} AS tags FROM cur)
    UPDATE ${table} t SET tags = nxt.tags, updated_at = now()
      FROM nxt WHERE t.id = nxt.id AND nxt.tags <> nxt.was
    RETURNING t.id, nxt.was AS before, t.tags`);
  return { changed: r.rows as { id: string; before: string[]; tags: string[] }[], tag: add || null };
}
