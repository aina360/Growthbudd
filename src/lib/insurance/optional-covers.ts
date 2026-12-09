/**
 * The "Optional covers" rows: one per member, one key per cover —
 * `{ member, [coverName]: value }` in `details.optionalCovers`.
 *
 * Plain module — read by the matrix and the member cards.
 */

export type CoverRow = Record<string, unknown>;

export const MEMBER_KEYS = new Set(["member", "memberName"]);

export const coverCell = (v: unknown): string =>
  v == null ? "" : typeof v === "object" ? String((v as { value?: unknown }).value ?? "") : String(v);

export const coverRowMember = (r: CoverRow): string => coverCell(r.member ?? r.memberName);

const LONG_VALUE_KEYS = ["sumInsured", "sum_insured", "value", "amount"];

export function coverColumns(rows: CoverRow[]): string[] {
  const seen: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!MEMBER_KEYS.has(k) && !seen.includes(k)) seen.push(k);
  return seen;
}

/**
 * Accept BOTH shapes and always present the member×cover matrix:
 *   - matrix already: { member, [coverName]: value }  → used as-is
 *   - long format: { cover, member|memberName, sumInsured, notes }  → pivoted so
 *     each cover becomes a column and each member a row. A member cell that
 *     lists several people ("1. Harshad 2. Neha 3. Keval") is split into rows.
 */
export function normalizeCovers(rows: CoverRow[]): CoverRow[] {
  if (!rows.length) return rows;
  const looksLong = rows.every((r) => "cover" in r || "Cover" in r);
  if (!looksLong) return rows;

  const order: string[] = [];
  const byMember: Record<string, CoverRow> = {};
  for (const r of rows) {
    const coverName = coverCell(r.cover ?? r.Cover) || "Cover";
    const valueKey = LONG_VALUE_KEYS.find((k) => k in r);
    const value = valueKey ? coverCell(r[valueKey]) : "";
    const raw = coverRowMember(r);
    const members = raw
      .split(/\s*\d+[.)]\s*|\s*[,;/]\s*|\s*\n\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    const list = members.length ? members : [raw || "All members"];
    for (const m of list) {
      if (!byMember[m]) { byMember[m] = { member: m }; order.push(m); }
      byMember[m][coverName] = value;
    }
  }
  // Ensure every member row carries every cover key (blank where absent).
  const allCovers = coverColumns(order.map((m) => byMember[m]));
  return order.map((m) => {
    const row: CoverRow = { member: m };
    for (const c of allCovers) row[c] = byMember[m][c] ?? "";
    return row;
  });
}
