"use client";

/** Sheet view — the small things that open over the grid: choices, calendar, menus, notes. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { CalendarMonth } from "@/components/ui/CalendarMonth";
import type { StageTone } from "@/lib/leads/stages";
import { addDays, type SheetColumn, type SheetOption } from "@/lib/sheet/core";
import css from "./SheetGrid.module.css";

const GAP = 4;

/** The boards' stage colours (TONE_STYLES in LeadsKanban), as dots. */
const DOTS: Record<StageTone, string> = {
  blue: "bg-blue-500", cyan: "bg-cyan-500", amber: "bg-amber-500", purple: "bg-purple-500", teal: "bg-teal-500",
  indigo: "bg-indigo-500", emerald: "bg-emerald-500", rose: "bg-rose-500", slate: "bg-slate-400",
};

/** Fixed to the page, under its cell — or above it, where there is no room. Follows the grid as it scrolls. */
export function Float({ anchor, at, className, children, minWidth, ...rest }: {
  anchor?: HTMLElement | null;
  at?: { x: number; y: number };
  className?: string;
  children: ReactNode;
  minWidth?: boolean;
  "data-wrong"?: "";
  "data-clash"?: "";
  role?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      if (!el) return;
      const t = anchor?.getBoundingClientRect() ?? { left: at?.x ?? 0, top: at?.y ?? 0, bottom: at?.y ?? 0, width: 0 };
      // Hidden while its cell is scrolled out of the sheet.
      const pane = anchor?.closest("[data-sheet-scroll]")?.getBoundingClientRect();
      el.style.visibility = pane && (t.bottom < pane.top + 40 || t.top > pane.bottom) ? "hidden" : "";
      if (minWidth) el.style.minWidth = `${t.width}px`;
      const { offsetWidth: w, offsetHeight: h } = el;
      el.style.left = `${Math.max(8, Math.min(t.left, window.innerWidth - w - 8))}px`;
      el.style.top = `${t.bottom + h + 8 > window.innerHeight ? Math.max(8, t.top - h - GAP) : t.bottom + GAP}px`;
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  });
  return createPortal(
    <div ref={ref} data-sheet-float="" className={`${css.float} ${className ?? ""}`} {...rest}>{children}</div>,
    document.body,
  );
}

export function initials(name: string): string {
  const p = name.replace(/\s*\([^)]*\)\s*$/, "").trim().split(/\s+/).filter(Boolean);
  return p.length ? (p[0][0] + (p[1]?.[0] ?? "")).toUpperCase() : "?";
}

/** The dot or initials in front of a choice. */
export function OptionMark({ col, option }: { col: SheetColumn; option: SheetOption | undefined }) {
  if (!option) return null;
  if (col.person) return <span className={css.person} aria-hidden>{initials(option.label)}</span>;
  if (option.dot) return <span className={`${css.dot} ${DOTS[option.dot]}`} aria-hidden />;
  return null;
}

export function OptionList({ col, options, current, hot, anchor, onPick }: {
  col: SheetColumn; options: SheetOption[]; current: string; hot: number; anchor: HTMLElement; onPick: (o: SheetOption) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector("[data-hot]")?.scrollIntoView({ block: "nearest" }); }, [hot, options.length]);
  if (!options.length && col.free) return null;
  return (
    <Float anchor={anchor} minWidth>
      <div ref={box} role="listbox" aria-label={col.title} onMouseDown={(e) => e.preventDefault()}>
        {options.length === 0 && <div className="px-2.5 py-1.5 text-muted-foreground">No match</div>}
        {options.map((o, i) => (
          <div key={o.value} role="option" aria-selected={o.value === current} title={o.blocked} className={css.option}
            data-hot={i === hot ? "" : undefined} data-blocked={o.blocked ? "" : undefined} onClick={() => onPick(o)}>
            <OptionMark col={col} option={o} />
            <span>{o.label}</span>
            {o.value === current && <Check className="ml-auto size-4 pl-0 text-primary" aria-hidden />}
          </div>
        ))}
      </div>
    </Float>
  );
}

export function DateList({ value, today, anchor, label, onPick }: {
  value: string; today: string; anchor: HTMLElement; label: string; onPick: (iso: string) => void;
}) {
  const start = new Date(`${/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : today}T00:00:00`);
  const [view, setView] = useState(start);
  const [focus, setFocus] = useState(start);
  const iso = (d: Date) => d.toLocaleDateString("en-CA");
  const quick = [["Today", today], ["Tomorrow", addDays(today, 1)], ["+7 days", addDays(today, 7)], ["Clear", ""]] as const;
  return (
    <Float anchor={anchor} className={css.calendar}>
      {/* Keep the caret in the cell, except for the month and year lists, which need the click. */}
      <div onMouseDown={(e) => { if (!(e.target as HTMLElement).closest("select")) e.preventDefault(); }}>
        <div className="mb-2 flex gap-1.5">
          {quick.map(([t, v]) => (
            <button key={t} type="button" onClick={() => onPick(v)} className="h-8 flex-auto whitespace-nowrap rounded-md border border-border px-1.5 text-xs hover:border-primary hover:bg-secondary">{t}</button>
          ))}
        </div>
        <CalendarMonth view={view} onViewChange={setView} selected={value} onPick={(d) => onPick(iso(d))} focusDay={focus} onFocusDayChange={setFocus} label={label} />
      </div>
    </Float>
  );
}

export type MenuItem = { label: string; run: () => void; off?: boolean; keys?: string } | null;

export function SheetMenu({ items, at, onClose }: { items: MenuItem[]; at: { x: number; y: number }; onClose: (refocus: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(false); };
    const scroll = () => onClose(true);
    window.addEventListener("mousedown", away, true);
    window.addEventListener("wheel", scroll, { passive: true });
    return () => { window.removeEventListener("mousedown", away, true); window.removeEventListener("wheel", scroll); };
    // Opened once per menu: the grid gives each one its own key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function onKey(e: React.KeyboardEvent) {
    const list = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); onClose(true); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus(); }
  }
  return (
    <Float at={at} className={css.menu}>
      <div ref={ref} role="menu" onKeyDown={onKey}>
        {items.map((it, i) => it === null ? <hr key={i} /> : (
          <button key={it.label} type="button" role="menuitem" disabled={it.off} onClick={() => { onClose(true); it.run(); }}>
            <span>{it.label}</span>{it.keys && <kbd>{it.keys}</kbd>}
          </button>
        ))}
      </div>
    </Float>
  );
}
