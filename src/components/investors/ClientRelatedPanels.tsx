"use client";

/**
 * Related lists as folding cards on the client page (every firm since
 * Design B, 2026-12-16; cards are design B1).
 *
 * One card per kind of record about the client. Closed, a card still says
 * something useful — the count, a red "late" marker where work is overdue,
 * and one preview line ("Next: Nominee update form · 18 Dec"). Open, it shows
 * the five most relevant rows; "View all" loads the rest in place, 25 at a
 * time, so the client page is never left. Lists with nothing in them fold
 * into one line at the bottom, each still offering "+ New".
 *
 * The side Related List links to `#rp-<key>`; a click there (or a URL opened
 * with that hash) opens the card and scrolls to it. Rows load only when a
 * card opens (/api/investors/:id/related), so a client with 900 transactions
 * costs nothing until someone looks.
 */
import { RiskProfileName } from "@/components/risk-profile/RiskProfileName";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight, CalendarCheck, CalendarClock, ChevronRight, FileQuestion, FileSignature, FileWarning, FolderOpen, Gauge,
  Landmark, LifeBuoy, ListChecks, ListTodo, Mail, MessageCircle, Paperclip, PhoneCall, Plus,
  ReceiptIndianRupee, Repeat, Share2, ShieldCheck, Sparkles, StickyNote, UserCheck, Users, Wallet,
  type LucideIcon,
} from "lucide-react";
import type { RelatedItem } from "@/lib/investors/related-counts";
import { useRelatedArrangement } from "@/components/investors/ClientRelatedList";
import { arrangeItems } from "@/lib/investors/related-arrange";
import type { Cell, CellTone, RelatedRow } from "@/lib/investors/related-lists";

const ICONS: Record<string, LucideIcon> = {
  open_tasks: ListTodo, closed_tasks: ListChecks, service_requests: LifeBuoy, calls: PhoneCall,
  open_meetings: CalendarClock, closed_meetings: CalendarCheck, notes: StickyNote, opportunities: Sparkles,
  holdings: FolderOpen, transactions: ArrowLeftRight, sips: Repeat, business_entries: ReceiptIndianRupee,
  insurance: ShieldCheck, rfqs: FileQuestion, quotations: FileSignature, claims: FileWarning, fixed_deposits: Landmark, expected_inflows: Wallet,
  risk_profiles: Gauge, nominees: UserCheck, family: Users, referrals: Share2,
  emails: Mail, whatsapp: MessageCircle, documents: Paperclip,
};

/** One hue per group, so the eye finds Money cards among Work cards. */
const GROUP_CHIP: Record<RelatedItem["group"], string> = {
  Work: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  Money: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  Profile: "bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300",
  Contact: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
};

const TONE: Record<CellTone, string> = {
  success: "bg-success/10 text-success",
  warning: "bg-warning/10 text-warning-foreground",
  danger: "bg-destructive/10 text-destructive",
  info: "bg-primary/10 text-primary",
  neutral: "bg-secondary text-muted-foreground",
};

const FIRST = 5;
const MORE = 25;

type ListState = { rows: RelatedRow[]; columns: string[]; loading: boolean; error?: string; all: boolean };

function CellView({ c, first }: { c: Cell; first: boolean }) {
  if (c.tone && !first) {
    // A date that is late reads red as text; a status is a pill.
    if (c.tone === "danger" && /\d/.test(c.text)) return <span className="font-medium text-destructive">{c.text}</span>;
    return <span className={`inline-flex rounded-full px-2 py-0.5 text-2xs font-semibold ${TONE[c.tone]}`}>{c.text}</span>;
  }
  return <span className={c.muted ? "text-muted-foreground" : first ? "font-medium text-foreground" : ""}>{c.text}</span>;
}

