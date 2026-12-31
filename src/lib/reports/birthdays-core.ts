/**
 * The Birthday report's month range and wording (flag birthdayReport). Pure:
 * the page, the download and the filter bar all read it.
 *
 * A birthday has no year, so the filter is months: one month, or a run of them
 * that may cross the new year (November to February).
 */

export const BIRTHDAY_REPORT_FLAG = "birthdayReport";

export const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

export type MonthRange = { from: number; to: number };

function month(v: string | null | undefined): number | null {
  const n = /^\d{1,2}$/.test(v ?? "") ? Number(v) : 0;
  return n >= 1 && n <= 12 ? n : null;
}

/** `?month=&upto=` → a range. Nothing (or nonsense) means this month; `today` is India's date. */
export function resolveMonthRange(
  from: string | null | undefined,
  upto: string | null | undefined,
  today: string,
): MonthRange {
  const first = month(from) ?? Number(today.slice(5, 7));
  return { from: first, to: month(upto) ?? first };
}

/** The months of a range in order, wrapping past December. */
export function monthsOf({ from, to }: MonthRange): number[] {
  const out = [from];
  while (out[out.length - 1] !== to) out.push((out[out.length - 1] % 12) + 1);
  return out;
}

export function rangeLabel({ from, to }: MonthRange): string {
  return from === to ? MONTHS[from - 1] : `${MONTHS[from - 1]} to ${MONTHS[to - 1]}`;
}

/** "12 Jan 1980" from a yyyy-mm-dd, with no time zone in the way. */
export function showDob(iso: string, withYear = true): string {
  const [y, m, d] = iso.split("-").map(Number);
  const day = `${d} ${MONTHS[m - 1].slice(0, 3)}`;
  return withYear ? `${day} ${y}` : day;
}
