/**
 * A "SIP Pause" line on a Business Entry: for how many months, from which date,
 * and the date the SIP starts again (worked out, never typed).
 * Pure data and maths: safe for client components.
 */

import { addMonthsIso } from "@/lib/nse/payloads";

export const SIP_PAUSE_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

/** The line's type label says SIP Pause (a rejected one from Zoho included). */
export function isSipPause(typeLabel: string | null | undefined): boolean {
  return /^sip pause(\s*\(rejected\))?$/i.test((typeLabel ?? "").trim());
}

/**
 * The pause date plus the months paused: the same day of the month, or that
 * month's last day when it has fewer (30 Nov + 3 months = 28 Feb). Null until
 * both are given.
 */
export function sipResumeDate(pauseDate: string | null | undefined, months: number | string | null | undefined): string | null {
  const n = Number(months);
  if (!pauseDate || !/^\d{4}-\d{2}-\d{2}$/.test(pauseDate) || !Number.isInteger(n) || n < 1 || n > 12) return null;
  return addMonthsIso(pauseDate, n);
}
