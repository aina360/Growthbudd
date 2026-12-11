/**
 * Pick-lists for the Advanced filter popover, so a value is chosen from a
 * dropdown (multi-select) instead of typed wherever the set of values is known:
 *
 *  - enum fields: the catalog's values plus whatever the book actually holds
 *  - text fields: the distinct values in the viewer's book, when there are at
 *    most MAX_OPTIONS of them (a name or e-mail never becomes a pick-list)
 *  - person / branch / client id fields: the names of the ones referenced
 *
 * Values are the stored values, untouched, because the compiler compares
 * exactly (`IN (...)`). Read through the host page's own scope, so an RM's
 * dropdown lists only what their own book holds.
 */

import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { getCatalog, type FieldDef } from "./catalog";
import { optionLabel } from "./option-label";

export type FilterOption = { value: string; label: string };
export type FilterFieldOptions = Record<string, FilterOption[]>;

const MAX_OPTIONS = 200;
const CACHE_MS = 5 * 60_000;
const cache = new Map<string, { at: number; value: FilterFieldOptions }>();
const dialect = new PgDialect();

/** Free-text identifiers that are never a sensible pick-list. */
const NOT_A_LIST = new Set([
  "name", "pan", "email", "phone", "title", "subject", "ticket_no",
  "policy_number", "proposer_name", "client_name", "plan_name", "euin",
  "folio_number", "folio", "arn", "ucc", "fd_number", "key",
]);

/** Id fields shown by the name of what they point at. */
const ID_LABELS: Record<string, { table: string; label: string }> = {
  rm_id: { table: "users", label: "name" },
  owner_id: { table: "users", label: "name" },
  assignee_id: { table: "users", label: "name" },
  reporting_manager_id: { table: "users", label: "name" },
  branch_id: { table: "branches", label: "name" },
  investor_id: { table: "investors", label: "name" },
};

/**
 * @param hostAlias How the page's own query names the subject table (the
 *                  scope SQL refers to it), e.g. "investors", "leads", "sr".
 * @param scope     The page's access/book scope over that alias.
 */
export async function loadAdvancedFilterOptions(
  tx: any,
  subject: string,
  hostAlias: string,
  scope?: SQL,
  /** Fields to leave as typed values (e.g. a client the viewer may not see by name). */
  exclude: string[] = [],
): Promise<FilterFieldOptions> {
  const cat = getCatalog(subject);
  const onHost = (f: FieldDef) => f.sql.replace(new RegExp(`\\b${cat.alias}\\.`, "g"), `${hostAlias}.`);
  const from = sql.raw(`${cat.table} ${hostAlias === cat.table ? "" : hostAlias}`);
  const where = scope ? sql`(${scope})` : sql`TRUE`;

  // The same view asked again within a few minutes is served from memory —
  // these lists scan the whole book, and a list page is reloaded constantly.
  const q = dialect.sqlToQuery(sql`${where}`);
  const cacheKey = JSON.stringify([subject, hostAlias, exclude, q.sql, q.params]);
  const hit = cache.get(cacheKey);
  if (hit && hit.at > Date.now() - CACHE_MS) return hit.value;

  // Text and enum values are read from the book in ONE pass (an enum's catalog
  // list can lag what the records hold); ids are read per field, joined to the
  // name they point at.
  const textFields: FieldDef[] = [];
  const parts: SQL[] = [];
  for (const f of cat.fields) {
    if (!f.ops.includes("in") || exclude.includes(f.key)) continue;
    if (f.type === "uuid") {
      const ref = ID_LABELS[f.key];
      if (!ref) continue;
      parts.push(sql`(SELECT ${f.key}::text AS f, lbl_ref.id::text AS v, min(lbl_ref.${sql.raw(ref.label)}) AS l
        FROM ${from} JOIN ${sql.raw(ref.table)} lbl_ref ON lbl_ref.id = ${sql.raw(onHost(f))}
        WHERE ${where} GROUP BY lbl_ref.id ORDER BY 3 LIMIT ${MAX_OPTIONS + 1})`);
    } else if (f.type === "enum" || (f.type === "string" && !NOT_A_LIST.has(f.key))) {
      textFields.push(f);
    }
  }
  if (textFields.length) {
    const values = sql.join(textFields.map((f) => sql`(${f.key}::text, (${sql.raw(onHost(f))})::text)`), sql`, `);
    parts.push(sql`(SELECT f, v, btrim(v) AS l FROM (
        SELECT d.f, d.v, row_number() OVER (PARTITION BY d.f ORDER BY btrim(d.v)) AS rn
          FROM (SELECT DISTINCT x.f, x.v
                  FROM ${from} CROSS JOIN LATERAL (VALUES ${values}) AS x(f, v)
                 WHERE ${where} AND btrim(COALESCE(x.v, '')) <> '') d
      ) ranked WHERE rn <= ${MAX_OPTIONS + 1})`);
  }

  const found: Record<string, FilterOption[]> = {};
  if (parts.length) {
    const res = await tx.execute(sql.join(parts, sql` UNION ALL `));
    for (const r of res.rows as { f: string; v: string; l: string | null }[]) {
      const label = r.l ? optionLabel(r.l) : r.v;
      (found[r.f] ??= []).push({ value: r.v, label });
    }
  }

  const out: FilterFieldOptions = {};
  for (const f of cat.fields) {
    if (f.type === "enum") {
      // The catalog's list first, then any other value the book holds.
      const list: FilterOption[] = (f.enumValues ?? []).map((v) => ({ value: v, label: optionLabel(v) }));
      for (const o of found[f.key] ?? []) if (!list.some((x) => x.value === o.value)) list.push(o);
      if (list.length) out[f.key] = list;
    } else if (found[f.key] && found[f.key].length <= MAX_OPTIONS) {
      out[f.key] = found[f.key];
    }
  }

  if (cache.size > 500) cache.clear();
  cache.set(cacheKey, { at: Date.now(), value: out });
  return out;
}
