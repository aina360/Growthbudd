/** Dates of finished months. Pure: the month-end NAV job and the client login's chart share them. */

const pad = (n: number) => String(n).padStart(2, "0");

/** The last `n` finished months as their first days, newest first. Today "2026-12-24" → "2026-11-01", "2026-10-01" … */
export function finishedMonths(today: string, n: number): string[] {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 2 - i, 1));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-01`;
  });
}

/** "2026-02-01" → "2026-02-28". */
export function monthEndOf(month: string): string {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
}

/** Today in India, "2026-12-24". */
export const istToday = (now: Date = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);

/** How many finished months the client login's chart draws, and the NAV job keeps. */
export const HISTORY_MONTHS = 12;
