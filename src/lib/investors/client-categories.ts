/**
 * A firm's client categories and what it calls each (2026-12-09).
 *
 * Settings -> Master settings -> Client Categories holds the list: a short CODE
 * (A, B, C, D to begin with; a firm may add "E", "PLAT" …) and the NAME shown.
 * What is STORED on a client (investors.client_category) is the code. A firm can
 * rename a category, switch one off (no longer offered, clients keep it), add one,
 * or delete one that no client holds. The dashboards' category cuts are still
 * written on A–D (+ none): a category added beyond those is listed and filtered on
 * the Clients screens but has no cut of its own on a dashboard. Pure: no database
 * here (the loader is client-categories-server.ts), so forms can import it.
 */

/** What a firm starts with, and what stands in when it has no rows at all. */
export const DEFAULT_CATEGORY_CODES = ["A", "B", "C", "D"] as const;

/** A row of the firm's `client_category` master. */
export type CategoryRow = { key: string; label: string; isActive: boolean; sortOrder?: number | null };

export type CategoryOption = { value: string; label: string };

export const defaultCategoryLabel = (code: string): string => `Category ${code}`;

/** A code as stored: trimmed, upper case, letters and digits, at most 6; else null. */
export function categoryCode(value: unknown): string | null {
  const v = String(value ?? "").trim().toUpperCase();
  return /^[A-Z0-9]{1,6}$/.test(v) ? v : null;
}

/** The rows to work from: the firm's own, or the four defaults when it has none. */
function effective(rows: CategoryRow[] | null | undefined): CategoryRow[] {
  const list = (rows ?? []).filter((r) => categoryCode(r.key));
  if (list.length) return list.map((r) => ({ ...r, key: r.key.trim().toUpperCase() }));
  return DEFAULT_CATEGORY_CODES.map((c, i) => ({ key: c, label: defaultCategoryLabel(c), isActive: true, sortOrder: i + 1 }));
}

const byOrder = (a: CategoryRow, b: CategoryRow) =>
  (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.key.localeCompare(b.key);

/** code → the firm's name. A blank name reads "Category X". */
export function categoryLabels(rows: CategoryRow[] | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of effective(rows)) out[r.key] = r.label.trim() || defaultCategoryLabel(r.key);
  return out;
}

/** Every code the firm has, switched off or not — what a stored value may be. */
export function categoryKeys(rows: CategoryRow[] | null | undefined): string[] {
  return effective(rows).sort(byOrder).map((r) => r.key);
}

/**
 * The choices for a picker: the active categories in order. A category the firm
 * switched off is still listed when `current` holds it, so opening a client that
 * has it never shows an empty box or silently drops it on save. `all` lists the
 * switched-off ones too (a filter: clients may still hold them).
 */
export function categoryOptions(
  rows: CategoryRow[] | null | undefined,
  current?: string | null,
  all = false,
): CategoryOption[] {
  const list = effective(rows).sort(byOrder);
  const labels = categoryLabels(rows);
  const keep = categoryCode(current);
  const out = list.filter((r) => all || r.isActive || r.key === keep).map((r) => ({ value: r.key, label: labels[r.key] }));
  // A value the list does not have at all (a category since deleted) still reads as itself.
  if (keep && !out.some((o) => o.value === keep) && !list.some((r) => r.key === keep)) out.push({ value: keep, label: keep });
  return out;
}

/** The text a stored value reads as: the firm's name; a code it does not know as it is; "—" when blank. */
export function categoryText(value: unknown, labels: Record<string, string>): string {
  const c = categoryCode(value);
  if (c && labels[c]) return labels[c];
  const raw = String(value ?? "").trim();
  return raw || "—";
}
