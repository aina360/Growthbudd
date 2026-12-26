/**
 * Paging the Transactions list both ways (flag transactionsPaging, Investment
 * Options 2026-12-26). A cursor names the row a page starts after — "n~" the
 * rows older than it, "p~" the rows newer — with its creation time to the
 * microsecond: an import writes thousands of rows with one creation time, and a
 * time cut to milliseconds made Next step over the rest of them. Pure.
 */

export const TRANSACTIONS_PAGING_FLAG = "transactionsPaging";
export const NO_DATE = "1970-01-01";

export type PageCursor = { dir: "next" | "prev"; date: string; created: string; id: string };

const SHAPE = /^([np])~(\d{4}-\d{2}-\d{2})~(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)~([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

export function parseCursor(v: string | undefined): PageCursor | null {
  const m = SHAPE.exec(v ?? "");
  return m ? { dir: m[1] === "p" ? "prev" : "next", date: m[2], created: m[3], id: m[4] } : null;
}

export const cursorOf = (dir: PageCursor["dir"], r: { date: string | null; created: string; id: string }) =>
  `${dir === "prev" ? "p" : "n"}~${r.date ?? NO_DATE}~${r.created}~${r.id}`;

/**
 * The page and its two links from up to size + 1 rows read in the cursor's own
 * direction (a "prev" page is read oldest first, so it is turned round here).
 */
export function pageOf<T extends { date: string | null; created: string; id: string }>(
  read: T[], size: number, cursor: PageCursor | null,
): { rows: T[]; next: string; prev: string } {
  const more = read.length > size;
  const kept = more ? read.slice(0, size) : read;
  const back = cursor?.dir === "prev";
  const rows = back ? [...kept].reverse() : kept;
  if (!rows.length) return { rows, next: "", prev: "" };
  const hasNext = back || more;
  const hasPrev = back ? more : cursor !== null;
  return { rows, next: hasNext ? cursorOf("next", rows[rows.length - 1]) : "", prev: hasPrev ? cursorOf("prev", rows[0]) : "" };
}
