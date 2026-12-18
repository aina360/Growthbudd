/**
 * Date-range filter resolver — turns the FilterBar `date_range` params
 * (`<key>_from` / `<key>_to`, yyyy-mm-dd) into a parameterised SQL condition
 * for any list query. The `to` bound is inclusive of the whole day.
 *
 * `column` is a trusted column expression supplied by the call site (never
 * user input), so sql.raw is safe. Returns null when no range is set.
 *
 *   const conds = [];
 *   const d = dateRangeCond(sp, "created", "a.occurred_at");
 *   if (d) conds.push(d);
 */

import { sql, type SQL } from "drizzle-orm";

type SP = Record<string, string | undefined>;

export function dateRangeCond(sp: SP, key: string, column: string): SQL | null {
  const from = (sp[`${key}_from`] ?? "").trim();
  const to = (sp[`${key}_to`] ?? "").trim();
  const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
  const col = sql.raw(column);
  const f = isDate(from) ? from : "";
  const t = isDate(to) ? to : "";
  if (f && t) return sql`${col} >= ${f}::date AND ${col} < (${t}::date + 1)`;
  if (f) return sql`${col} >= ${f}::date`;
  if (t) return sql`${col} < (${t}::date + 1)`;
  return null;
}

/**
 * The same `<key>_from` / `<key>_to` params for a DATE-TIME column — a due date, an SLA, a received
 * moment. Each end is `yyyy-mm-dd` (the whole India day) or `yyyy-mm-ddTHH:mm` (that India minute;
 * the `to` minute is included). India time throughout, so "Due 18 Dec" means the India day: a due
 * date stored with no time (midnight UTC, 5:30 am India) is still inside it. `column` is trusted.
 */
export function timeRangeCond(sp: SP, key: string, column: string): SQL | null {
  const part = (v: string | undefined) => /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?$/.exec((v ?? "").trim());
  const f = part(sp[`${key}_from`]);
  const t = part(sp[`${key}_to`]);
  const col = sql.raw(column);
  const lower = f ? sql`${col} >= (${`${f[1]} ${f[2] ?? "00:00"}`}::timestamp AT TIME ZONE 'Asia/Kolkata')` : null;
  const upper = t
    ? t[2]
      ? sql`${col} < ((${`${t[1]} ${t[2]}`}::timestamp + interval '1 minute') AT TIME ZONE 'Asia/Kolkata')`
      : sql`${col} < ((${t[1]}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`
    : null;
  if (lower && upper) return sql`${lower} AND ${upper}`;
  return lower ?? upper;
}

/** A ready-made FilterBar entry. */
export function dateRangeFilter(key = "created", label = "Date") {
  return { type: "date_range" as const, key, label };
}
