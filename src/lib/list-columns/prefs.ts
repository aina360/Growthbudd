/**
 * Per-user column choices for a list page: the ORDER the columns stand in and
 * the EXTRA fields the user added from the module's field list.
 *
 * Kept in a cookie (not localStorage) so the SERVER renders the table already
 * in the person's order, with the extra values selected — no flash, and no
 * reshuffling of DOM that React owns. Show / hide of the built-in columns stays
 * in ColumnManager's localStorage CSS, as before.
 *
 * Pure functions only: safe to import from server and client code alike.
 */

export type ColumnPrefs = { order: string[]; extra: string[] };

/** An added field's column key is `x:<field key>`, so it never clashes with a built-in column. */
export const EXTRA_PREFIX = "x:";
export const MAX_EXTRA_COLUMNS = 40;
const MAX_ORDER_KEYS = 160;

export const EMPTY_PREFS: ColumnPrefs = { order: [], extra: [] };

export function prefsCookieName(moduleKey: string): string {
  return `aina_cols_${moduleKey.replace(/[^a-z0-9_-]/gi, "_")}`;
}

const KEY_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

/**
 * The cookie reads `v2|<order>|<added fields>`, keys joined by `~`. Compact on
 * purpose: every module's cookie travels with every request, and the JSON this
 * used to be grew about three times as long. A cookie in the old JSON shape is
 * still read.
 */
export function parsePrefs(raw: string | null | undefined): ColumnPrefs {
  if (!raw) return EMPTY_PREFS;
  const clean = (a: unknown) =>
    Array.isArray(a) ? [...new Set(a.filter((k): k is string => typeof k === "string" && KEY_RE.test(k)))] : [];
  try {
    const text = decodeURIComponent(raw);
    let order: unknown;
    let extra: unknown;
    if (text.startsWith("v2|")) {
      const [, o = "", x = ""] = text.split("|");
      order = o.split("~");
      extra = x.split("~");
    } else {
      ({ order, extra } = JSON.parse(text) as Partial<ColumnPrefs>);
    }
    return { order: clean(order).slice(0, MAX_ORDER_KEYS), extra: clean(extra).slice(0, MAX_EXTRA_COLUMNS) };
  } catch {
    return EMPTY_PREFS;
  }
}

export function serializePrefs(p: ColumnPrefs): string {
  const join = (keys: string[]) => keys.filter((k) => KEY_RE.test(k)).join("~");
  return `v2|${join(p.order)}|${join(p.extra)}`;
}

/**
 * What a Save in the "Manage columns" pop-up means.
 *
 * `shown` is the columns (built-in keys and `x:<field>`) that were visible when
 * the pop-up opened, in the order it now lists them; `ticked` is what is ticked,
 * newly ticked ones in the order they were ticked. The order is kept only when
 * the person has moved something, now or before — otherwise the page's own
 * default order stays in charge.
 */
export function columnChoice({
  builtIn,
  shown,
  ticked,
  keepOrder,
}: {
  /** Built-in column keys that can be ticked and unticked (not the required ones). */
  builtIn: string[];
  shown: string[];
  ticked: string[];
  keepOrder: boolean;
}): { hidden: string[]; extra: string[]; order: string[] } {
  const on = new Set(ticked);
  const isExtra = (k: string) => k.startsWith(EXTRA_PREFIX);
  const added = ticked.filter((k) => !shown.includes(k));
  return {
    hidden: builtIn.filter((k) => !on.has(k)),
    extra: [...shown.filter((k) => on.has(k)), ...added]
      .filter(isExtra)
      .map((k) => k.slice(EXTRA_PREFIX.length))
      .slice(0, MAX_EXTRA_COLUMNS),
    // An unticked built-in column keeps its place, for when it is ticked again.
    order: keepOrder ? [...shown.filter((k) => on.has(k) || !isExtra(k)), ...added] : [],
  };
}

/**
 * The columns in the order to draw them.
 *
 * `available` is every key that can be drawn right now, in its DEFAULT order
 * (built-in columns, then the extras the user added). `order` is the person's
 * saved sequence; keys it does not mention keep their default place after the
 * ones it does. `pinFirst` / `pinLast` (the name, the row actions) never move.
 */
export function orderKeys(
  available: string[],
  order: string[],
  pinFirst: string[] = [],
  pinLast: string[] = [],
): string[] {
  const has = new Set(available);
  const first = pinFirst.filter((k) => has.has(k));
  const last = pinLast.filter((k) => has.has(k) && !first.includes(k));
  const pinned = new Set([...first, ...last]);
  const middle: string[] = [];
  for (const k of order) if (has.has(k) && !pinned.has(k) && !middle.includes(k)) middle.push(k);
  for (const k of available) if (!pinned.has(k) && !middle.includes(k)) middle.push(k);
  return [...first, ...middle, ...last];
}

/** Drop `key` where `overKey` is now (drag and drop); pinned ones stay put. */
export function moveKeyTo(keys: string[], key: string, overKey: string, pinFirst: string[] = [], pinLast: string[] = []): string[] {
  const movable = keys.filter((k) => !pinFirst.includes(k) && !pinLast.includes(k));
  const from = movable.indexOf(key);
  const to = movable.indexOf(overKey);
  if (from < 0 || to < 0 || from === to) return keys;
  movable.splice(from, 1);
  movable.splice(to, 0, key);
  return [...keys.filter((k) => pinFirst.includes(k)), ...movable, ...keys.filter((k) => pinLast.includes(k))];
}

/** Move `key` one step up (-1) or down (+1) among the movable keys; pinned ones stay put. */
export function moveKey(keys: string[], key: string, dir: -1 | 1, pinFirst: string[] = [], pinLast: string[] = []): string[] {
  const movable = keys.filter((k) => !pinFirst.includes(k) && !pinLast.includes(k));
  const i = movable.indexOf(key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= movable.length) return keys;
  [movable[i], movable[j]] = [movable[j], movable[i]];
  return [...keys.filter((k) => pinFirst.includes(k)), ...movable, ...keys.filter((k) => pinLast.includes(k))];
}
