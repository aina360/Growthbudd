"use client";

/**
 * "View Timeline": a popup with a record's whole history — when it was created
 * and by whom, then every change as its own line ("Due Date was updated from
 * 08 Oct 2026 to 10 Dec 2026"), newest first under each day (India time). What
 * one person changed in one minute is a single entry with their name; another
 * person's changes are their own entry (lib/timeline/group.ts). Used by tasks,
 * opportunities and clients (GET /api/…/[id]/history).
 *
 * The dialog is rendered where the button is on purpose: the task panel stops
 * clicks from reaching the backdrop that closes it, and a portal's events follow
 * the React tree, so opening this never closes what is behind it.
 */

import { useCallback, useMemo, useState } from "react";
import { History, ListFilter, Loader2, Pencil, ClipboardCheck, Check, MessageSquare, Paperclip } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import type { ChangeLine } from "@/lib/tasks/history-format";
import { fmtDay, groupByDayAndPerson } from "@/lib/timeline/group";

type Entry = { id: string; at: string; actorName: string | null; event: string; changes: ChangeLine[]; note?: string };
type Timeline = { entries: Entry[]; earlierEditsNotItemised: boolean };

type Item = {
  key: string;
  at: string;
  actor: string;
  /** What this line is about — the filter key ("Created" for the creation). */
  topic: string;
  created: boolean;
  change?: ChangeLine;
  /** A second line under the sentence. */
  note?: string | null;
};

const topicOf = (c: ChangeLine) => c.topic ?? (c.kind === "comment" ? "Comments" : c.kind === "attachment" ? "Attachments" : c.label);

function flatten(t: Timeline): Item[] {
  const out: Item[] = [];
  for (const e of t.entries) {
    const actor = e.actorName ?? "System";
    if (e.event === "created") {
      out.push({ key: e.id, at: e.at, actor, topic: "Created", created: true, note: e.note });
      continue;
    }
    for (const c of e.changes) {
      out.push({ key: `${e.id}:${c.field}`, at: e.at, actor, topic: topicOf(c), created: false, change: c, note: c.note });
    }
  }
  return out;
}

function Sentence({ item, createdLabel }: { item: Item; createdLabel: string }) {
  if (item.created) return <span className="font-medium text-foreground">{createdLabel}</span>;
  const c = item.change!;
  if (c.kind === "comment") {
    const quote = (t: string | null) => <span>“{t ?? ""}”</span>;
    return (
      <div>
        <b className="font-semibold text-foreground">Comment</b> {c.action === "edited" ? "was updated" : c.action}
        {c.action === "edited" ? (
          <div className="mt-1 space-y-1 border-l-2 pl-3 text-muted-foreground">
            <div><span className="text-xs uppercase tracking-wide">From</span> {quote(c.from)}</div>
            <div><span className="text-xs uppercase tracking-wide">To</span> {quote(c.to)}</div>
          </div>
        ) : (
          <div className="mt-1 whitespace-pre-wrap break-words border-l-2 pl-3 text-muted-foreground">
            {quote(c.action === "deleted" ? c.from : c.to)}
          </div>
        )}
      </div>
    );
  }
  if (c.kind === "attachment") {
    return (
      <div>
        <b className="font-semibold text-foreground">Attachment</b> {c.action}
        <div className="mt-1 break-words border-l-2 pl-3 font-medium text-foreground/80">{c.action === "removed" ? c.from : c.to}</div>
      </div>
    );
  }
  if (c.kind === "event") return <span><b className="font-semibold text-foreground">{c.label}</b> {c.to?.replace(/^./, (x) => x.toLowerCase())}</span>;
  if (c.kind === "note") {
    return (
      <div>
        <b className="font-semibold text-foreground">{c.label}</b>
        {c.to && <div className="break-words">{c.to}</div>}
      </div>
    );
  }
  if (c.kind === "lines") {
    return (
      <div>
        <b className="font-semibold text-foreground">{c.label}</b> were updated
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
          {(c.lines ?? []).map((l, i) => <li key={i}>{l}</li>)}
        </ul>
      </div>
    );
  }
  if (c.field === "description" && c.from !== null && c.to === null) {
    return (
      <div>
        <b className="font-semibold text-foreground">{c.label}</b> was removed
        <div className="mt-1 whitespace-pre-wrap break-words border-l-2 pl-3 text-muted-foreground">“{c.from}”</div>
      </div>
    );
  }
  const val = (v: string | null) => <b className="font-semibold text-foreground">{v ?? "blank value"}</b>;
  return <span><b className="font-semibold text-foreground">{c.label}</b> was updated from {val(c.from)} to {val(c.to)}</span>;
}