export function ClientRelatedPanels({ investorId, userId, items: allItems }: { investorId: string; userId: string; items: RelatedItem[] }) {
  // The viewer's order and hidden lists ("Arrange" on the side list).
  const { arr } = useRelatedArrangement(userId);
  // A list that lives elsewhere on the page (Notes, on the tidier page) has no card here.
  const items = useMemo(() => arrangeItems(allItems, arr).filter((i) => i.href.startsWith("#rp-")), [allItems, arr]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [lists, setLists] = useState<Record<string, ListState>>({});
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [showEmpty, setShowEmpty] = useState(false);
  const listsRef = useRef(lists);
  listsRef.current = lists;

  const withRows = items.filter((i) => i.count > 0);
  const empty = items.filter((i) => i.count === 0);

  // Each card's preview line, in one request after the page has painted.
  useEffect(() => {
    const keys = allItems.filter((i) => i.count > 0 && i.href.startsWith("#rp-")).map((i) => i.key).join(",");
    if (!keys) return;
    let live = true;
    fetch(`/api/investors/${investorId}/related?previews=${keys}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (live && d?.previews) setPreviews(d.previews); })
      .catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [investorId]);

  const load = useCallback(async (key: string, offset: number, limit: number) => {
    setLists((s) => ({ ...s, [key]: { ...(s[key] ?? { rows: [], columns: [], all: false }), loading: true, error: undefined } }));
    try {
      const r = await fetch(`/api/investors/${investorId}/related?list=${key}&offset=${offset}&limit=${limit}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error ?? "Couldn't load this list");
      setLists((s) => {
        const prev = offset === 0 ? [] : s[key]?.rows ?? [];
        return { ...s, [key]: { rows: [...prev, ...d.rows], columns: d.columns, loading: false, all: offset > 0 || limit > FIRST } };
      });
    } catch (e) {
      setLists((s) => ({ ...s, [key]: { ...(s[key] ?? { rows: [], columns: [], all: false }), loading: false, error: (e as Error).message } }));
    }
  }, [investorId]);

  const openCard = useCallback((key: string, scroll: boolean) => {
    setOpen((s) => new Set(s).add(key));
    if (!listsRef.current[key]) void load(key, 0, FIRST);
    if (scroll) {
      window.setTimeout(() => {
        const el = document.getElementById(`rp-${key}`);
        el?.scrollIntoView({ behavior: "smooth", block: "start" });
        el?.classList.remove("rl-flash");
        void el?.offsetWidth;
        el?.classList.add("rl-flash");
        window.setTimeout(() => el?.classList.remove("rl-flash"), 1800);
      }, 160);
    }
  }, [load]);

  // The side Related List's links, and a URL opened with #rp-<key>.
  useEffect(() => {
    const fromHash = (h: string) => (h.startsWith("#rp-") ? decodeURIComponent(h.slice(4)) : null);
    function onClick(e: MouseEvent) {
      const a = (e.target as HTMLElement | null)?.closest?.("a[href^='#rp-']") as HTMLAnchorElement | null;
      const key = a ? fromHash(a.getAttribute("href") ?? "") : null;
      if (key && items.some((i) => i.key === key)) {
        if (items.find((i) => i.key === key)?.count === 0) setShowEmpty(true);
        openCard(key, true);
      }
    }
    document.addEventListener("click", onClick);
    const initial = fromHash(window.location.hash);
    if (initial && items.some((i) => i.key === initial)) openCard(initial, true);
    return () => document.removeEventListener("click", onClick);
  }, [items, openCard]);

  function toggle(key: string) {
    if (open.has(key)) {
      setOpen((s) => { const n = new Set(s); n.delete(key); return n; });
    } else {
      openCard(key, false);
    }
  }

  return (
    <section aria-label="Related lists" className="space-y-2.5">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-base font-semibold text-foreground">Related lists</h2>
        {open.size > 0 && (
          <button type="button" onClick={() => setOpen(new Set())} className="text-xs font-medium text-muted-foreground hover:text-foreground">
            Close all
          </button>
        )}
      </div>

      {withRows.map((item) => {
        const Icon = ICONS[item.key] ?? FolderOpen;
        const isOpen = open.has(item.key);
        const st = lists[item.key];
        const more = st && st.rows.length < item.count;
        return (
          <div key={item.key} id={`rp-${item.key}`} className="card-surface scroll-mt-36 overflow-hidden">
            <div className="flex items-center gap-2.5 px-3 py-2.5 sm:px-4">
              <button
                type="button"
                onClick={() => toggle(item.key)}
                aria-expanded={isOpen}
                aria-controls={`rp-body-${item.key}`}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
              >
                <ChevronRight className={`size-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-90" : ""}`} aria-hidden />
                <span className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${GROUP_CHIP[item.group]}`}>
                  <Icon className="size-4" aria-hidden />
                </span>
                <span className="shrink-0 text-sm font-semibold text-foreground">{item.label}</span>
                <span className="shrink-0 rounded-full bg-primary/10 px-2 py-px text-2xs font-semibold tabular-nums text-primary">{item.count}</span>
                {!!item.alert && (
                  <span className="shrink-0 rounded-full bg-destructive/10 px-2 py-px text-2xs font-semibold text-destructive">{item.alert} late</span>
                )}
                {!isOpen && previews[item.key] && (
                  <span className="hidden min-w-0 truncate text-xs text-muted-foreground sm:inline">{previews[item.key]}</span>
                )}
              </button>
              {item.newHref && (
                <Link href={item.newHref} className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-primary hover:bg-primary/10">
                  <Plus className="size-3.5" aria-hidden /> {item.newLabel ?? "New"}
                </Link>
              )}
            </div>

            {isOpen && (
              <div id={`rp-body-${item.key}`} className="border-t">
                {st?.error ? (
                  <p className="px-4 py-3 text-sm text-destructive">{st.error}</p>
                ) : !st || (st.loading && st.rows.length === 0) ? (
                  <div className="space-y-2 px-4 py-3" aria-busy>
                    {[0, 1].map((k) => <div key={k} className="h-4 animate-pulse rounded bg-secondary" />)}
                  </div>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="bg-secondary/60 text-left text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
                            {st.columns.map((c) => <th key={c} className="whitespace-nowrap px-4 py-2">{c}</th>)}
                          </tr>
                        </thead>
                        <tbody>
                          {st.rows.map((r) => (
                            <tr key={r.id} className="border-t">
                              {r.cells.map((c, k) => (
                                <td key={k} className={`px-4 py-2 align-top ${k === 0 ? "max-w-sm" : "whitespace-nowrap"}`}>
                                  {k === 0 && r.riskProfileId ? (
                                    <span className="text-primary"><RiskProfileName name={c.text || "Risk profile"} profileId={r.riskProfileId} /></span>
                                  ) : k === 0 && r.href ? (
                                    r.href.startsWith("#") ? (
                                      <a href={r.href} className="line-clamp-2 font-medium text-primary hover:underline">{c.text}</a>
                                    ) : (
                                      <Link href={r.href} className="line-clamp-2 font-medium text-primary hover:underline">{c.text}</Link>
                                    )
                                  ) : k === 0 ? (
                                    <span className="line-clamp-2"><CellView c={c} first /></span>
                                  ) : (
                                    <CellView c={c} first={false} />
                                  )}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {(more || st.loading) && (
                      <div className="border-t px-4 py-2">
                        <button
                          type="button"
                          disabled={st.loading}
                          onClick={() => void load(item.key, st.rows.length, MORE)}
                          className="text-xs font-semibold text-primary hover:underline disabled:opacity-60"
                        >
                          {st.loading ? "Loading…" : st.all ? `Load more · ${st.rows.length} of ${item.count}` : `View all ${item.count}`}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}

      {empty.length > 0 && (
        <div className="card-surface">
          <button
            type="button"
            onClick={() => setShowEmpty((v) => !v)}
            aria-expanded={showEmpty}
            className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm sm:px-4"
          >
            <ChevronRight className={`size-4 text-muted-foreground transition-transform ${showEmpty ? "rotate-90" : ""}`} aria-hidden />
            <span className="font-medium text-muted-foreground">{empty.length} empty {empty.length === 1 ? "list" : "lists"}</span>
          </button>
          {showEmpty && (
            <ul className="grid gap-1 border-t px-3 py-2 sm:grid-cols-2 sm:px-4">
              {empty.map((item) => {
                const Icon = ICONS[item.key] ?? FolderOpen;
                return (
                  <li key={item.key} id={`rp-${item.key}`} className="flex scroll-mt-36 items-center gap-2 rounded-md py-1 text-sm">
                    <Icon className="size-4 text-muted-foreground" aria-hidden />
                    <span className="flex-1 text-muted-foreground">{item.label}</span>
                    {item.newHref && (
                      <Link href={item.newHref} className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold text-primary hover:bg-primary/10">
                        <Plus className="size-3.5" aria-hidden /> {item.newLabel ?? "New"}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
