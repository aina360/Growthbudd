/**
 * Sheet view — everything the grid does that is not drawing: the changed
 * cells, undo and redo, selection, paste, fill, sort, "show only changed", and
 * folding a fresh page of records in without losing unsaved work.
 *
 * Changes on rows that leave the page (another page, another filter) are kept
 * until they are saved or cancelled. Plain class, no DOM: tests/sheet-model.test.ts.
 */
import { CLOSING, COMPLETING } from "@/lib/tasks/status-choices";
import { LOST_STAGE, checkCell, cleanValue, copyValue, parseClipboard, rowColumn, toClipboard, type SheetColumn, type SheetRow } from "./core";

export type Clash = { value: string; by: string | null };
export type Row = SheetRow & {
  /** On file, as far as the sheet knows. */
  was: Record<string, string>;
  /** What the server said about a cell the last time it was saved. */
  refused: Record<string, string>;
  clash: Record<string, Clash>;
  /** Just saved: the cell flashes. */
  done: Set<string>;
  /** Redraw counter. */
  rev: number;
};
export type Pos = { r: number; c: number };
export type Box = { r1: number; r2: number; c1: number; c2: number };
type Change = { row: Row; key: string; from: string; to: string };

const CLOSED = new Set([LOST_STAGE, "won_lead"]);

export class SheetModel {
  columns: SheetColumn[];
  /** Every row held, by id: this page's, and changed ones from other pages. */
  private held = new Map<string, Row>();
  private page: string[] = [];
  private pageKey = "";
  /** The rows on screen, in order. */
  rows: Row[] = [];
  only: Set<string> | null = null;
  sort: { key: string; dir: 1 | -1 } | null = null;
  hidden = new Set<string>();
  a: Pos = { r: 0, c: 0 };
  b: Pos = { r: 0, c: 0 };
  private undone: Change[][] = [];
  private history: Change[][] = [];

  constructor(columns: SheetColumn[], rows: SheetRow[], pageKey: string) {
    this.columns = columns;
    this.load(columns, rows, pageKey);
  }

  get cols(): SheetColumn[] {
    return this.columns.filter((c) => !this.hidden.has(c.key));
  }
  get canUndo() { return this.history.length > 0; }
  get canRedo() { return this.undone.length > 0; }

  // ── Rows from the server ─────────────────────────────────────────────

  /**
   * A page of records arrives: another page or filter (a new `pageKey`), or the
   * same one re-read after a save. A changed cell keeps the value it was opened
   * with, so a colleague's edit in between is still caught when it is saved.
   */
  load(columns: SheetColumn[], rows: SheetRow[], pageKey: string) {
    this.columns = columns;
    const same = pageKey === this.pageKey && this.page.length > 0;
    for (const n of rows) {
      const old = this.held.get(n.id);
      if (!old) {
        this.held.set(n.id, { ...n, cells: { ...n.cells }, was: { ...n.cells }, refused: {}, clash: {}, done: new Set(), rev: 0 });
        continue;
      }
      old.href = n.href;
      old.locks = n.locks;
      old.allow = n.allow;
      for (const k of Object.keys(n.cells)) {
        if (old.cells[k] === old.was[k]) old.cells[k] = old.was[k] = n.cells[k];
      }
      old.rev++;
    }
    const ids = rows.map((r) => r.id);
    // After a save the rows stay where they are, even one that no longer
    // matches the filter: a sheet that reshuffles under the cursor is unusable.
    const fresh = ids.filter((id) => !this.page.includes(id));
    if (same) this.page = [...this.page, ...fresh];
    else {
      this.page = ids;
      this.pageKey = pageKey;
      if (!this.only) { this.a = { r: 0, c: 0 }; this.b = { r: 0, c: 0 }; }
    }
    const keep = new Set(this.page);
    for (const [id, r] of this.held) if (!keep.has(id) && !this.isChanged(r)) this.held.delete(id);
    const alive = (ch: Change) => this.held.get(ch.row.id) === ch.row;
    this.history = this.history.filter((op) => op.every(alive));
    this.undone = this.undone.filter((op) => op.every(alive));
    if (!same) this.arrange();
    else if (!this.only) this.rows = [...this.rows, ...fresh.map((id) => this.held.get(id)!)];
    this.clamp();
  }

