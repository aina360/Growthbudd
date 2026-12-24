/**
 * The chart view of the Leads and Clients lists: the rows the filters leave,
 * grouped by one field, as horizontal bars. Each bar opens the same list
 * narrowed to that group, so its number is that list's row count. Pure — the
 * SQL is in server.ts.
 */
import { formatCount, formatMoney } from "@/lib/format";

export type ChartMeasure = "count" | "amount" | "aum" | "sip";
export type ChartParams = Record<string, string | undefined>;

/** `size`: biggest first, long tail folded into Other. `given`: the field's own order (steps, bands, months). */
export type ChartOrder = "size" | "given";
export type ChartField = { key: string; label: string; order: ChartOrder };

/** One group as the database counted it. `set` = the filters that open it; null = the list cannot be narrowed to it. */
export type ChartGroup = { label: string; count: number; value: number; set: ChartParams | null; blank?: boolean };
export type ChartBar = { label: string; count: number; value: number; text: string; share: number; width: number; href: string | null };

export const CHART_BARS = 20;
export const CHART_MONTHS = 24;
const OWN_PARAMS = ["view", "page", "by", "measure"];

export function pickField<T extends { key: string }>(fields: readonly T[], key: string | undefined): T {
  return fields.find((f) => f.key === key) ?? fields[0];
}

/** The list behind a bar: every filter already on, plus the bar's own. */
export function drillHref(path: string, sp: ChartParams, set: ChartParams): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...sp, ...set })) if (v && !OWN_PARAMS.includes(k)) q.set(k, v);
  q.set("view", "table");
  return `${path}?${q.toString()}`;
}

/** A bar's range inside a range already filtered on: the narrower end of each wins. */
export function narrowRange(have: { min?: string; max?: string }, bar: { min?: string; max?: string }, compare: (a: string, b: string) => number) {
  const pick = (a: string | undefined, b: string | undefined, sign: 1 | -1) => (!a ? b : !b ? a : compare(a, b) * sign > 0 ? a : b);
  return { min: pick(have.min || undefined, bar.min, 1), max: pick(have.max || undefined, bar.max, -1) };
}

export const measureText = (m: ChartMeasure, v: number) => (m === "count" ? formatCount(v) : formatMoney(v));

export function toBars(groups: ChartGroup[], o: { order: ChartOrder; measure: ChartMeasure; path: string; sp: ChartParams; cap?: number }): ChartBar[] {
  const cap = o.cap ?? CHART_BARS;
  let list = [...groups];
  if (o.order === "size") {
    // "Not set" last, whatever its size: it is a gap in the records, not a group.
    list.sort((a, b) => Number(!!a.blank) - Number(!!b.blank) || b.value - a.value || b.count - a.count || a.label.localeCompare(b.label));
    const named = list.filter((g) => !g.blank), blank = list.filter((g) => g.blank);
    if (named.length > cap) {
      const rest = named.slice(cap - 1);
      list = [
        ...named.slice(0, cap - 1),
        { label: `Other (${rest.length})`, set: null, count: rest.reduce((s, g) => s + g.count, 0), value: rest.reduce((s, g) => s + g.value, 0) },
        ...blank,
      ];
    }
  }
  const total = list.reduce((s, g) => s + g.value, 0);
  const max = Math.max(0, ...list.map((g) => g.value));
  return list.map((g) => ({
    label: g.label,
    count: g.count,
    value: g.value,
    text: measureText(o.measure, g.value),
    share: total > 0 ? g.value / total : 0,
    width: max > 0 ? g.value / max : 0,
    href: g.set && g.count > 0 ? drillHref(o.path, o.sp, g.set) : null,
  }));
}

const nextMonth = (ym: string, by = 1) => {
  const [y, m] = ym.split("-").map(Number);
  const n = y * 12 + (m - 1) + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
};
const lastDay = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};
// Spelled out as lib/format does: the locale's "Sept" is the one four-letter month.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthName = (ym: string) => `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;

/** Month by month up to the latest, empty months included; anything older than the window is one "Before …" bar. */
export function monthGroups(rows: { ym: string; count: number; value: number }[], sp: ChartParams, months = CHART_MONTHS): ChartGroup[] {
  if (!rows.length) return [];
  const by = new Map(rows.map((r) => [r.ym, r]));
  const sorted = [...by.keys()].sort();
  const last = sorted[sorted.length - 1];
  const windowStart = nextMonth(last, -(months - 1));
  const first = sorted[0] > windowStart ? sorted[0] : windowStart;
  const range = (min: string | undefined, max: string) => {
    const r = narrowRange({ min: sp.created_from, max: sp.created_to }, { min, max }, (a, b) => a.localeCompare(b));
    return { created_from: r.min, created_to: r.max };
  };
  const out: ChartGroup[] = [];
  const older = rows.filter((r) => r.ym < first);
  if (older.length) {
    out.push({
      label: `Before ${monthName(first)}`,
      count: older.reduce((s, r) => s + r.count, 0),
      value: older.reduce((s, r) => s + r.value, 0),
      set: range(undefined, lastDay(nextMonth(first, -1))),
    });
  }
  for (let ym = first; ym <= last; ym = nextMonth(ym)) {
    const r = by.get(ym);
    out.push({ label: monthName(ym), count: r?.count ?? 0, value: r?.value ?? 0, set: range(`${ym}-01`, lastDay(ym)) });
  }
  return out;
}

/** Bands of a rupee amount, in band order. `min` inclusive, `max` exclusive, as the lists' own amount filter reads them. */
export function bandGroups(
  bands: { label: string; min?: number; max?: number }[],
  rows: { band: number; count: number; value: number }[],
  sp: ChartParams,
  param: string,
): ChartGroup[] {
  return bands.map((b, i) => {
    const r = rows.find((x) => x.band === i);
    const range = narrowRange(
      { min: sp[`${param}_min`], max: sp[`${param}_max`] },
      { min: b.min == null ? undefined : String(b.min), max: b.max == null ? undefined : String(b.max) },
      (x, y) => Number(x) - Number(y),
    );
    return { label: b.label, count: r?.count ?? 0, value: r?.value ?? 0, set: { [`${param}_min`]: range.min, [`${param}_max`]: range.max } };
  });
}