function EntryIcon({ items }: { items: Item[] }) {
  if (items.some((i) => i.created)) return <ClipboardCheck className="size-4" />;
  if (items.every((i) => i.change?.kind === "comment")) return <MessageSquare className="size-3.5" />;
  if (items.every((i) => i.change?.kind === "attachment")) return <Paperclip className="size-3.5" />;
  return <Pencil className="size-3.5" />;
}

export function TimelineButton({ url, createdLabel, description, unavailable, earlierNote, className }: {
  url: string;
  /** The creation line: "Task Created". */
  createdLabel: string;
  /** For screen readers. */
  description: string;
  /** Shown when the server says the history isn't the viewer's to see. */
  unavailable: string;
  /** Shown when edits made before the history existed are not listed. */
  earlierNote: string;
  className: string;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [data, setData] = useState<Timeline | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status === 404 ? unavailable : `Could not load the timeline (HTTP ${res.status})`);
      setData(await res.json());
    } catch (e: any) {
      setErr(e?.message ?? "Could not load the timeline");
    } finally {
      setLoading(false);
    }
  }, [url, unavailable]);

  function openIt() {
    setOpen(true);
    setFilter(null);
    setFilterOpen(false);
    void load(); // always fresh: it may have been edited since it was last opened
  }

  const items = useMemo(() => (data ? flatten(data) : []), [data]);
  const topics = useMemo(() => [...new Set(items.map((i) => i.topic))], [items]);
  const shown = filter ? items.filter((i) => i.topic === filter) : items;
  const days = useMemo(() => groupByDayAndPerson(shown), [shown]);

  return (
    <>
      <button type="button" onClick={openIt} className={className}>
        <History className="size-3.5" /> View Timeline
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-xl p-0">
          <DialogHeader className="flex-row items-center gap-3 space-y-0 border-b px-5 py-4 pr-12">
            <DialogTitle className="text-base">Timeline History</DialogTitle>
            <DialogDescription className="sr-only">{description}</DialogDescription>
            {topics.length > 1 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setFilterOpen((v) => !v)}
                  className={`btn-secondary text-xs inline-flex items-center gap-1.5 ${filter ? "border-primary text-primary" : ""}`}
                  aria-haspopup="listbox"
                  aria-expanded={filterOpen}
                  aria-label="Filter the timeline"
                >
                  <ListFilter className="size-3.5" />
                  {filter ?? "Filter"}
                </button>
                {filterOpen && (
                  <div role="listbox" className="absolute left-0 top-full z-10 mt-1 max-h-64 w-52 overflow-y-auto rounded-lg border bg-popover p-1 shadow-lg">
                    {[null, ...topics].map((t) => (
                      <button
                        key={t ?? "all"}
                        type="button"
                        role="option"
                        aria-selected={filter === t}
                        onClick={() => { setFilter(t); setFilterOpen(false); }}
                        className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-secondary"
                      >
                        {t ?? "All changes"}
                        {filter === t && <Check className="size-3.5 text-primary" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </DialogHeader>

          <div className="max-h-[65vh] overflow-y-auto px-5 py-4">
            {loading && !data ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Loading the timeline…
              </div>
            ) : err ? (
              <p className="py-8 text-center text-sm text-destructive">{err}</p>
            ) : shown.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">No changes recorded yet.</p>
            ) : (
              <div>
                {days.map((d) => (
                  <section key={d.day} className="mb-4 last:mb-0">
                    <div className="mb-3 inline-block rounded-md border bg-secondary/60 px-3 py-1 text-xs font-medium text-foreground">{d.day}</div>
                    <ol className="relative">
                      {d.groups.map((g, idx) => (
                        <li key={g.key} className="relative flex gap-3 pb-5 last:pb-0">
                          <div className="w-16 shrink-0 pt-1.5 text-right text-xs text-muted-foreground tabular-nums">{g.time}</div>
                          <div className="relative flex shrink-0 flex-col items-center">
                            <span className="z-[1] grid size-8 place-items-center rounded-full border bg-card text-muted-foreground">
                              <EntryIcon items={g.items} />
                            </span>
                            {idx < d.groups.length - 1 && <span className="absolute top-8 -bottom-5 w-px bg-border" aria-hidden />}
                          </div>
                          <div className="min-w-0 flex-1 pt-1 text-sm text-muted-foreground">
                            <ul className="space-y-2">
                              {g.items.map((i) => (
                                <li key={i.key}>
                                  <Sentence item={i} createdLabel={createdLabel} />
                                  {i.note && <div className="mt-1 break-words border-l-2 pl-3">{i.note}</div>}
                                </li>
                              ))}
                            </ul>
                            <div className="mt-1 text-xs text-muted-foreground/80">
                              by <span className="font-medium text-foreground/80">{g.actor}</span> · {fmtDay(g.at)}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </section>
                ))}
              </div>
            )}
            {data?.earlierEditsNotItemised && !filter && (
              <p className="mt-4 border-t pt-3 text-xs text-muted-foreground">{earlierNote}</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
