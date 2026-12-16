"use client";

/**
 * Related List on the client page (We Care; flag clientRelatedList) — every
 * kind of record about the client with its count, Zoho style. A line links
 * to its folding card (`#rp-<key>`, ClientRelatedPanels), which opens and
 * scrolls into view; InvestorDetailTabs switches to the Overview tab first.
 *
 * Design B1 (2026-12-16) added: a "Find a list" box, a red marker for late
 * work, empty lists folded into one line, the line of the card on screen
 * highlighted while scrolling, and "Arrange" — reorder or hide lists, kept
 * per person in this browser and applied to the cards too.
 *
 * From `lg` it is a sticky column beside the tabs; below that, one
 * "Related list" button that folds the same lines open.
 */
import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Eye, EyeOff, ListTree, Search, SlidersHorizontal } from "lucide-react";
import type { RelatedItem } from "@/lib/investors/related-counts";
import { arrangeItems, type Arrangement } from "@/lib/investors/related-arrange";


const GROUPS: RelatedItem["group"][] = ["Work", "Money", "Profile", "Contact"];
const EVT = "client-related-arrange";


/**
 * The viewer's order and hidden lists, shared by the side list and the cards
 * (a window event keeps the two in step without a context provider).
 */
export function useRelatedArrangement(userId: string) {
  const key = `client-related:${userId}`;
  const [arr, setArr] = useState<Arrangement>({ order: [], hidden: [] });
  useEffect(() => {
    const read = () => {
      try {
        const raw = window.localStorage.getItem(key);
        const v = raw ? (JSON.parse(raw) as Partial<Arrangement>) : {};
        setArr({ order: Array.isArray(v.order) ? v.order : [], hidden: Array.isArray(v.hidden) ? v.hidden : [] });
      } catch {
        setArr({ order: [], hidden: [] });
      }
    };
    read();
    window.addEventListener(EVT, read);
    return () => window.removeEventListener(EVT, read);
  }, [key]);
  const save = (next: Arrangement) => {
    try { window.localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode */ }
    window.dispatchEvent(new Event(EVT));
  };
  return { arr, save };
}

function Count({ item }: { item: RelatedItem }) {
  return (
    <span className="ml-2 flex shrink-0 items-center gap-1">
      {!!item.alert && (
        <span className="rounded-full bg-destructive/10 px-1.5 py-px text-2xs font-semibold text-destructive">{item.alert} late</span>
      )}
      <span
        className={`rounded-full px-2 py-px text-2xs font-semibold tabular-nums ${
          item.count ? "bg-primary/10 text-primary" : "bg-secondary text-muted-foreground"
        }`}
      >
        {item.count}
      </span>
    </span>
  );
}

function Lines({ items, active, onPick }: { items: RelatedItem[]; active: string | null; onPick?: () => void }) {
  const [q, setQ] = useState("");
  const [showEmpty, setShowEmpty] = useState(false);
  const needle = q.trim().toLowerCase();
  const shown = needle ? items.filter((i) => i.label.toLowerCase().includes(needle)) : items;
  const filled = shown.filter((i) => i.count > 0);
  const empty = shown.filter((i) => i.count === 0);
  const cls = "flex items-center justify-between rounded-md px-2 py-1.5 text-sm transition-colors";

  const line = (i: RelatedItem) => (
    <li key={i.key}>
      <a
        href={`#rp-${i.key}`}
        onClick={() => onPick?.()}
        aria-current={active === i.key ? "location" : undefined}
        className={`${cls} ${
          active === i.key
            ? "bg-primary/10 font-semibold text-primary"
            : i.count ? "text-foreground hover:bg-secondary" : "text-muted-foreground hover:bg-secondary"
        }`}
      >
        <span className="truncate">{i.label}</span>
        <Count item={i} />
      </a>
    </li>
  );

  return (
    <div className="space-y-3">
      <label className="relative block px-1">
        <span className="sr-only">Find a list</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Find a list"
          className="h-8 w-full rounded-md border bg-background pl-7 pr-2 text-sm"
        />
      </label>
      {GROUPS.map((g) => {
        const rows = filled.filter((i) => i.group === g);
        if (!rows.length) return null;
        return (
          <div key={g}>
            <div className="px-2 pb-1 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">{g}</div>
            <ul>{rows.map(line)}</ul>
          </div>
        );
      })}
      {empty.length > 0 && (
        <div>
          {needle ? (
            <ul>{empty.map(line)}</ul>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setShowEmpty((v) => !v)}
                aria-expanded={showEmpty}
                className="flex w-full items-center gap-1 rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-secondary"
              >
                <ChevronRight className={`size-3.5 transition-transform ${showEmpty ? "rotate-90" : ""}`} aria-hidden />
                {empty.length} empty {empty.length === 1 ? "list" : "lists"}
              </button>
              {showEmpty && <ul>{empty.map(line)}</ul>}
            </>
          )}
        </div>
      )}
      {needle && shown.length === 0 && <p className="px-2 text-sm text-muted-foreground">No list called that.</p>}
    </div>
  );
}

