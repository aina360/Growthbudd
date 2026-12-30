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
/** The dropdowns are a convenience: past this the page opens without them. */
const MAX_MS = 4_000;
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
  created_by_id: { table: "users", label: "name" },
  reporting_manager_id: { table: "users", label: "name" },
  branch_id: { table: "branches", label: "name" },
  investor_id: { table: "investors", label: "name" },
};

/**
 * A name read through the row's own id — "(SELECT b.name FROM users u JOIN
 * branches b … WHERE u.id = tk.assignee_id)". Split so the names can be read
 * ONCE for the whole list (`WHERE u.id IN (the ids in the list)`) instead of
 * once per row: at 45,000 tasks the per-row form ran for minutes and took the
 * Tasks page down with it (We Care, 2026-12-11).
 */
export function lookupParts(fieldSql: string, alias: string): { name: string; from: string; key: string; host: string } | null {
  const m = /^\(SELECT (\w+\.\w+) FROM (.+?) WHERE (\w+\.id) = (.+)\)$/.exec(fieldSql);
  if (!m) return null;
  const [, name, from, key, host] = m;
  // The id must come from the list's row alone, and nothing else may.
  const refs = [...host.replace(/'[^']*'/g, "").matchAll(/\b(\w+)\.\w+/g)].map((x) => x[1]);
  if (!refs.length || refs.some((a) => a !== alias) || new RegExp(`\\b${alias}\\.`).test(`${name} ${from} ${key}`)) return null;
  return { name, from, key, host };
}

/**
 * Run one dropdown query under its own short time limit. Too slow, or failed:
 * null, and the page's transaction carries on as if it had never been asked.
 */
async function runCapped(tx: any, subject: string, query: SQL): Promise<{ f: string; v: string; l: string | null }[] | null> {
  const before = (await tx.execute(sql`SELECT current_setting('statement_timeout') AS v`)).rows[0]?.v ?? "30s";
  await tx.execute(sql`SAVEPOINT filter_options`);
  try {
    await tx.execute(sql`SELECT set_config('statement_timeout', ${String(MAX_MS)}, true)`);
    const res = await tx.execute(query);
    await tx.execute(sql`SELECT set_config('statement_timeout', ${before}, true)`);
    await tx.execute(sql`RELEASE SAVEPOINT filter_options`);
    return res.rows;
  } catch (err) {
    // Also puts the time limit back.
    await tx.execute(sql`ROLLBACK TO SAVEPOINT filter_options`);
    console.error(`[filter-options] ${subject}: dropdown values not loaded`, (err as Error)?.message);
    return null;
  }
}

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
  // The firm comes from the transaction, never from the scope: an owner's scope on
  // Clients named no firm, so two firms' owners asked the same words and one was
  // shown the other's RM names for five minutes (2026-12-26). No firm: not kept.
  const firm = (await tx.execute(sql`SELECT current_setting('app.tenant_id', true) AS v`)).rows[0]?.v as string | undefined;
  const cacheKey = JSON.stringify([firm, subject, hostAlias, exclude, q.sql, q.params]);
  const hit = firm ? cache.get(cacheKey) : undefined;
  if (hit && hit.at > Date.now() - CACHE_MS) return hit.value;

  // Text and enum values are read from the book in ONE pass (an enum's catalog
  // list can lag what the records hold); ids and looked-up names are read per
  // field, from the table that holds the name.
  const textFields: FieldDef[] = [];
  const parts: SQL[] = [];
  for (const f of cat.fields) {
    // A list the row holds (tags) has its own source; its joined text is no pick-list.
    if (!f.ops.includes("in") || f.listSql || exclude.includes(f.key)) continue;
    if (f.type === "uuid") {
      const ref = ID_LABELS[f.key];
      if (!ref) continue;
      parts.push(sql`(SELECT ${f.key}::text AS f, lbl_ref.id::text AS v, min(lbl_ref.${sql.raw(ref.label)}) AS l
        FROM ${from} JOIN ${sql.raw(ref.table)} lbl_ref ON lbl_ref.id = ${sql.raw(onHost(f))}
        WHERE ${where} GROUP BY lbl_ref.id ORDER BY 3 LIMIT ${MAX_OPTIONS + 1})`);
    } else if (f.type === "enum" || (f.type === "string" && !NOT_A_LIST.has(f.key))) {
      const look = lookupParts(f.sql, cat.alias);
      if (!look) {
        textFields.push(f);
        continue;
      }
      const host = sql.raw(look.host.replace(new RegExp(`\\b${cat.alias}\\.`, "g"), `${hostAlias}.`));
      parts.push(sql`(SELECT ${f.key}::text AS f, v, btrim(v) AS l FROM (
          SELECT DISTINCT (${sql.raw(look.name)})::text AS v FROM ${sql.raw(look.from)}
           WHERE ${sql.raw(look.key)} IN (SELECT ${host} FROM ${from} WHERE ${where})) d
        WHERE btrim(COALESCE(v, '')) <> '' ORDER BY 3 LIMIT ${MAX_OPTIONS + 1})`);
    }
  }
  const queries: SQL[] = parts.length ? [sql.join(parts, sql` UNION ALL `)] : [];
  // One GROUPING SETS pass per 30 fields (GROUPING() takes at most 31): each set groups one field,
  // and GROUPING()'s bitmask says which. A row per (field, value) through VALUES then DISTINCT made
  // 3.2 million rows at 400k transactions and took 2.3 s of the Transactions page; this is 0.6 s.
  for (let i = 0; i < textFields.length; i += 30) {
    const chunk = textFields.slice(i, i + 30);
    const n = chunk.length;
    const exprs = chunk.map((f) => sql.raw(`(${onHost(f)})::text`));
    const all = (1 << n) - 1;
    const masks = chunk.map((_, k) => all - (1 << (n - 1 - k)));
    const which = sql.join(chunk.map((f, k) => sql`WHEN ${masks[k]} THEN ${f.key}::text`), sql` `);
    // The value is picked by the same mask, never COALESCE'd: an expression that is constant for
    // the set (a CASE over nothing grouped) is not nulled in the other sets, and leaked into them.
    const value = sql.join(chunk.map((_, k) => sql`WHEN ${masks[k]} THEN ${exprs[k]}`), sql` `);
    queries.push(sql`(SELECT f, v, btrim(v) AS l FROM (
        SELECT g.f, g.v, row_number() OVER (PARTITION BY g.f ORDER BY btrim(g.v)) AS rn
          FROM (SELECT CASE GROUPING(${sql.join(exprs, sql`, `)}) ${which} END AS f,
                       CASE GROUPING(${sql.join(exprs, sql`, `)}) ${value} END AS v
                  FROM ${from} WHERE ${where}
                 GROUP BY GROUPING SETS (${sql.join(exprs.map((e) => sql`(${e})`), sql`, `)})) g
         WHERE btrim(COALESCE(g.v, '')) <> ''
      ) ranked WHERE rn <= ${MAX_OPTIONS + 1})`);
  }

  const found: Record<string, FilterOption[]> = {};
  for (const query of queries) {
    for (const r of (await runCapped(tx, subject, query)) ?? []) {
      const label = r.l ? optionLabel(r.l) : r.v;
      (found[r.f] ??= []).push({ value: r.v, label });
    }
  }

  const out: FilterFieldOptions = {};
  for (const f of cat.fields) {
    if (f.firmOnly && exclude.includes(f.key)) continue;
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
  if (firm) cache.set(cacheKey, { at: Date.now(), value: out });
  return out;
}