  /** Work out which rows show and in what order. */
  arrange() {
    const active = this.rows[this.a.r]?.id;
    let rows = (this.only ? [...this.held.keys()].filter((id) => this.only!.has(id)) : this.page).map((id) => this.held.get(id)!).filter(Boolean);
    const col = this.sort && this.columns.find((c) => c.key === this.sort!.key);
    if (this.sort && col) {
      const { key, dir } = this.sort;
      const numeric = col.kind === "money" || col.kind === "number";
      const rank = (r: Row): string | number => {
        const v = r.was[key] ?? "";
        if (numeric) return Number(v);
        if (key === "stage" || key === "status") return col.options!.findIndex((o) => o.value === v);
        return copyKey(col, v);
      };
      rows = [...rows].sort((p, q) => {
        const [pe, qe] = [!p.was[key], !q.was[key]];
        if (pe || qe) return Number(pe) - Number(qe);
        const [x, y] = [rank(p), rank(q)];
        return (x < y ? -1 : x > y ? 1 : 0) * dir;
      });
    }
    this.rows = rows;
    const at = active ? rows.findIndex((r) => r.id === active) : -1;
    if (at >= 0 && at !== this.a.r) { this.a = { r: at, c: this.a.c }; this.b = { ...this.a }; }
    this.clamp();
  }

  private clamp() {
    const R = Math.max(0, this.rows.length - 1);
    const C = Math.max(0, this.cols.length - 1);
    const fix = (p: Pos): Pos => ({ r: Math.max(0, Math.min(p.r, R)), c: Math.max(0, Math.min(p.c, C)) });
    this.a = fix(this.a);
    this.b = fix(this.b);
  }

  // ── What a cell is ───────────────────────────────────────────────────

  lockOf(row: Row, col: SheetColumn): string {
    const l = row.locks?.["*"] ?? row.locks?.[col.key] ?? col.lock;
    if (l) return l;
    if (col.key === "lostReason" && row.cells.stage !== LOST_STAGE) return "Only a Lost lead has a reason";
    const w = col.openWhen;
    if (w && !(w.in ? w.in.includes(row.cells[w.key] ?? "") : !!row.cells[w.key])) return w.why;
    return "";
  }
  isDirty(row: Row, col: SheetColumn): boolean {
    return row.cells[col.key] !== row.was[col.key] && !this.lockOf(row, col);
  }
  isChanged(row: Row): boolean {
    return this.columns.some((c) => this.isDirty(row, c));
  }
  /** The value to draw: a cell that became locked again reads as it is on file. */
  valueOf(row: Row, col: SheetColumn): string {
    return (this.lockOf(row, col) ? row.was[col.key] : row.cells[col.key]) ?? "";
  }
  errorOf(row: Row, col: SheetColumn): string {
    if (this.lockOf(row, col)) return "";
    return row.refused[col.key] || checkCell(rowColumn(row, col), row.cells[col.key] ?? "", row.was[col.key] ?? "", row.cells, row.was);
  }
  /** Late only while the lead is still open. */
  isLate(row: Row, col: SheetColumn, today: string): boolean {
    const v = this.valueOf(row, col);
    const status = row.cells.status ?? "";
    if (COMPLETING.has(status) || CLOSING.has(status)) return false;
    return !!col.due && /^\d{4}-/.test(v) && v < today && !CLOSED.has(row.cells.stage ?? "");
  }

  /** Nothing left to put right first. What the server refused last time may be tried again. */
  canSave(row: Row): boolean {
    return !this.columns.some((c) => row.clash[c.key] || (!this.lockOf(row, c) && checkCell(rowColumn(row, c), row.cells[c.key] ?? "", row.was[c.key] ?? "", row.cells, row.was)));
  }

