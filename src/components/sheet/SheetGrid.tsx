"use client";

/**
 * Sheet view of Leads, Clients and Tasks: the list as an Excel-like sheet — type,
 * paste, fill, then Save. Nothing is written until Save, and each row is then
 * saved through the record's own API (lib/sheet/save.ts), so every rule and
 * permission of the record's page applies.
 *
 * lib/sheet/model.ts holds the state and does the work; this draws it. Rows
 * redraw only when their own `rev` moves, and the selection is marked on the
 * cells directly, so dragging over the sheet stays quick.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { ChevronDown, Columns3, Keyboard, Lock, Maximize2, Minimize2, Redo2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { notify } from "@/components/ui/Toast";
import { numberKind, takes } from "@/lib/forms/numbers-only";
import { LOST_STAGE, rowColumn, showMoney, showValue, type SheetColumn, type SheetModule, type SheetOption, type SheetRow } from "@/lib/sheet/core";
import { SheetModel, type Row } from "@/lib/sheet/model";
import { saveRows } from "@/lib/sheet/save";
import { CLOSING, COMPLETING } from "@/lib/tasks/status-choices";
import { useFullPage } from "./SheetPage";
import { DateList, Float, OptionList, OptionMark, SheetMenu, type MenuItem } from "./SheetPopups";
import css from "./SheetGrid.module.css";

const ROWNUM = 46;
const NOUN: Record<SheetModule, [string, string]> = { leads: ["lead", "leads"], clients: ["client", "clients"], tasks: ["task", "tasks"], entries: ["entry", "entries"] };
const TITLE: Record<SheetModule, string> = { leads: "Leads", clients: "Clients", tasks: "Tasks", entries: "Business Entries" };
const cellId = (row: Row, col: SheetColumn) => `sheet-${row.id}-${col.key}`;
const isNum = (c: SheetColumn) => c.kind === "money" || c.kind === "number";
const inputModeOf = (c: SheetColumn | undefined) => (c?.kind === "phone" ? "tel" : c && isNum(c) ? "decimal" : undefined);
const plural = (n: number, [one, many]: [string, string]) => `${n} ${n === 1 ? one : many}`;

/** Unsaved work left by a step the page could not ask about (the Back button), by viewer and sheet. */
const leftBehind = new Map<string, SheetModel>();

type Edit = { row: Row; col: SheetColumn; text: string; first: string; typed: boolean; many: Row[] | null; hot: number };
type Drag =
  | { kind: "cells" } | { kind: "rows" }
  | { kind: "fill"; from: number; to: number }
  | { kind: "width"; key: string; x: number; w: number };

const Line = memo(function Line({ row, n, cols, model, today }: { row: Row; rev: number; n: number; cols: SheetColumn[]; model: SheetModel; today: string }) {
  let changed = false;
  let wrong = false;
  const cells = cols.map((col, j) => {
    const lock = model.lockOf(row, col);
    const v = model.valueOf(row, col);
    const dirty = model.isDirty(row, col);
    const bad = model.errorOf(row, col);
    const clash = !!row.clash[col.key];
    const pick = !lock && (!!col.options || col.kind === "date");
    const option = col.options?.find((o) => o.value === v);
    const late = model.isLate(row, col, today);
    const text = col.due && v === today ? "Today" : showValue(col, v);
    return (
      <td key={col.key} id={cellId(row, col)} role="gridcell" data-r={n} data-c={j}
        className={[j === 0 ? css.name : "", isNum(col) ? css.num : "", pick ? css.pick : ""].join(" ")}
        data-lock={lock ? "" : undefined} data-dirty={dirty ? "" : undefined} data-wrong={bad && !clash ? "" : undefined}
        data-clash={clash ? "" : undefined} data-done={row.done.has(col.key) && !dirty ? "" : undefined}
        aria-invalid={!!bad || clash || undefined} aria-readonly={!!lock || undefined}>
        <span className={`${css.text} ${late ? css.late : ""}`}><OptionMark col={col} option={option} />{text}</span>
        {pick && <span className={css.arrow} data-arrow="" aria-hidden><ChevronDown className="size-3.5" /></span>}
      </td>
    );
  });
  for (const c of model.columns) {
    changed ||= model.isDirty(row, c);
    wrong ||= !!row.clash[c.key] || !!model.errorOf(row, c);
  }
  return (
    <tr>
      <td className={css.rownum} data-n={n} data-row={wrong ? "wrong" : changed ? "changed" : undefined}><span className={css.text}>{n + 1}</span></td>
      {cells}
    </tr>
  );
});

