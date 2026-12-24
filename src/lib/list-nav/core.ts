/**
 * Next / Previous on a record page: which list the person came from, and where
 * in it they are. The list page saves its order (a window of ids around the
 * page on screen) for this browser tab; the record page reads it back.
 */
export type ListNavModule = "lead" | "investor";

export type ListNav = {
  /** Ids in the list's own order; `start` is the 0-based place of the first one in the whole list. */
  ids: string[];
  start: number;
  total: number;
  /** The list with its filters, to go back to. */
  back: string;
};

/** How many ids travel to the browser: enough to page through for a whole sitting. */
export const LIST_NAV_WINDOW = 1000;

export const listNavKey = (m: ListNavModule) => `list-nav:${m}`;
export const recordHref = (m: ListNavModule, id: string) => `/dashboard/${m === "lead" ? "leads" : "investors"}/${id}`;

/** The list's own address, filters and page included. */
export function listHref(path: string, sp: Record<string, string | undefined>): string {
  const q = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== "")).toString();
  return q ? `${path}?${q}` : path;
}

/** Where the window starts so the page on screen sits in its middle. */
export function navWindowStart(offset: number, size = LIST_NAV_WINDOW): number {
  return Math.max(0, offset - Math.floor(size / 2));
}

export type NavPlace = { position: number; total: number; prev: string | null; next: string | null; back: string };

/** The record's place in the list, or null when it is not in it. */
export function placeInList(nav: ListNav | null, id: string): NavPlace | null {
  if (!nav) return null;
  const i = nav.ids.indexOf(id);
  if (i < 0) return null;
  return { position: nav.start + i + 1, total: nav.total, prev: nav.ids[i - 1] ?? null, next: nav.ids[i + 1] ?? null, back: nav.back };
}

/** Whatever was stored is only trusted when it has the right shape and points inside the CRM. */
export function parseListNav(raw: string | null): ListNav | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ListNav>;
    if (!Array.isArray(v.ids) || !v.ids.every((x) => typeof x === "string") || typeof v.back !== "string" || !v.back.startsWith("/dashboard/")) return null;
    const start = Number(v.start), total = Number(v.total);
    return Number.isInteger(start) && start >= 0 && Number.isInteger(total) && total >= 0 ? { ids: v.ids, start, total, back: v.back } : null;
  } catch {
    return null;
  }
}