/** 24px: the CRM's smallest tap target, and three fit beside a label in the 13rem column. */
const ARR_BTN = "inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-30";

/** Reorder and hide lists. */
function Arrange({ items, arr, save, onDone }: { items: RelatedItem[]; arr: Arrangement; save: (a: Arrangement) => void; onDone: () => void }) {
  const all = arrangeItems(items, arr, true);
  const keys = all.map((i) => i.key);
  const move = (k: number, d: -1 | 1) => {
    const next = [...keys];
    const j = k + d;
    if (j < 0 || j >= next.length) return;
    [next[k], next[j]] = [next[j], next[k]];
    save({ ...arr, order: next });
  };
  const flip = (key: string) =>
    save({ order: keys, hidden: arr.hidden.includes(key) ? arr.hidden.filter((h) => h !== key) : [...arr.hidden, key] });
  return (
    <div className="space-y-2">
      <ul className="space-y-0.5">
        {all.map((i, k) => {
          const off = arr.hidden.includes(i.key);
          return (
            <li key={i.key} className="flex items-center gap-px rounded-md py-0.5 pl-2 text-sm">
              <span className={`min-w-0 flex-1 leading-tight ${off ? "text-muted-foreground line-through" : ""}`}>{i.label}</span>
              <button type="button" className={ARR_BTN} aria-label={`Move ${i.label} up`} disabled={k === 0} onClick={() => move(k, -1)}>
                <ArrowUp className="size-3.5" aria-hidden />
              </button>
              <button type="button" className={ARR_BTN} aria-label={`Move ${i.label} down`} disabled={k === all.length - 1} onClick={() => move(k, 1)}>
                <ArrowDown className="size-3.5" aria-hidden />
              </button>
              <button type="button" className={ARR_BTN} aria-label={off ? `Show ${i.label}` : `Hide ${i.label}`} onClick={() => flip(i.key)}>
                {off ? <EyeOff className="size-3.5" aria-hidden /> : <Eye className="size-3.5" aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center justify-between border-t px-2 pt-2">
        <button type="button" onClick={() => save({ order: [], hidden: [] })} className="text-xs font-medium text-muted-foreground hover:text-foreground">
          Reset
        </button>
        <button type="button" onClick={onDone} className="text-xs font-semibold text-primary hover:underline">
          Done
        </button>
      </div>
    </div>
  );
}

export function ClientRelatedList({ items, userId }: { items: RelatedItem[]; userId: string }) {
  const [open, setOpen] = useState(false);
  const [arranging, setArranging] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const { arr, save } = useRelatedArrangement(userId);
  const shown = useMemo(() => arrangeItems(items, arr), [items, arr]);
  const total = shown.filter((i) => i.count > 0).length;

  // Highlight the line of the card nearest the top of the screen.
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const seen = new Map<string, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const k = e.target.id.slice(3);
          if (e.isIntersecting) seen.set(k, e.boundingClientRect.top);
          else seen.delete(k);
        }
        const top = [...seen.entries()].sort((a, b) => a[1] - b[1])[0];
        setActive(top ? top[0] : null);
      },
      { rootMargin: "-80px 0px -55% 0px" },
    );
    // The cards stream in on their own; look for them once they are there.
    const timer = window.setTimeout(() => {
      for (const i of items) {
        const el = document.getElementById(`rp-${i.key}`);
        if (el) io.observe(el);
      }
    }, 400);
    return () => { window.clearTimeout(timer); io.disconnect(); };
  }, [items, arr]);

  const header = (
    <div className="flex items-center justify-between px-2 pb-2">
      <span className="text-sm font-semibold">Related list</span>
      <button
        type="button"
        onClick={() => setArranging((v) => !v)}
        aria-pressed={arranging}
        className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
      >
        <SlidersHorizontal className="size-3.5" aria-hidden /> Arrange
      </button>
    </div>
  );
  const body = arranging ? <Arrange items={items} arr={arr} save={save} onDone={() => setArranging(false)} /> : null;

  return (
    <>
      <style>{`.rl-flash{animation:rl-flash 1.8s ease}@keyframes rl-flash{0%,60%{box-shadow:0 0 0 3px hsl(var(--primary)/.45)}100%{box-shadow:0 0 0 3px hsl(var(--primary)/0)}}`}</style>

      {/* Phone and tablet: one button that folds the list open. */}
      <div className="lg:hidden card-surface">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-sm font-semibold"
        >
          <span className="inline-flex items-center gap-2"><ListTree className="size-4 text-primary" aria-hidden /> Related list</span>
          <span className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">
            {total} with records <ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
          </span>
        </button>
        {open && (
          <div className="border-t px-2 py-3">
            {header}
            {body ?? <Lines items={shown} active={active} onPick={() => setOpen(false)} />}
          </div>
        )}
      </div>

      {/* Desktop: a column that stays in view while the page scrolls. */}
      <nav
        aria-label="Related list"
        className="hidden lg:block sticky top-20 overflow-y-auto card-surface px-2 py-3"
        style={{ maxHeight: "calc(100vh - 6rem)" }}
      >
        {header}
        {body ?? <Lines items={shown} active={active} />}
      </nav>
    </>
  );
}