export function SheetGrid({ module, columns, rows, pageKey, today, viewer, below = 0, keepsView = false, viewParam = "view" }: {
  module: SheetModule;
  columns: SheetColumn[];
  rows: SheetRow[];
  /** Which page of which filter this is: a new key replaces the rows, the same one refreshes them. */
  pageKey: string;
  today: string;
  viewer: string;
  /** Room to leave under the sheet, for the pager. */
  below?: number;
  /** Links to this page without `view=` stay on the sheet (the Leads page remembers the view). */
  keepsView?: boolean;
  /** The URL parameter that says "sheet" (Tasks keeps `view` for whose tasks, and uses `layout`). */
  viewParam?: string;
}) {
  const router = useRouter();
  const noun = NOUN[module];
  const stashKey = `${viewer}:${module}`;
  const [model] = useState(() => leftBehind.get(stashKey) ?? new SheetModel(columns, rows, pageKey));
  const [tick, bump] = useReducer((x: number) => x + 1, 0);
  const [edit, setEditState] = useState<Edit | null>(null);
  const [menu, setMenu] = useState<{ items: MenuItem[]; at: { x: number; y: number }; id: number } | null>(null);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [reviewing, setReviewing] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [picking, setPicking] = useState(false);
  const { full, setFull } = useFullPage();
  const [saving, setSaving] = useState<{ done: number; of: number } | null>(null);
  const [height, setHeight] = useState(520);

  const pane = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLTableSectionElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const drag = useRef<Drag | null>(null);
  const marked = useRef<Element[]>([]);
  const handle = useRef<HTMLElement | null>(null);
  /** Read by handlers that fire twice in one tick (a click that also blurs). */
  const editing = useRef<Edit | null>(null);
  const setEdit = useCallback((e: Edit | null) => { editing.current = e; setEditState(e); }, []);

  // `tick` stands for the model's state, which React cannot see.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cols = useMemo(() => model.cols, [model, model.columns, [...model.hidden].join()]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tally = useMemo(() => model.tally(), [model, tick]);
  const active = model.rows[model.a.r];
  const activeCol = cols[model.a.c];
  const dirty = tally.changed.length > 0;
  const widthOf = (c: SheetColumn) => widths[c.key] ?? c.width;
  const focus = () => pane.current?.focus({ preventScroll: true });
  const td = (r: number, c: number) => body.current?.rows[r]?.cells[c + 1] as HTMLTableCellElement | undefined;

  // ── Data in, layout, remembered choices ───────────────────────────────
  useLayoutEffect(() => { model.load(columns, rows, pageKey); bump(); }, [model, columns, rows, pageKey]);

  useEffect(() => {
    if (leftBehind.delete(stashKey) && model.tally().cells) notify.info("Your unsaved changes are still here.");
    return () => { if (model.tally().cells) leftBehind.set(stashKey, model); };
  }, [model, stashKey]);

  const store = `aina:sheet:${module}`;
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(store) ?? "{}") as { hidden?: string[]; widths?: Record<string, number> };
      model.hidden = new Set((saved.hidden ?? []).filter((k) => k !== "name"));
      if (saved.widths) setWidths(saved.widths);
      bump();
    } catch { /* The sheet opens with every column. */ }
  }, [model, store]);
  const remember = (w = widths) => {
    try { localStorage.setItem(store, JSON.stringify({ hidden: [...model.hidden], widths: w })); } catch { /* Kept for this visit only. */ }
  };

  // On the full page the sheet fills what the filters and pager leave (CSS).
  useLayoutEffect(() => {
    if (full) return;
    const fit = () => {
      const top = box.current?.getBoundingClientRect().top ?? 200;
      if (top > 0) setHeight(Math.max(360, window.innerHeight - top - 16 - below));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [below, full]);

  // ── Marking the selection ─────────────────────────────────────────────
  useLayoutEffect(() => {
    for (const el of marked.current) for (const a of ["data-in", "data-act", "data-on"]) el.removeAttribute(a);
    const list: Element[] = [];
    const mark = (el: Element | undefined | null, attr: string) => { if (el) { el.setAttribute(attr, ""); list.push(el); } };
    if (model.rows.length) {
      const x = model.box();
      const one = x.r1 === x.r2 && x.c1 === x.c2;
      const head = pane.current?.querySelectorAll("th");
      for (let i = x.r1; i <= x.r2; i++) {
        mark(body.current?.rows[i]?.cells[0], "data-on");
        if (!one) for (let j = x.c1; j <= x.c2; j++) mark(td(i, j), "data-in");
      }
      for (let j = x.c1; j <= x.c2; j++) mark(head?.[j + 1], "data-on");
      mark(td(model.a.r, model.a.c), "data-act");
      if (!handle.current) { handle.current = document.createElement("i"); handle.current.className = css.handle; handle.current.dataset.fill = ""; }
      td(x.r2, x.c2)?.appendChild(handle.current);
    } else handle.current?.remove();
    marked.current = list;
  });

  function reveal() {
    const p = pane.current;
    const cell = td(model.b.r, model.b.c);
    if (!p || !cell) return;
    const s = p.getBoundingClientRect();
    const t = cell.getBoundingClientRect();
    const left = s.left + ROWNUM + (cols[0] ? widthOf(cols[0]) : 0);
    if (t.top < s.top + 38) p.scrollTop -= s.top + 38 - t.top;
    else if (t.bottom > s.top + p.clientHeight) p.scrollTop += t.bottom - s.top - p.clientHeight + 2;
    if (model.b.c > 0) {
      if (t.left < left) p.scrollLeft -= left - t.left;
      else if (t.right > s.left + p.clientWidth) p.scrollLeft += t.right - s.left - p.clientWidth + 2;
    }
  }
  const show = () => { bump(); requestAnimationFrame(reveal); };
  const told = (skipped: number) => {
    if (skipped) notify.info(`${skipped} locked ${skipped === 1 ? "cell was" : "cells were"} left as ${skipped === 1 ? "it is" : "they are"}.`);
  };

  // ── Editing one cell ──────────────────────────────────────────────────
  function open(typed?: string, all = false) {
    if (!active || !activeCol || editing.current || saving) return;
    const x = model.box();
    const many = all ? model.rows.slice(x.r1, x.r2 + 1) : null;
    const lock = model.lockOf(active, activeCol);
    if (lock && !many) { notify.info(`${lock}.`); return; }
    const col = rowColumn(active, activeCol);
    if (!all) model.b = { ...model.a };
    const v = model.valueOf(active, activeCol);
    // A PAN on file is masked, so a new one is typed from nothing.
    const first = many || (activeCol.kind === "pan" && !model.isDirty(active, activeCol)) ? "" : activeCol.kind === "money" ? v : showValue(activeCol, v);
    const list = choices(col, "", v);
    setEdit({ row: active, col, text: typed ?? first, first, typed: typed !== undefined, many, hot: col.free || many ? -1 : typed ? 0 : list.findIndex((o) => o.value === v) });
    show();
  }

  function put(text: string) {
    const e = editing.current;
    if (!e) return;
    setEdit(null);
    focus();
    told(model.set((e.many ?? [e.row]).map((row) => ({ row, col: e.col, text }))));
    bump();
  }
  /** Close the editor. Text nobody touched writes nothing. */
  function close(keep: boolean, take = false) {
    const e = editing.current;
    if (!e) return true;
    const list = choices(e.col, e.typed ? e.text : "", e.many ? "" : model.valueOf(e.row, e.col));
    if (keep && e.col.options) {
      const exact = e.col.options.find((o) => o.label.toLowerCase() === e.text.trim().toLowerCase());
      const o = take && list[e.hot] ? list[e.hot] : e.typed && !exact && !e.col.free ? list[Math.max(0, e.hot)] : undefined;
      if (o) return choose(o);
    }
    if (keep && e.text !== e.first && !(e.many && !e.text)) { put(e.text); return true; }
    setEdit(null);
    focus();
    bump();
    return true;
  }
  function choose(o: SheetOption): boolean {
    if (o.blocked) { notify.warning(`${o.blocked}.`); return false; }
    put(o.value);
    return true;
  }

  useLayoutEffect(() => {
    const el = field.current;
    if (!edit || !el) return;
    el.focus({ preventScroll: true });
    if (edit.typed) el.setSelectionRange(el.value.length, el.value.length);
    else el.select();
    if (edit.col.kind === "long") el.scrollIntoView({ block: "nearest" });
    // Only when an editor opens, not on every key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit?.row, edit?.col]);

  function onFieldKey(e: React.KeyboardEvent) {
    const cur = editing.current;
    e.stopPropagation();
    if (!cur || e.nativeEvent.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); close(false); }
    else if (e.key === "Enter" && e.altKey && cur.col.kind === "long") {
      e.preventDefault();
      const el = field.current!;
      const at = el.selectionStart ?? cur.text.length;
      setEdit({ ...cur, text: `${cur.text.slice(0, at)}\n${cur.text.slice(el.selectionEnd ?? at)}`, typed: true });
      requestAnimationFrame(() => el.setSelectionRange(at + 1, at + 1));
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      if (!close(true, true)) return;
      if (e.key === "Tab") model.move(0, e.shiftKey ? -1 : 1);
      else if (!cur.many) model.move(e.shiftKey ? -1 : 1, 0);
      show();
    } else if (cur.col.options && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const n = choices(cur.col, cur.typed ? cur.text : "", cur.many ? "" : model.valueOf(cur.row, cur.col)).length;
      if (n) setEdit({ ...cur, hot: (cur.hot + (e.key === "ArrowDown" ? 1 : -1) + n + (cur.hot < 0 && e.key === "ArrowUp" ? 1 : 0)) % n });
    }
  }

  // ── Copy, paste, undo ─────────────────────────────────────────────────
  function paste(text: string) {
    if (!model.rows.length || !text || saving) return;
    const { skipped, dropped } = model.paste(text);
    if (dropped) notify.warning(`${dropped} pasted ${dropped === 1 ? "row did" : "rows did"} not fit below the last row.`);
    told(skipped);
    show();
  }
  function step(back: boolean) { if (saving) return; if (back) model.undo(); else model.redo(); show(); focus(); }
  function change(run: () => number | void) { if (saving) return; told(run() || 0); bump(); focus(); }

  // ── Menus and sorting ─────────────────────────────────────────────────
  function sortBy(key: string, dir: 1 | -1 | 0) {
    model.sort = dir ? { key, dir } : null;
    model.arrange();
    show();
    focus();
  }
  function sortItems(c: SheetColumn): MenuItem[] {
    const [up, down] = isNum(c) ? ["Smallest first", "Largest first"]
      : c.kind === "date" ? ["Earliest first", "Latest first"]
      : c.key === "stage" ? ["First stage first", "Last stage first"] : ["Sort A to Z", "Sort Z to A"];
    return [
      { label: up, run: () => sortBy(c.key, 1) },
      { label: down, run: () => sortBy(c.key, -1) },
      ...(model.sort ? [{ label: "Remove sorting", run: () => sortBy(c.key, 0) }] : []),
    ];
  }
  function hide(key: string, off: boolean) {
    if (off) model.hidden.add(key); else model.hidden.delete(key);
    model.a = { r: model.a.r, c: 0 };
    model.b = { ...model.a };
    remember();
    bump();
  }
  const openMenu = (items: MenuItem[], x: number, y: number) => setMenu({ items, at: { x, y }, id: Date.now() });

  function onContextMenu(e: React.MouseEvent) {
    if (editing.current || !active) return;
    e.preventDefault();
    const cell = (e.target as Element).closest<HTMLElement>("td[data-r]");
    if (cell) {
      const p = { r: Number(cell.dataset.r), c: Number(cell.dataset.c) };
      const x = model.box();
      if (p.r < x.r1 || p.r > x.r2 || p.c < x.c1 || p.c > x.c2) { model.a = p; model.b = { ...p }; bump(); }
    }
    const x = model.box();
    const row = model.rows[model.a.r];
    const col = cols[model.a.c];
    const lock = !!model.lockOf(row, col);
    const at = td(model.a.r, model.a.c)?.getBoundingClientRect();
    openMenu([
      { label: "Copy", keys: "Ctrl+C", run: () => { navigator.clipboard?.writeText(model.copy()).catch(() => notify.info("Press Ctrl+C to copy.")); } },
      { label: "Paste", keys: "Ctrl+V", run: () => { navigator.clipboard?.readText().then(paste).catch(() => notify.info("Press Ctrl+V to paste.")); } },
      { label: "Clear", keys: "Delete", off: lock, run: () => change(() => model.clear()) },
      { label: "Put old value back", off: ![...model.cellsIn()].some((c) => model.isDirty(c.row, c.col)), run: () => change(() => model.putBack()) },
      ...(x.r1 !== x.r2 && x.c1 === x.c2 ? [{ label: "Set all to the same value", off: !!col.lock, run: () => open(undefined, true) }] : []),
      null,
      { label: `Open ${noun[0]} in a new tab`, run: () => { window.open(row.href, "_blank", "noopener"); } },
      null,
      ...sortItems(col),
    ], cell ? e.clientX : at?.left ?? 0, cell ? e.clientY : at?.bottom ?? 0);
  }

  // ── Mouse ─────────────────────────────────────────────────────────────
  function onMouseDown(e: React.MouseEvent) {
    const t = e.target as Element;
    if (e.button !== 0 || t.closest("input,textarea")) return;
    const head = t.closest<HTMLElement>("th");
    const num = t.closest<HTMLElement>("td[data-n]");
    const cell = t.closest<HTMLElement>("td[data-r]");
    if (!head && !num && !cell) return;
    if (t.closest("button")) return;
    e.preventDefault();
    if (t.closest("[data-fill]")) { const x = model.box(); drag.current = { kind: "fill", from: x.r2, to: x.r2 }; return; }
    if (editing.current && !close(true)) return;
    focus();
    const R = model.rows.length - 1;
    const C = cols.length - 1;
    if (head) {
      const key = head.dataset.key;
      const c = cols.findIndex((x) => x.key === key);
      if (t.closest("[data-resize]") && key) { drag.current = { kind: "width", key, x: e.clientX, w: widthOf(cols[c]) }; return; }
      if (!key) { model.a = { r: 0, c: 0 }; model.b = { r: Math.max(0, R), c: C }; }
      else { model.a = e.shiftKey ? { r: 0, c: model.a.c } : { r: 0, c }; model.b = { r: Math.max(0, R), c }; }
      bump();
      return;
    }
    if (num) {
      const r = Number(num.dataset.n);
      model.a = e.shiftKey ? { r: model.a.r, c: 0 } : { r, c: 0 };
      model.b = { r, c: C };
      drag.current = { kind: "rows" };
      bump();
      return;
    }
    const p = { r: Number(cell!.dataset.r), c: Number(cell!.dataset.c) };
    if (e.shiftKey) model.b = p;
    else { model.a = p; model.b = { ...p }; }
    if (!e.shiftKey && cell!.querySelector("[data-arrow]") && e.clientX > cell!.getBoundingClientRect().right - 24) { bump(); openAt.current = true; return; }
    drag.current = { kind: "cells" };
    show();
  }
  // The arrow in a cell opens the cell just selected, once this render has it.
  const openAt = useRef(false);
  useEffect(() => { if (openAt.current) { openAt.current = false; open(); } });

  const onMove = (e: MouseEvent) => {
    const d = drag.current;
    if (!d) return;
    if (d.kind === "width") { setWidths((w) => ({ ...w, [d.key]: Math.max(70, Math.min(640, d.w + e.clientX - d.x)) })); return; }
    const at = document.elementFromPoint(e.clientX, e.clientY);
    if (!at || !pane.current?.contains(at)) return;
    if (d.kind === "rows") {
      const n = at.closest<HTMLElement>("td[data-n]")?.dataset.n ?? at.closest<HTMLElement>("td[data-r]")?.dataset.r;
      if (n !== undefined && Number(n) !== model.b.r) { model.b = { ...model.b, r: Number(n) }; bump(); }
      return;
    }
    const cell = at.closest<HTMLElement>("td[data-r]");
    if (!cell) return;
    const p = { r: Number(cell.dataset.r), c: Number(cell.dataset.c) };
    if (d.kind === "cells") { if (p.r !== model.b.r || p.c !== model.b.c) { model.b = p; show(); } return; }
    clearFill();
    d.to = Math.max(d.from, p.r);
    const x = model.box();
    for (let i = d.from + 1; i <= d.to; i++) for (let j = x.c1; j <= x.c2; j++) td(i, j)?.setAttribute("data-fill", "");
  };
  const clearFill = () => pane.current?.querySelectorAll("td[data-fill]").forEach((el) => el.removeAttribute("data-fill"));
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === "fill") { clearFill(); if (d.to > d.from) change(() => model.fill(d.to)); }
    if (d?.kind === "width") remember();
  };

  // ── Listeners that live on the page ───────────────────────────────────
  const live = useRef({ onMove, onUp, paste, close, dirty });
  useLayoutEffect(() => { live.current = { onMove, onUp, paste, close, dirty }; });
  useEffect(() => {
    const move = (e: MouseEvent) => live.current.onMove(e);
    const up = () => live.current.onUp();
    const copy = (e: ClipboardEvent) => {
      if (editing.current || document.activeElement !== pane.current || !model.rows.length) return;
      e.preventDefault();
      e.clipboardData?.setData("text/plain", model.copy());
    };
    const pasted = (e: ClipboardEvent) => {
      if (editing.current || document.activeElement !== pane.current) return;
      e.preventDefault();
      live.current.paste(e.clipboardData?.getData("text/plain") ?? "");
    };
    const away = (e: MouseEvent) => {
      const t = e.target as Element;
      if (editing.current && !pane.current?.contains(t) && !t.closest?.("[data-sheet-float]")) live.current.close(true);
    };
    const unload = (e: BeforeUnloadEvent) => { if (live.current.dirty) { e.preventDefault(); e.returnValue = ""; } };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
    document.addEventListener("copy", copy);
    document.addEventListener("paste", pasted);
    document.addEventListener("mousedown", away);
    window.addEventListener("beforeunload", unload);
    return () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      document.removeEventListener("copy", copy);
      document.removeEventListener("paste", pasted);
      document.removeEventListener("mousedown", away);
      window.removeEventListener("beforeunload", unload);
    };
  }, [model]);

  // A link that leaves the sheet asks first. Paging and filters keep unsaved work.
  useEffect(() => {
    const click = (e: MouseEvent) => {
      if (!live.current.dirty || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      // The sidebar's rows are not anchors: they carry data-href and push the route.
      const a = (e.target as Element).closest?.<HTMLElement>("a[href], button, [role=link][data-href]");
      const href = a?.getAttribute("href") ?? a?.dataset.href;
      if (!a || !href || (a.getAttribute("target") ?? "_self") !== "_self" || a.hasAttribute("download")) return;
      const to = new URL(href, window.location.href);
      if (!/^https?:$/.test(to.protocol)) return;
      const view = to.searchParams.get(viewParam);
      if (to.origin === window.location.origin && to.pathname === window.location.pathname && (view === "sheet" || (!view && keepsView))) return;
      e.preventDefault();
      e.stopPropagation();
      const n = model.tally().cells;
      void confirmDialog({
        title: "Leave without saving?",
        message: `${plural(n, ["change", "changes"])} in this sheet will be lost.`,
        confirmLabel: "Leave", cancelLabel: "Keep editing", tone: "danger",
      }).then((ok) => {
        if (!ok) return;
        model.discard();
        live.current.dirty = false;
        if (to.origin === window.location.origin) router.push(to.pathname + to.search + to.hash);
        else window.location.assign(to.href);
      });
    };
    document.addEventListener("click", click, true);
    return () => document.removeEventListener("click", click, true);
  }, [model, router, keepsView, viewParam]);

  // ── Keys ──────────────────────────────────────────────────────────────
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.target !== pane.current || editing.current) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key;
    const low = k.toLowerCase();
    const stop = () => e.preventDefault();
    if (ctrl && low === "z") { stop(); step(!e.shiftKey); return; }
    if (ctrl && low === "y") { stop(); step(false); return; }
    if (ctrl && low === "s") { stop(); if (dirty && !saving) setReviewing(true); return; }
    if (!model.rows.length) return;
    if (ctrl && low === "a") { stop(); model.a = { r: 0, c: 0 }; model.b = { r: model.rows.length - 1, c: cols.length - 1 }; bump(); return; }
    const arrows: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1], PageDown: [12, 0], PageUp: [-12, 0], Home: [0, -999], End: [0, 999] };
    if (arrows[k]) { stop(); const by = ctrl ? 999 : 1; model.move(arrows[k][0] * by, arrows[k][1] * by, e.shiftKey); show(); return; }
    if (k === "Tab") {
      // At the last column Tab moves on to the page, so nobody is trapped here.
      if (e.shiftKey ? model.a.c > 0 : model.a.c < cols.length - 1) { stop(); model.move(0, e.shiftKey ? -1 : 1); show(); }
      return;
    }
    if (k === "Enter" || k === "F2") { stop(); open(); return; }
    if (k === "Delete" || k === "Backspace") { stop(); change(() => model.clear()); return; }
    if (k.length === 1 && !ctrl && !e.altKey) {
      stop();
      const numbers = numberKind({ type: "text", inputMode: inputModeOf(activeCol) ?? "" });
      if (!numbers || takes(numbers, k)) open(k);
    }
  }

  // ── Fixing and saving ─────────────────────────────────────────────────
  function nextProblem() {
    const at = tally.wrong
      .map(({ row, col }) => ({ r: model.rows.indexOf(row), c: cols.indexOf(col) }))
      .filter((p) => p.r >= 0 && p.c >= 0)
      .sort((p, q) => p.r - q.r || p.c - q.c);
    if (!at.length) {
      // On another page, or in a hidden column: bring them here.
      for (const { col } of tally.wrong) model.hidden.delete(col.key);
      model.showOnlyChanged(true);
      show();
      focus();
      return;
    }
    const { r, c } = model.a;
    model.a = at.find((p) => p.r > r || (p.r === r && p.c > c)) ?? at[0];
    model.b = { ...model.a };
    show();
    focus();
  }

  async function save(good: Row[]) {
    setReviewing(false);
    setSaving({ done: 0, of: good.length });
    for (const r of model.rows) if (r.done.size) { r.done.clear(); r.rev++; }
    const got = await saveRows(model, module, good, (done) => setSaving({ done, of: good.length }));
    setSaving(null);
    if (model.only) model.showOnlyChanged(false);
    const bad = got.clash + got.refused;
    if (got.saved + got.approval) notify.success(`Saved ${plural(got.saved + got.approval, noun)}.`);
    if (got.approval) notify.info(`${plural(got.approval, noun)} sent for approval. Each completes once signed off.`);
    if (got.clash) notify.warning(`${plural(got.clash, noun)} ${got.clash === 1 ? "was" : "were"} changed by someone else too. Choose which value to keep.`);
    if (got.refused) notify.error(`${plural(got.refused, noun)} could not be saved. The red cells say why.`);
    if (got.failed) notify.error(`${plural(got.failed, noun)} could not be saved just now. Press Save to try again.`);
    if (got.signed_out) notify.error("You have been signed out. Sign in from another tab, then press Save again.");
    if (bad) {
      // Go to what this save turned up, not to a mistake that was there before.
      // By key: the columns may have been re-read while the rows were saving.
      const first = good.flatMap((row) => [...Object.keys(row.clash), ...Object.keys(row.refused)].map((key) => ({ r: model.rows.indexOf(row), c: model.cols.findIndex((c) => c.key === key) })))
        .find((p) => p.r >= 0 && p.c >= 0);
      if (first) { model.a = first; model.b = { ...first }; }
    }
    show();
    focus();
    if (got.saved || got.approval || bad) router.refresh();
  }

  async function cancel() {
    const ok = await confirmDialog({ title: `Discard ${plural(tally.cells, ["change", "changes"])}?`, confirmLabel: "Discard", cancelLabel: "Keep editing", tone: "danger" });
    if (ok) { model.discard(); bump(); }
    focus();
  }

  // ── What the footer says ──────────────────────────────────────────────
  const x = model.box();
  const one = x.r1 === x.r2 && x.c1 === x.c2;
  const lock = active && activeCol ? model.lockOf(active, activeCol) : "";
  const before = !!active && !!activeCol && one && !lock && model.isDirty(active, activeCol);
  const stats = (() => {
    if (one || !model.rows.length) return null;
    let filled = 0;
    const nums: number[] = [];
    for (const { row, col } of model.cellsIn(x)) {
      const v = model.valueOf(row, col);
      if (!v) continue;
      filled++;
      if (isNum(col) && !Number.isNaN(Number(v))) nums.push(Number(v));
    }
    const sum = nums.reduce((p, q) => p + q, 0);
    const f = (n: number) => (cols[x.c1]?.kind === "money" ? showMoney(String(Math.round(n))) : Math.round(n).toLocaleString("en-IN"));
    return { filled, sum: nums.length ? f(sum) : null, avg: nums.length ? f(sum / nums.length) : null };
  })();

  const problem = active && activeCol && !edit && !saving ? model.errorOf(active, activeCol) : "";
  const clash = active && activeCol && !edit && !saving ? active.clash[activeCol.key] : undefined;
  const at = active && activeCol && typeof document !== "undefined" ? document.getElementById(cellId(active, activeCol)) : null;
  const editCell = edit ? document.getElementById(cellId(edit.row, edit.col)) : null;
  const total = ROWNUM + cols.reduce((s, c) => s + widthOf(c), 0);
  const current = edit && !edit.many ? model.valueOf(edit.row, edit.col) : "";

  return (
    <>
      <p className="card-surface p-4 text-sm md:hidden">Sheet view opens on a computer. On a phone, use List.</p>
      <div className={`hidden space-y-2 md:block ${css.area}`}>
        <div className="flex items-center justify-end gap-1.5">
          {full && <h2 className="mr-auto text-base font-semibold">{TITLE[module]}</h2>}
          <Button size="sm" onClick={() => step(true)} disabled={!model.canUndo || !!saving}><Undo2 className="size-3.5" /> Undo</Button>
          <Button size="sm" onClick={() => step(false)} disabled={!model.canRedo || !!saving}><Redo2 className="size-3.5" /> Redo</Button>
          <ColumnPicker open={picking} setOpen={setPicking} columns={model.columns.slice(1)} hidden={model.hidden} onToggle={hide} />
          <Button size="sm" onClick={() => setFull(!full)}>
            {full ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />} {full ? "Exit full page" : "Full page"}
          </Button>
          <Button size="sm" aria-label="Shortcuts" title="Shortcuts" onClick={() => setShortcuts(true)}><Keyboard className="size-3.5" /></Button>
        </div>

        <div ref={box} className={css.sheet} style={full ? undefined : { height }} aria-busy={!!saving}>
          <div ref={pane} data-sheet-scroll="" className={css.scroll} tabIndex={0} role="grid"
            aria-label={`${TITLE[module]} sheet`} aria-rowcount={model.rows.length + 1} aria-colcount={cols.length + 1}
            aria-activedescendant={active && activeCol ? cellId(active, activeCol) : undefined}
            onMouseDown={onMouseDown} onContextMenu={onContextMenu} onKeyDown={onKeyDown}
            onDoubleClick={(e) => { if ((e.target as Element).closest("td[data-r]") && !(e.target as Element).closest("[data-fill]")) open(); }}>
            {model.rows.length === 0 ? (
              <p className="grid h-full place-items-center text-sm text-muted-foreground">Nothing matches these filters.</p>
            ) : (
              <table className={`table-raw ${css.grid}`} style={{ width: total }} role="presentation">
                <colgroup><col style={{ width: ROWNUM }} />{cols.map((c) => <col key={c.key} style={{ width: widthOf(c) }} />)}</colgroup>
                <thead>
                  <tr role="row">
                    <th className={css.rownum} title="Select all" />
                    {cols.map((c, j) => (
                      <th key={c.key} data-key={c.key} title={c.lock ? `${c.title}. ${c.lock}` : c.title} role="columnheader"
                        className={[j === 0 ? css.name : "", isNum(c) ? css.num : ""].join(" ")}
                        aria-sort={model.sort?.key === c.key ? (model.sort.dir > 0 ? "ascending" : "descending") : undefined}>
                        <span className={css.headText}>
                          {c.lock && <Lock className="size-3 shrink-0" aria-label="Locked" />}
                          {c.title}{model.sort?.key === c.key ? (model.sort.dir > 0 ? " ↑" : " ↓") : ""}
                        </span>
                        <button type="button" tabIndex={-1} className={css.headMenu} aria-label={`${c.title} menu`}
                          onClick={(e) => {
                            const r = e.currentTarget.getBoundingClientRect();
                            if (!close(true)) return;
                            openMenu([...sortItems(c), null, { label: "Hide column", off: j === 0, run: () => hide(c.key, true) }], r.left, r.bottom);
                          }}><ChevronDown className="size-3.5" /></button>
                        <i className={css.resize} data-resize="" />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody ref={body}>
                  {model.rows.map((row, n) => <Line key={row.id} row={row} rev={row.rev} n={n} cols={cols} model={model} today={today} />)}
                </tbody>
              </table>
            )}
          </div>

          <div className={css.foot} data-on={dirty ? "" : undefined}>
            {saving ? <span role="status">Saving {saving.done} of {saving.of}…</span> : (
              <>
                {dirty && <span><strong className="font-semibold">{plural(tally.cells, ["change", "changes"])}</strong> in {plural(tally.changed.length, noun)}</span>}
                {(dirty || model.only) && (
                  <Button size="sm" aria-pressed={!!model.only} onClick={() => { model.showOnlyChanged(!model.only); show(); focus(); }}>{model.only ? "Show all rows" : "Show only these"}</Button>
                )}
                {tally.wrong.length > 0 && <button type="button" className="font-medium text-destructive hover:underline" onClick={nextProblem}>{tally.wrong.length} to fix</button>}
                <span className="text-muted-foreground" aria-live="polite">{lock ? lock : before ? `Before: ${showValue(activeCol, active.was[activeCol.key] ?? "") || "blank"}` : ""}</span>
                {before && <button type="button" className="font-medium text-primary hover:underline" onClick={() => change(() => model.putBack())}>Put back</button>}
              </>
            )}
            <span className={css.stats}>
              {stats && <><span>Count <b>{stats.filled}</b></span>{stats.sum && <><span>Sum <b>{stats.sum}</b></span><span>Average <b>{stats.avg}</b></span></>}</>}
            </span>
            {!saving && x.r1 !== x.r2 && x.c1 === x.c2 && activeCol && !activeCol.lock && (
              <Button size="sm" onClick={() => { model.a = { r: x.r1, c: x.c1 }; model.b = { r: x.r2, c: x.c1 }; open(undefined, true); }}>Set all {x.r2 - x.r1 + 1} cells</Button>
            )}
            {dirty && !saving && (
              <>
                <Button size="sm" onClick={cancel}>Cancel</Button>
                <Button size="sm" variant="primary" onClick={() => { if (close(true)) setReviewing(true); }}>Save</Button>
              </>
            )}
          </div>
        </div>
      </div>

      {edit && editCell && createPortal(
        edit.col.kind === "long" ? (
          <textarea ref={field} className={css.editor} aria-label={edit.col.title} value={edit.text} placeholder={edit.many ? "Same for all" : undefined}
            onChange={(e) => setEdit({ ...edit, text: e.target.value, typed: true })} onKeyDown={onFieldKey} />
        ) : (
          <input ref={field} className={css.editor} aria-label={edit.col.title} inputMode={inputModeOf(edit.col)} value={edit.text} autoComplete="off" spellCheck={false}
            placeholder={edit.many ? "Same for all" : edit.col.kind === "pan" ? "Type the new PAN" : undefined}
            onChange={(e) => setEdit({ ...edit, text: e.target.value, typed: true, hot: edit.col.free || !e.target.value ? -1 : 0 })} onKeyDown={onFieldKey} />
        ), editCell)}
      {edit && editCell && edit.col.options && (
        <OptionList col={edit.col} options={choices(edit.col, edit.typed ? edit.text : "", current)} current={current} hot={edit.hot} anchor={editCell} onPick={choose} />
      )}
      {edit && editCell && edit.col.kind === "date" && (
        <DateList value={current} today={today} anchor={editCell} label={edit.col.title} onPick={put} />
      )}

      {clash && at && active && activeCol ? (
        <Float anchor={at} className={css.note} data-clash="">
          <p className="mb-2">{clash.by ? <b>{clash.by}</b> : "Someone"} changed this to <b>{showValue(activeCol, clash.value) || "blank"}</b> while you were editing.</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => { model.resolve(active, activeCol.key, "theirs"); bump(); focus(); }}>Use theirs</Button>
            <Button size="sm" onClick={() => { model.resolve(active, activeCol.key, "mine"); bump(); focus(); }}>Keep mine</Button>
          </div>
        </Float>
      ) : problem && at ? <Float anchor={at} className={css.note} data-wrong="" role="status">{problem}</Float> : null}

      {menu && <SheetMenu key={menu.id} items={menu.items} at={menu.at} onClose={(back) => { setMenu(null); if (back) focus(); }} />}
      {reviewing && <Review model={model} module={module} onClose={() => { setReviewing(false); focus(); }} onSave={save} />}
      <Dialog open={shortcuts} onOpenChange={setShortcuts}>
        <DialogContent className="max-w-md" aria-describedby={undefined} onCloseAutoFocus={(e) => { e.preventDefault(); focus(); }}>
          <DialogTitle>Shortcuts</DialogTitle>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            {SHORTCUTS.map(([k, t]) => <div key={k} className="contents"><dt className="font-medium">{k}</dt><dd className="text-muted-foreground">{t}</dd></div>)}
          </dl>
        </DialogContent>
      </Dialog>
    </>
  );
}

const SHORTCUTS = [
  ["Enter", "Edit the cell, then go down"],
  ["Tab", "Go to the next cell"],
  ["Shift + arrows", "Select more cells"],
  ["Ctrl + C, Ctrl + V", "Copy and paste, also with Excel"],
  ["Ctrl + Z, Ctrl + Y", "Undo and redo"],
  ["Alt + Enter", "New line in Notes"],
  ["Delete", "Clear the cells"],
  ["Ctrl + S", "Save"],
  ["Esc", "Leave the cell unchanged"],
] as const;

/** The choices that match what is typed. A retired one shows only on the record that holds it. */
function choices(col: SheetColumn, typed: string, current: string): SheetOption[] {
  const q = typed.trim().toLowerCase();
  const held = col.options?.find((o) => o.retired && o.value === current)?.label;
  // An older name for the same choice reads the same: show it once.
  return (col.options ?? []).filter((o) => (o.retired ? o.value === current : o.label !== held) && o.label.toLowerCase().includes(q));
}

function ColumnPicker({ open, setOpen, columns, hidden, onToggle }: {
  open: boolean; setOpen: (v: boolean) => void; columns: SheetColumn[]; hidden: Set<string>; onToggle: (key: string, off: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open, setOpen]);
  return (
    <div ref={ref} className="relative" onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}><Columns3 className="size-3.5" /> Columns</Button>
      {open && (
        <div className="absolute right-0 top-full z-30 mt-1 max-h-80 w-56 overflow-auto rounded-lg border border-border bg-popover p-1.5 shadow-lg">
          {columns.map((c) => (
            <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-secondary">
              <input type="checkbox" checked={!hidden.has(c.key)} onChange={(e) => onToggle(c.key, !e.target.checked)} /> {c.title}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/** What will be saved, what will not and why, and what saving sets off. */
function Review({ model, module, onClose, onSave }: { model: SheetModel; module: SheetModule; onClose: () => void; onSave: (rows: Row[]) => void }) {
  const noun = NOUN[module];
  const { changed } = model.tally();
  const good = changed.filter((r) => model.canSave(r));
  const bad = changed.length - good.length;
  const by = new Map<string, number>();
  const lines: Array<{ id: string; name: string; title: string; from: string; to: string }> = [];
  for (const row of good) for (const col of model.columns) {
    if (!model.isDirty(row, col)) continue;
    by.set(col.title, (by.get(col.title) ?? 0) + 1);
    lines.push({ id: `${row.id}${col.key}`, name: row.was.name, title: col.title, from: showValue(col, row.was[col.key] ?? "") || "blank", to: showValue(col, row.cells[col.key]) || "blank" });
  }
  const count = (key: string, value?: string) => good.filter((r) => r.cells[key] !== r.was[key] && (!value || r.cells[key] === value)).length;
  const notes: string[] = [];
  if (module === "leads") {
    const moved = count("stage");
    const lost = count("stage", LOST_STAGE);
    if (moved) notes.push(`${plural(moved, noun)} will change stage. The same tasks and messages start as when a card is moved on the board.`);
    if (lost) notes.push(`${plural(lost, noun)} will be marked Lost.`);
  } else if (module === "tasks") {
    const moved = good.filter((r) => r.cells.status !== r.was.status);
    const done = moved.filter((r) => COMPLETING.has(r.cells.status)).length;
    const closed = moved.filter((r) => CLOSING.has(r.cells.status)).length;
    if (done) notes.push(`${plural(done, noun)} will be completed. A draft Business Entry booked by a task is confirmed, and a task that needs approval is sent for it.`);
    if (closed) notes.push(`${plural(closed, noun)} will be closed as not done. A Business Entry booked by a task is cancelled.`);
  } else if (module === "entries") {
    const COUNTED = ["confirmed", "emailed"];
    const moved = good.filter((r) => r.cells.status !== r.was.status);
    const counts = moved.filter((r) => COUNTED.includes(r.cells.status) && !COUNTED.includes(r.was.status)).length;
    const stops = moved.filter((r) => !COUNTED.includes(r.cells.status) && COUNTED.includes(r.was.status)).length;
    if (counts) notes.push(`${plural(counts, noun)} will count as business, and ${counts === 1 ? "its" : "their"} SIPs join the SIP book.`);
    if (stops) notes.push(`${plural(stops, noun)} will stop counting as business.`);
  } else {
    const rm = count("rmId");
    const off = count("status", "inactive");
    if (rm) notes.push(`${plural(rm, noun)} will get a new relationship manager. Anyone in a family moves with the whole family.`);
    if (off) notes.push(`${plural(off, noun)} will become Inactive, and their SIPs will be marked stopped.`);
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-xl" onCloseAutoFocus={(e) => e.preventDefault()}>
        <DialogTitle>{good.length ? `Save ${plural(good.length, noun)}?` : "Nothing can be saved yet"}</DialogTitle>
        <DialogDescription className="sr-only">The changes that will be saved.</DialogDescription>
        {by.size > 0 && (
          <ul className="mt-3 divide-y divide-border rounded-lg border border-border text-sm">
            {[...by].map(([t, n]) => <li key={t} className="flex justify-between gap-4 px-3 py-2"><span>{t}</span><b className="font-semibold tabular-nums">{plural(n, noun)}</b></li>)}
          </ul>
        )}
        {notes.map((t) => <p key={t} className="mt-3 rounded-lg border border-warning/50 bg-warning/5 px-3 py-2 text-sm">{t}</p>)}
        {bad > 0 && <p className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">{plural(bad, noun)} {bad === 1 ? "needs" : "need"} fixing and will stay unsaved. The marked cells say what to fix.</p>}
        {lines.length > 0 && (
          <details className="mt-3 text-sm" open={lines.length < 9}>
            <summary className="cursor-pointer font-medium">See every change</summary>
            <div className="mt-2 max-h-52 space-y-1 overflow-auto">
              {lines.slice(0, 300).map((l) => <div key={l.id}><b className="font-semibold">{l.name}</b> · {l.title}: <s className="text-muted-foreground">{l.from}</s> → {l.to}</div>)}
              {lines.length > 300 && <div className="text-muted-foreground">and {lines.length - 300} more</div>}
            </div>
          </details>
        )}
        <DialogFooter>
          <Button onClick={onClose}>Go back</Button>
          {good.length > 0 && <Button variant="primary" onClick={() => onSave(good)}>Save {plural(good.length, noun)}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
