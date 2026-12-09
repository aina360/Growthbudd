/**
 * The Opportunities board on a phone — which columns to draw and what a card
 * says (web components/opportunities/OpportunityBoard + lib/opportunities/
 * board.ts boardColumns). Pure, so it is tested without a screen.
 *
 * The board is read-only, as on the web: a card opens the opportunity, where
 * each step asks for what it needs (a meeting, the order, the policy …). A
 * drag cannot ask for any of that, so nothing moves from the board.
 */

import { BOARD_COLUMNS, type BoardRow } from "./api";

export interface OppBoardColumn { key: string; label: string }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Columns that hold several steps: a card in one names its step. */
export const MULTI_STEP_COLUMNS: ReadonlySet<string> = new Set(["processing", "ins_docs", "ins_quote", "ins_closing"]);

/**
 * The columns for this view: Won alone for the Won filter, Lost alone for
 * Lost, else the open ones (Later included). An insurance column shows only
 * when a card stands in it — the app cannot see the firm's flag, and a firm
 * without it never has a card there. A column this build does not know (a
 * newer server) is still drawn, before Later, named by its step.
 */
export function oppBoardColumns(status: string | undefined, rows: ReadonlyArray<Pick<BoardRow, "column" | "stageName">>): OppBoardColumn[] {
  if (status === "won" || status === "lost") return BOARD_COLUMNS.filter((c) => c.key === status).map(({ key, label }) => ({ key, label }));
  const present = new Set(rows.map((r) => r.column));
  const known = new Set(BOARD_COLUMNS.map((c) => c.key));
  const open = BOARD_COLUMNS.filter((c) => c.key !== "won" && c.key !== "lost" && (!c.insurance || present.has(c.key))).map(({ key, label }) => ({ key, label }));
  const extra: OppBoardColumn[] = [];
  for (const r of rows) {
    if (known.has(r.column) || extra.some((e) => e.key === r.column)) continue;
    extra.push({ key: r.column, label: r.stageName || r.column.replace(/_/g, " ") });
  }
  if (!extra.length) return open;
  const at = open.findIndex((c) => c.key === "later");
  return at < 0 ? [...open, ...extra] : [...open.slice(0, at), ...extra, ...open.slice(at)];
}

/** "3 Dec" (or "3 Dec 2027" outside this year) for a YYYY-MM-DD India day. */
export function shortDay(day: string, today: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return day;
  return `${d} ${MONTHS[m - 1]}${String(y) === today.slice(0, 4) ? "" : ` ${y}`}`;
}

export interface FollowUpChip { label: string; tone: "danger" | "warning" | "neutral" }

/**
 * The card's follow-up, as the web board shows it: red when overdue, amber
 * when today, and "No follow-up" (amber) when nothing is planned — an open
 * opportunity nobody will call back is the one that quietly dies. Parked
 * ("Later") and closed ones have none. `dueDay` and `today` are India days.
 */
export function followUpChip(row: Pick<BoardRow, "status" | "later">, dueDay: string | null, today: string): FollowUpChip | null {
  if (row.status !== "open" || row.later) return null;
  if (!dueDay) return { label: "No follow-up", tone: "warning" };
  if (dueDay < today) return { label: `Overdue · ${shortDay(dueDay, today)}`, tone: "danger" };
  if (dueDay === today) return { label: "Follow up today", tone: "warning" };
  return { label: shortDay(dueDay, today), tone: "neutral" };
}

/** Whole days in the current step ("today" for under one); null when not recorded. */
export function daysInStep(enteredAt: string | null | undefined, now: number = Date.now()): string | null {
  if (!enteredAt) return null;
  const t = new Date(enteredAt).getTime();
  if (!Number.isFinite(t)) return null;
  const d = Math.max(0, Math.floor((now - t) / 864e5));
  return d === 0 ? "today" : `${d}d`;
}
