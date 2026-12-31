/**
 * Saved filters: a person's named filter combinations for a list, shown at the
 * top of its filter panel. A list is known by its address (/dashboard/leads) and
 * a filter is that list's query string. Pure: client-safe.
 */

export const MAX_SAVED_PER_LIST = 30;
export const MAX_NAME = 60;
/** Room for an Advanced filter (?af= is percent-encoded JSON). */
export const MAX_PARAMS = 20_000;

/** A list page's address. */
export const LIST_KEY_RE = /^\/dashboard(\/[a-z0-9-]{1,40}){1,3}$/;

/** Where the person is in the list, not what it shows: never saved. */
const TRANSIENT = ["page", "upage", "ppage", "cursor", "task", "sf"];
/** Order and layout alone do not make a filter. */
const NOT_A_FILTER = ["sort", "dir", "layout"];

/** The query string to keep: no page numbers or blanks, in a fixed order so two can be compared. */
export function filterParams(search: string | URLSearchParams): string {
  const kept = [...new URLSearchParams(search.toString())].filter(([k, v]) => v !== "" && !TRANSIENT.includes(k));
  kept.sort(([a, x], [b, y]) => (a === b ? x.localeCompare(y) : a.localeCompare(b)));
  return new URLSearchParams(kept).toString();
}

/** Is there anything here worth saving? */
export function hasFilters(search: string | URLSearchParams): boolean {
  return [...new URLSearchParams(filterParams(search)).keys()].some((k) => !NOT_A_FILTER.includes(k));
}

export const cleanName = (name: string): string => name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);

export type SavedFilter = {
  id: string;
  name: string;
  params: string;
  /** Kept at the top of the list. */
  pinned: boolean;
  /** How many records it matches now; null where the list cannot be counted. */
  count: number | null;
};