  tally() {
    let cells = 0;
    const changed: Row[] = [];
    const wrong: Array<{ row: Row; col: SheetColumn }> = [];
    for (const row of this.held.values()) {
      const n = this.columns.filter((c) => this.isDirty(row, c)).length;
      if (!n) continue;
      cells += n;
      changed.push(row);
      for (const col of this.columns) if (this.errorOf(row, col) || row.clash[col.key]) wrong.push({ row, col });
    }
    return { cells, changed, wrong };
  }

  // ── Changing cells ───────────────────────────────────────────────────

  /** Returns how many locked cells were left alone. */
  set(list: Array<{ row: Row; col: SheetColumn; text: string }>): number {
    const op: Change[] = [];
    let skipped = 0;
    for (const { row, col, text } of list) {
      if (this.lockOf(row, col)) { skipped++; continue; }
      const to = cleanValue(rowColumn(row, col), text);
      const from = row.cells[col.key] ?? "";
      if (to === from) continue;
      op.push({ row, key: col.key, from, to });
      this.write(row, col.key, to);
    }
    if (op.length) { this.history.push(op); this.undone = []; }
    return skipped;
  }

  private write(row: Row, key: string, to: string) {
    row.cells[key] = to;
    delete row.refused[key];
    row.done.delete(key);
    row.rev++;
  }

  undo() { this.step(this.history, this.undone, "from"); }
  redo() { this.step(this.undone, this.history, "to"); }
  private step(from: Change[][], into: Change[][], side: "from" | "to") {
    const op = from.pop();
    if (!op) return;
    for (const ch of side === "from" ? [...op].reverse() : op) this.write(ch.row, ch.key, ch[side]);
    into.push(op);
    const r = this.rows.indexOf(op[0].row);
    const c = this.cols.findIndex((x) => x.key === op[0].key);
    if (r >= 0 && c >= 0) { this.a = { r, c }; this.b = { r, c }; }
  }

  box(): Box {
    return { r1: Math.min(this.a.r, this.b.r), r2: Math.max(this.a.r, this.b.r), c1: Math.min(this.a.c, this.b.c), c2: Math.max(this.a.c, this.b.c) };
  }
  *cellsIn(x: Box = this.box()): Generator<{ row: Row; col: SheetColumn }> {
    const cols = this.cols;
    for (let i = x.r1; i <= x.r2; i++) for (let j = x.c1; j <= x.c2; j++) if (this.rows[i] && cols[j]) yield { row: this.rows[i], col: cols[j] };
  }

  move(dr: number, dc: number, extend = false) {
    const p = extend ? this.b : this.a;
    this.b = { r: p.r + dr, c: p.c + dc };
    if (!extend) this.a = { ...this.b };
    this.clamp();
  }

  copy(): string {
    const x = this.box();
    const cols = this.cols.slice(x.c1, x.c2 + 1);
    return toClipboard(this.rows.slice(x.r1, x.r2 + 1).map((r) => cols.map((c) => copyValue(c, this.valueOf(r, c)))));
  }

  /** One copied cell fills the whole selection; a block lands from its top-left corner. */
  paste(text: string): { skipped: number; dropped: number } {
    const g = parseClipboard(text);
    const x = this.box();
    const wide = Math.max(...g.map((r) => r.length));
    const H = g.length === 1 ? x.r2 - x.r1 + 1 : g.length;
    const W = wide === 1 ? x.c2 - x.c1 + 1 : wide;
    const cols = this.cols;
    const list: Array<{ row: Row; col: SheetColumn; text: string }> = [];
    for (let i = 0; i < H; i++) {
      const row = this.rows[x.r1 + i];
      if (!row) break;
      for (let j = 0; j < W; j++) if (cols[x.c1 + j]) list.push({ row, col: cols[x.c1 + j], text: g[i % g.length][wide === 1 ? 0 : j] ?? "" });
    }
    this.a = { r: x.r1, c: x.c1 };
    this.b = { r: x.r1 + H - 1, c: x.c1 + W - 1 };
    this.clamp();
    return { skipped: this.set(list), dropped: Math.max(0, x.r1 + H - this.rows.length) };
  }

