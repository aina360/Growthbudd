/**
 * Header sorting for the worklist tables — plain functions, shared by the
 * client tables and their tests. Blanks always sort last, whichever direction;
 * numbers compare as numbers; text compares the Indian way with numeric runs
 * ("Folio 9" before "Folio 10").
 */

export type SortValue = string | number | null | undefined;
export type SortDir = "asc" | "desc";

const blank = (v: SortValue) => v === null || v === undefined || v === "" || (typeof v === "number" && !Number.isFinite(v));

export function compareSortValues(a: SortValue, b: SortValue): number {
  if (blank(a) || blank(b)) return blank(a) === blank(b) ? 0 : blank(a) ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), "en-IN", { numeric: true, sensitivity: "base" });
}

/** A stable copy of `rows` ordered by `get(row)`; blanks stay at the bottom in both directions. */
export function sortRows<T>(rows: readonly T[], get: (row: T) => SortValue, dir: SortDir): T[] {
  const filled: T[] = [];
  const empty: T[] = [];
  for (const r of rows) (blank(get(r)) ? empty : filled).push(r);
  const sorted = filled
    .map((r, i) => ({ r, i }))
    .sort((x, y) => compareSortValues(get(x.r), get(y.r)) * (dir === "asc" ? 1 : -1) || x.i - y.i)
    .map((x) => x.r);
  return [...sorted, ...empty];
}

/** Next sort state after a header click: a new column starts at `firstDir`, the same one flips. */
export function nextSort(cur: { key: string; dir: SortDir } | null, key: string, firstDir: SortDir): { key: string; dir: SortDir } {
  if (!cur || cur.key !== key) return { key, dir: firstDir };
  return { key, dir: cur.dir === "asc" ? "desc" : "asc" };
}

/** "Showing 2,000 of 3,412" / "3,412" — the count line under a capped list. */
export function countLabel(shown: number, total: number, noun: string): string {
  const n = (x: number) => x.toLocaleString("en-IN");
  const word = total === 1 ? noun : `${noun}s`;
  return shown < total ? `Showing ${n(shown)} of ${n(total)} ${word}` : `${n(total)} ${word}`;
}
