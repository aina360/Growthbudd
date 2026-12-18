/**
 * Report periods on the dedicated report pages (Zoho-style, 2026-11-19) —
 * pure and client-safe (no DB, no "use client").
 *
 * The dedicated pages (lead funnel, proposal conversion, impact attribution,
 * bottlenecks) used to keep their own rolling window in the URL (`?w=90`,
 * `?period=365`). They now take the report periods of lib/reports/period.ts;
 * an old link still opens the window it named.
 */

import { isReportPeriodKey, type ReportPeriod, type ReportPeriodKey } from "@/lib/reports/period";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? undefined;

/** The old day-count windows → the report period that matches them. */
export const LEGACY_DAY_WINDOWS: Record<string, ReportPeriodKey> = {
  "30": "last_30",
  "90": "last_90",
  "180": "last_6m",
  "365": "last_12m",
  all: "all",
};

/**
 * Where an old-style link should go instead: the same page with the old
 * window param replaced by `period` (dropped when it names the default), or
 * null when the URL has no old param. A redirect, not a translation in place,
 * so the filter bar never sees a stale `?w=` that would come back the moment
 * someone picks the default period.
 *
 * `param` may be "period" itself (impact attribution's old `?period=365`).
 */
export function legacyPeriodRedirect(
  basePath: string,
  sp: SP,
  param: string,
  defaultKey: ReportPeriodKey,
  map: Record<string, ReportPeriodKey> = LEGACY_DAY_WINDOWS,
): string | null {
  const raw = one(sp[param]);
  if (raw === undefined) return null;
  if (param === "period" && isReportPeriodKey(raw)) return null;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const val = one(v);
    if (k !== param && val !== undefined) q.set(k, val);
  }
  const key = map[raw];
  if (key && !isReportPeriodKey(one(sp.period))) {
    if (key === defaultKey) q.delete("period");
    else q.set("period", key);
  }
  const qs = q.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

/** India midnight at the start of a yyyy-mm-dd day, as an instant. */
export function indiaMidnight(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00+05:30`);
}

/**
 * A report period as instants: from India midnight of its first day to India
 * midnight after its last (exclusive). "All time" has no end — `to` is null.
 */
export function periodInstants(p: Pick<ReportPeriod, "from" | "to" | "unbounded">): { from: Date; to: Date | null } {
  const from = indiaMidnight(p.from);
  if (p.unbounded) return { from, to: null };
  const end = indiaMidnight(p.to);
  return { from, to: new Date(end.getTime() + 86_400_000) };
}

/** The StandardReportFilterBar `period` prop. */
export function filterBarPeriod(p: ReportPeriod, defaultKey: ReportPeriodKey) {
  return { key: p.key, from: p.from, to: p.to, label: p.label, defaultKey };
}

/**
 * Query params that carry the report's filters onto another link (a KPI
 * drill-down, a stage pick), so following it keeps the chosen window.
 */
export function filterParams(sp: SP): URLSearchParams {
  const q = new URLSearchParams();
  for (const k of ["period", "from", "to", "rm", "branch"]) {
    const v = one(sp[k]);
    if (v) q.set(k, v);
  }
  return q;
}
