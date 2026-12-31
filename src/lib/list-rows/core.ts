/**
 * Records per page on a list (the pager's rows icon). The choice is per list and
 * per browser, kept in a cookie so the server reads exactly that many rows.
 * Pure: safe for client components.
 */

export const ROW_CHOICES = [10, 20, 30, 40, 50, 100];

export const rowsCookieName = (list: string) => `aina_rows_${list}`;

/** A list's own default stays on offer even when it is not one of the usual sizes. */
export const rowChoices = (fallback: number) => [...new Set([...ROW_CHOICES, fallback])].sort((a, b) => a - b);

/** A cookie is the browser's word: only a size the menu offers is ever used. */
export function parseRows(raw: string | null | undefined, fallback: number): number {
  const n = Number(raw);
  return rowChoices(fallback).includes(n) ? n : fallback;
}
