/**
 * The inbox grouped by India day: Today · Yesterday · "28 Nov" · "28 Nov 2025".
 * India has no daylight saving, so +5:30 is exact for every date; the phone's
 * own zone never moves a notification to another day.
 */

import { parseDate } from "../../lib/format";

const IST_MS = 5.5 * 3600 * 1000;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "YYYY-MM-DD" of the India day a moment falls on, or "" for no / bad input. */
export function istDayKey(input?: string | number | Date | null): string {
  const d = parseDate(input ?? null);
  return d ? new Date(d.getTime() + IST_MS).toISOString().slice(0, 10) : "";
}

/** The header for one India day, seen from `now`. */
export function dayLabel(key: string, now: Date = new Date()): string {
  if (!key) return "Earlier";
  const today = istDayKey(now);
  if (key === today) return "Today";
  if (key === istDayKey(now.getTime() - 24 * 3600 * 1000)) return "Yesterday";
  const [y, m, d] = key.split("-").map(Number);
  const label = `${d} ${MON[m - 1] ?? ""}`;
  return y === Number(today.slice(0, 4)) ? label : `${label} ${y}`;
}

export interface DayGroup<T> {
  key: string;
  label: string;
  items: T[];
}

/** Rows bucketed by India day, newest day first; rows keep their order inside a day. Undated rows go last. */
export function groupByDay<T extends { createdAt?: string | null }>(rows: T[], now: Date = new Date()): DayGroup<T>[] {
  const byKey = new Map<string, T[]>();
  for (const r of rows) {
    const k = istDayKey(r.createdAt ?? null);
    const list = byKey.get(k);
    if (list) list.push(r);
    else byKey.set(k, [r]);
  }
  return [...byKey.entries()]
    .sort(([a], [b]) => (a === b ? 0 : !a ? 1 : !b ? -1 : a < b ? 1 : -1))
    .map(([key, items]) => ({ key, label: dayLabel(key, now), items }));
}
