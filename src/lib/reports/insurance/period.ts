/**
 * The Period of an insurance report. Renewals, meetings and tasks have dates
 * ahead of today, and the shared report periods all stop at today, so whole
 * weeks, months and the days ahead are added here. India time. Pure.
 */

import { ALL_TIME_FROM, formatRange, indiaToday } from "@/lib/dashboards/system/period";
import { isReportPeriodKey, REPORT_PERIOD_NAMES, resolveReportPeriod, type ReportPeriodKey } from "@/lib/reports/period";

const AHEAD = { whole_month: "This month", next_month: "Next month", next_30: "Next 30 days", next_90: "Next 90 days", whole_fy: "This FY" } as const;
export type InsPeriodKey = ReportPeriodKey | keyof typeof AHEAD;

/** What each kind of report offers, in the order the list shows them. */
export const PAST_PERIODS: InsPeriodKey[] = ["today", "week", "month", "last_month", "quarter", "last_90", "last_12m", "fy", "last_fy", "all", "custom"];
export const AHEAD_PERIODS: InsPeriodKey[] = ["today", "whole_month", "next_month", "next_30", "next_90", "last_month", "last_90", "whole_fy", "last_fy", "all", "custom"];
export const looksAhead = (fallback: InsPeriodKey) => fallback in AHEAD;
export const periodName = (k: InsPeriodKey) => (k in AHEAD ? AHEAD[k as keyof typeof AHEAD] : REPORT_PERIOD_NAMES[k as ReportPeriodKey]);

export type InsPeriod = { key: InsPeriodKey; from: string; to: string; label: string; unbounded: boolean };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

export function resolveInsPeriod(key: string | null, range: { from: string | null; to: string | null }, fallback: InsPeriodKey, today = indiaToday()): InsPeriod {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)) - 1, d = Number(today.slice(8, 10));
  const ahead = looksAhead(fallback);
  const known = key !== null && (key in AHEAD || isReportPeriodKey(key));
  const k = (known ? key : fallback) as InsPeriodKey;
  const done = (from: string, to: string): InsPeriod => ({ key: k, from, to, label: `${periodName(k)} (${formatRange(from, to)})`, unbounded: false });
  switch (k) {
    case "whole_month": return done(iso(y, m, 1), iso(y, m + 1, 0));
    case "next_month": return done(iso(y, m + 1, 1), iso(y, m + 2, 0));
    case "next_30": return done(today, iso(y, m, d + 30));
    case "next_90": return done(today, iso(y, m, d + 90));
    case "whole_fy": { const start = m >= 3 ? y : y - 1; return done(iso(start, 3, 1), iso(start + 1, 2, 31)); }
    case "all": return { key: k, from: ALL_TIME_FROM, to: today, label: periodName(k), unbounded: true };
    case "custom": {
      const { from, to } = range;
      const ok = (v: string | null): v is string => !!v && DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
      if (!ok(from) || !ok(to)) return resolveInsPeriod(null, range, fallback, today);
      return from <= to ? done(from, to) : done(to, from);
    }
    default: {
      const p = resolveReportPeriod(k, { today, fallback: ahead ? "month" : (fallback as ReportPeriodKey) });
      return { key: k, from: p.from, to: p.to, label: p.label, unbounded: p.unbounded };
    }
  }
}

/* ───────────── an earlier period to compare with ───────────── */

export const COMPARE = { before: "Period before", year: "Same period last year" } as const;
export type CompareKey = keyof typeof COMPARE;

const lastOf = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
/** The same day some months earlier; a month's last day stays a last day. */
function monthsBack(d: string, by: number): string {
  const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)) - 1, day = Number(d.slice(8, 10));
  const end = lastOf(y, m - by);
  return iso(y, m - by, day === lastOf(y, m) ? end : Math.min(day, end));
}
/** Whole months step back by months (1–31 Dec → 1–30 Nov); any other range by its own number of days. */
export function earlierPeriod(p: Pick<InsPeriod, "from" | "to" | "unbounded">, how: CompareKey): { from: string; to: string; label: string } | null {
  if (p.unbounded) return null;
  const done = (from: string, to: string) => ({ from, to, label: formatRange(from, to) });
  if (how === "year") return done(monthsBack(p.from, 12), monthsBack(p.to, 12));
  if (p.from.endsWith("-01")) {
    const months = (Number(p.to.slice(0, 4)) - Number(p.from.slice(0, 4))) * 12 + Number(p.to.slice(5, 7)) - Number(p.from.slice(5, 7)) + 1;
    return done(monthsBack(p.from, months), monthsBack(p.to, months));
  }
  const DAY = 86_400_000, from = Date.parse(p.from), days = Math.round((Date.parse(p.to) - from) / DAY) + 1;
  const back = (n: number) => new Date(from - n * DAY).toISOString().slice(0, 10);
  return done(back(days), back(1));
}

/* ───────────── months ───────────── */

/** "2026-12" from the address, else this month. */
export function monthOf(v: string | string[] | undefined, today: string): string {
  const m = typeof v === "string" ? /^(20\d{2})-(0[1-9]|1[0-2])$/.exec(v) : null;
  return m ? m[0] : today.slice(0, 7);
}
export const shiftMonth = (month: string, by: number) => iso(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1).slice(0, 7);

/** The whole Monday-to-Sunday weeks a month touches. */
export function calendarWeeks(month: string): string[][] {
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5)) - 1;
  const lead = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Array.from({ length: Math.ceil((lead + days) / 7) }, (_, w) => Array.from({ length: 7 }, (_, d) => iso(y, m, 1 - lead + w * 7 + d)));
}