  /** Pull the corner down: the selected rows repeat to row `to`. */
  fill(to: number): number {
    const x = this.box();
    if (to <= x.r2) return 0;
    const n = x.r2 - x.r1 + 1;
    const cols = this.cols;
    const list: Array<{ row: Row; col: SheetColumn; text: string }> = [];
    for (let i = x.r2 + 1; i <= to && this.rows[i]; i++) {
      const src = this.rows[x.r1 + ((i - x.r1) % n)];
      for (let j = x.c1; j <= x.c2; j++) list.push({ row: this.rows[i], col: cols[j], text: this.valueOf(src, cols[j]) });
    }
    this.a = { r: x.r1, c: x.c1 };
    this.b = { r: to, c: x.c2 };
    this.clamp();
    return this.set(list);
  }

  clear(): number { return this.set([...this.cellsIn()].map((c) => ({ ...c, text: "" }))); }
  putBack() {
    // The stored value goes back as it is, without being read as typed text.
    const op: Change[] = [];
    for (const { row, col } of this.cellsIn()) {
      if (!this.isDirty(row, col)) continue;
      const to = row.was[col.key] ?? "";
      op.push({ row, key: col.key, from: row.cells[col.key], to });
      this.write(row, col.key, to);
    }
    if (op.length) { this.history.push(op); this.undone = []; }
  }

  showOnlyChanged(on: boolean) {
    this.only = on ? new Set(this.tally().changed.map((r) => r.id)) : null;
    this.arrange();
  }

  /** Forget every unsaved change. */
  discard() {
    for (const r of this.held.values()) { r.cells = { ...r.was }; r.refused = {}; r.clash = {}; r.rev++; }
    this.history = [];
    this.undone = [];
    this.only = null;
    const keep = new Set(this.page);
    for (const id of [...this.held.keys()]) if (!keep.has(id)) this.held.delete(id);
    this.arrange();
  }

  // ── Saving ───────────────────────────────────────────────────────────

  /** A row's changed cells, new and as opened. */
  changesOf(row: Row): { to: Record<string, string>; was: Record<string, string> } {
    const to: Record<string, string> = {};
    const was: Record<string, string> = {};
    for (const c of this.columns) if (this.isDirty(row, c)) { to[c.key] = row.cells[c.key]; was[c.key] = row.was[c.key] ?? ""; }
    return { to, was };
  }
  /** These cells are on file now. `sent` is what went, in case the cell was edited again meanwhile. */
  saved(row: Row, sent: Record<string, string>, shown: Record<string, string> = sent) {
    for (const [k, v] of Object.entries(sent)) {
      if (row.cells[k] === v) row.cells[k] = shown[k] ?? v;
      row.was[k] = shown[k] ?? v;
      delete row.refused[k];
      delete row.clash[k];
      row.done.add(k);
    }
    row.rev++;
    const gone = (ch: Change) => ch.row === row && ch.key in sent;
    this.history = this.history.map((op) => op.filter((ch) => !gone(ch))).filter((op) => op.length);
    this.undone = this.undone.map((op) => op.filter((ch) => !gone(ch))).filter((op) => op.length);
  }
  refuse(row: Row, keys: string[], why: string) {
    for (const k of keys) row.refused[k] = why;
    row.rev++;
  }
  clashed(row: Row, conflicts: Record<string, string>, by: string | null) {
    for (const [k, value] of Object.entries(conflicts)) row.clash[k] = { value, by };
    row.rev++;
  }
  resolve(row: Row, key: string, keep: "mine" | "theirs") {
    const c = row.clash[key];
    if (!c) return;
    row.was[key] = c.value;
    if (keep === "theirs") row.cells[key] = c.value;
    delete row.clash[key];
    delete row.refused[key];
    row.rev++;
  }
}

function copyKey(col: SheetColumn, v: string): string {
  return (col.options?.find((o) => o.value === v)?.label ?? v).toLowerCase();
}
