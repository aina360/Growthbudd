/**
 * The period grains of the MIS "board" reports (Back-Office Work, Net Sales,
 * SIF Status, …) — pure and client-safe (no DB, no "use client").
 *
 * A board reads one month ('YYYY-MM') or one Indian financial year
 * ('YYYY-YY'). Every default and quick pick is worked out from TODAY IN INDIA
 * (`indiaToday()`), never the browser's or the server's clock: at 00:30 IST
 * on the 1st, a UTC clock still says last month.
 */

import { fiscalYearKey, fyStartOf, indiaToday } from "@/lib/dashboards/system/period";

export type BoardGrain = "month" | "fy";
export type Option = { value: string; label: string };

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const FY_RE = /^\d{4}-\d{2}$/;

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** 'YYYY-MM' shifted by `delta` months. */
export function addMonths(period: string, delta: number): string {
  const [y, m] = period.split("-").map(Number);
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}

/** The month a 'YYYY-MM-DD' date falls in. */
export const monthOf = (isoDate: string) => isoDate.slice(0, 7);

/** This month in India. */
export const thisMonth = (today: string = indiaToday()) => monthOf(today);
/** Last month in India — the closed month a monthly review covers (the boards' default). */
export const lastMonth = (today: string = indiaToday()) => addMonths(monthOf(today), -1);
/** A board's default month: the last closed month, in India time. */
export const defaultBoardMonth = lastMonth;

/** "Nov 2026" */
export function monthLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return `${MON[m - 1]} ${y}`;
}
/** "Nov'26" — a short column / chart label. */
export function shortMonthLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return `${MON[m - 1]}'${pad(y % 100)}`;
}

/** The newest `count` months, this month first (as the boards always listed them). */
export function recentMonths(count = 24, today: string = indiaToday()): Option[] {
  const out: Option[] = [];
  const start = thisMonth(today);
  for (let i = 0; i < count; i++) {
    const v = addMonths(start, -i);
    out.push({ value: v, label: monthLabel(v) });
  }
  return out;
}

/** First and day-after-last India dates of a month, 'YYYY-MM-DD'. */
export function monthBounds(period: string): { start: string; end: string } {
  return { start: `${period}-01`, end: `${addMonths(period, 1)}-01` };
}

/** 'YYYY-YY' of the FY a month falls in (April starts the year). */
export function fyOfMonth(period: string): string {
  return fiscalYearKey(fyStartOf(`${period}-01`));
}
/** This FY in India, 'YYYY-YY'. */
export const thisFy = (today: string = indiaToday()) => fiscalYearKey(fyStartOf(today));
/** Last FY in India. */
export const lastFy = (today: string = indiaToday()) => shiftFy(thisFy(today), -1);

/** 'YYYY-YY' shifted by `delta` years. */
export function shiftFy(fy: string, delta: number): string {
  const y = Number(fy.slice(0, 4)) + delta;
  return `${y}-${pad((y + 1) % 100)}`;
}
/** FY 'YYYY-YY' → its first and day-after-last dates. */
export function fyBounds(fy: string): { start: string; end: string } {
  const y = Number(fy.slice(0, 4));
  return { start: `${y}-04-01`, end: `${y + 1}-04-01` };
}
/** The twelve months of an FY, April first. */
export function fyMonths(fy: string): string[] {
  const first = `${fy.slice(0, 4)}-04`;
  return Array.from({ length: 12 }, (_, i) => addMonths(first, i));
}

/**
 * The FYs a board offers, newest first: next FY (targets are set ahead), this
 * FY, then the ones before — the list the FY boards always showed.
 */
export function recentFys(count = 5, today: string = indiaToday()): Option[] {
  const next = shiftFy(thisFy(today), 1);
  return Array.from({ length: count }, (_, i) => {
    const v = shiftFy(next, -i);
    return { value: v, label: `FY ${v}` };
  });
}

/** The quick picks shown before the full list. */
export type QuickPick = { key: string; label: string; value: string };

export function quickPicks(grain: BoardGrain, today: string = indiaToday()): QuickPick[] {
  if (grain === "fy") {
    return [
      { key: "this_fy", label: "This FY", value: thisFy(today) },
      { key: "last_fy", label: "Last FY", value: lastFy(today) },
    ];
  }
  return [
    { key: "this_month", label: "This month", value: thisMonth(today) },
    { key: "last_month", label: "Last month", value: lastMonth(today) },
  ];
}

/**
 * FY quick picks for a board whose grain is an "as of" MONTH inside an FY
 * (Equity Team): This FY reads as of the last closed month (or, in April
 * before any month of the year has closed, the current month); Last FY reads
 * as of its March.
 */
export function fyAsOfPicks(today: string = indiaToday()): QuickPick[] {
  const fy = thisFy(today);
  const closed = lastMonth(today);
  const thisAsOf = fyOfMonth(closed) === fy ? closed : thisMonth(today);
  const prev = lastFy(today);
  return [
    { key: "this_fy", label: "This FY", value: thisAsOf },
    { key: "last_fy", label: "Last FY", value: `${Number(prev.slice(0, 4)) + 1}-03` },
  ];
}

/** A request param as a month, else the board's default (last closed month in India). */
export function parseBoardMonth(raw: string | null | undefined, fallback: () => string = defaultBoardMonth): string {
  return raw && MONTH_RE.test(raw) ? raw : fallback();
}
/** A request param as an FY, else this FY in India. */
export function parseBoardFy(raw: string | null | undefined): string {
  return raw && FY_RE.test(raw) ? raw : thisFy();
}
