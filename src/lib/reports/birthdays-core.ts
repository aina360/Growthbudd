/**
 * The Birthday report's dates and wording (flag birthdayReport). Pure: the
 * page, the download and the filter bar all read it.
 *
 * The filter is two dates picked on a calendar. A birthday has no year, so only
 * the day and month of each end count: 15 Dec to 15 Jan is everyone born between
 * those days, in any year.
 */

import { fromIsoDate, MONTH_NAMES, MONTH_SHORT, toIsoDate } from "@/lib/dates/typed-date";

export const BIRTHDAY_REPORT_FLAG = "birthdayReport";

/** Both ends included, yyyy-mm-dd. */
export type BirthdayRange = { from: string; to: string };

const isDay = (v: string | null | undefined): v is string => /^\d{4}-\d{2}-\d{2}$/.test(v ?? "") && !!fromIsoDate(v);

/** The first to the last day of the month `day` falls in. */
export function monthRange(day: string): BirthdayRange {
  const d = fromIsoDate(day)!;
  return {
    from: toIsoDate(new Date(d.getFullYear(), d.getMonth(), 1)),
    to: toIsoDate(new Date(d.getFullYear(), d.getMonth() + 1, 0)),
  };
}

/**
 * `?from=&to=` → a range. Nothing (or nonsense) means this month (`today` is
 * India's date); one end alone runs to its month's edge; dates picked backwards
 * are swapped.
 */
export function resolveBirthdayRange(
  from: string | null | undefined,
  to: string | null | undefined,
  today: string,
): BirthdayRange {
  const a = isDay(from) ? from : null;
  const b = isDay(to) ? to : null;
  if (!a && !b) return monthRange(today);
  const first = a ?? monthRange(b!).from;
  const last = b ?? monthRange(a!).to;
  return first <= last ? { from: first, to: last } : { from: last, to: first };
}

/**
 * The days of the year a range covers, as "MM-DD". `wraps`: it runs past
 * 31 December. `all`: a year or more, so every birthday.
 */
export function birthdayWindow({ from, to }: BirthdayRange) {
  const all = (Date.parse(to) - Date.parse(from)) / 86_400_000 >= 365;
  const fromDay = from.slice(5);
  let toDay = to.slice(5);
  // A 29 February birthday is kept on the 28th in a year that has no 29th.
  const year = Number(to.slice(0, 4));
  if (toDay === "02-28" && new Date(year, 1, 29).getMonth() !== 1) toDay = "02-29";
  return { all, from: fromDay, to: toDay, wraps: fromDay > toDay };
}

/** "December" · "15 Dec to 15 Jan" · "5 Jan" · "the whole year". */
export function rangeLabel(range: BirthdayRange): string {
  if (birthdayWindow(range).all) return "the whole year";
  const month = monthRange(range.from);
  if (range.from === month.from && range.to === month.to) return MONTH_NAMES[Number(range.from.slice(5, 7)) - 1];
  const first = showDob(range.from, false);
  return range.from.slice(5) === range.to.slice(5) ? first : `${first} to ${showDob(range.to, false)}`;
}

/** "Birthdays in December", "Birthdays from 15 Dec to 15 Jan", "Birthdays on 5 Jan". */
export function rangeTitle(range: BirthdayRange): string {
  const label = rangeLabel(range);
  const word = label.includes(" to ") ? "from" : /^\d/.test(label) ? "on" : "in";
  return `Birthdays ${word} ${label}`;
}

/** The download's name, without the extension. */
export const birthdayFileName = (range: BirthdayRange) =>
  `client-birthdays-${rangeLabel(range).toLowerCase().replace(/\s+/g, "-")}`;

/** "12 Jan 1980" from a yyyy-mm-dd, with no time zone in the way. */
export function showDob(iso: string, withYear = true): string {
  const [y, m, d] = iso.split("-").map(Number);
  const day = `${d} ${MONTH_SHORT[m - 1]}`;
  return withYear ? `${day} ${y}` : day;
}
