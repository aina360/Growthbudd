"use client";

/**
 * WhatsApp Chats (/dashboard/whatsapp): every conversation on the left, the
 * chosen one open on the right — the same chat as a client's WhatsApp section
 * (WhatsAppRelatedList). The chosen chat is in the URL (?c=investor:<id>), so a
 * link can open it. On a phone the list and the chat take turns.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ExternalLink, MessageCircle, Search } from "lucide-react";
import { WhatsAppRelatedList } from "./WhatsAppRelatedList";
import { InlineEmpty } from "@/components/common/EmptyState";
import type { WaChatList, WaChatRow } from "@/lib/comms/whatsapp-inbox";

const IST = "Asia/Kolkata";

function when(iso: string): string {
  const d = new Date(iso);
  const day = (x: Date) => x.toLocaleDateString("en-CA", { timeZone: IST });
  const today = new Date();
  if (day(d) === day(today)) return d.toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" });
  const y = new Date(today.getTime() - 86400000);
  if (day(d) === day(y)) return "Yesterday";
  const sameYear = d.toLocaleDateString("en-IN", { timeZone: IST, year: "numeric" }) === today.toLocaleDateString("en-IN", { timeZone: IST, year: "numeric" });
  return d.toLocaleDateString("en-IN", { timeZone: IST, day: "numeric", month: "short", ...(sameYear ? {} : { year: "2-digit" }) });
}

function initials(name: string): string {
  const w = name.replace(/[^A-Za-z\s]/g, " ").trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? "?") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase();
}

function waMe(phone: string): string {
  const d = phone.replace(/\D/g, "");
  return d.length === 10 ? `91${d}` : d.length === 11 && d.startsWith("0") ? `91${d.slice(1)}` : d;
}

const keyOf = (c: Pick<WaChatRow, "type" | "id">) => `${c.type}:${c.id}`;

export function WhatsAppInbox({ linked }: {
  /** The chat a link (?c=) asked for, resolved on the server — shown even when
   *  it is older than the list reaches. */
  linked?: WaChatRow | null;
}) {
  const router = useRouter();
  const sp = useSearchParams();
  const selectedKey = sp.get("c") ?? "";
  const [q, setQ] = useState("");
  const [awaiting, setAwaiting] = useState(false);
  const [data, setData] = useState<WaChatList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const extra = linked ?? null;
  const qRef = useRef(q);
  qRef.current = q;

  const load = useCallback(async () => {
    const p = new URLSearchParams();
    if (qRef.current.trim()) p.set("q", qRef.current.trim());
    if (awaiting) p.set("awaiting", "1");
    const r = await fetch(`/api/comms/whatsapp-chats?${p}`, { cache: "no-store" });
    if (!r.ok) throw new Error("Could not load chats.");
    setData(await r.json());
    setError(null);
  }, [awaiting]);

  // Search waits for typing to pause.
  useEffect(() => {
    const t = setTimeout(() => load().catch((e) => setError(e.message)), q ? 300 : 0);
    return () => clearTimeout(t);
  }, [q, load]);

  // New messages move a chat to the top: refresh every 20 s while in view.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") load().catch(() => undefined);
    }, 20_000);
    return () => clearInterval(t);
  }, [load]);

  const chats = data?.chats ?? [];
  const selected = useMemo(
    () => chats.find((c) => keyOf(c) === selectedKey) ?? (extra && keyOf(extra) === selectedKey ? extra : null),
    [chats, selectedKey, extra],
  );

  const open = (c: WaChatRow | null) => {
    const p = new URLSearchParams(sp.toString());
    if (c) p.set("c", keyOf(c));
    else p.delete("c");
    router.replace(`/dashboard/whatsapp${p.size ? `?${p}` : ""}`, { scroll: false });
  };

  const recordHref = selected ? (selected.type === "investor" ? `/dashboard/investors/${selected.id}` : `/dashboard/leads/${selected.id}`) : "#";

  return (
    <div className="card-surface flex overflow-hidden" style={{ height: "calc(100dvh - 12rem)", minHeight: "30rem" }}>
      {/* The list */}
      <aside className={`${selected ? "hidden md:flex" : "flex"} w-full min-w-0 flex-col border-r border-border md:w-80 md:shrink-0 lg:w-96`}>
        <div className="space-y-2 border-b border-border p-3">
          <label className="relative block">
            <span className="sr-only">Search chats</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name or number"
              className="input w-full pl-8"
            />
          </label>
          <div className="flex gap-1" role="group" aria-label="Show">
            {[
              { on: false, label: "All", n: data?.total },
              { on: true, label: "Awaiting reply", n: data?.awaitingCount },
            ].map((t) => (
              <button
                key={t.label}
                type="button"
                aria-pressed={awaiting === t.on}
                onClick={() => setAwaiting(t.on)}
                className={`rounded-full px-3 py-1 text-xs font-medium ${awaiting === t.on ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground"}`}
              >
                {t.label}
                {t.n ? <span className="ml-1 tabular-nums opacity-80">{t.n}</span> : null}
              </button>
            ))}
          </div>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {error && <li className="p-4 text-sm text-destructive">{error}</li>}
          {!data && !error && <li className="p-4 text-sm text-muted-foreground">Loading chats…</li>}
          {data && chats.length === 0 && (
            <li className="p-4">
              <InlineEmpty message={q ? "No chat matches that search." : awaiting ? "Every chat has been answered." : "No WhatsApp chats yet."} />
            </li>
          )}
          {chats.map((c) => {
            const active = keyOf(c) === selectedKey;
            return (
              <li key={keyOf(c)}>
                <button
                  type="button"
                  onClick={() => open(c)}
                  aria-current={active || undefined}
                  className={`flex w-full items-start gap-3 border-b border-border/60 px-3 py-2.5 text-left ${active ? "bg-secondary" : "hover:bg-secondary/60"}`}
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-semibold text-emerald-800">
                    {initials(c.name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className={`min-w-0 flex-1 truncate text-sm ${c.awaiting || c.unread ? "font-semibold" : "font-medium"}`}>{c.name}</span>
                      <span className={`shrink-0 text-2xs tabular-nums ${c.awaiting || c.unread ? "font-semibold text-emerald-700" : "text-muted-foreground"}`}>{when(c.lastAt)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                        {c.lastDirection === "outbound" && <span className="text-foreground/70">You: </span>}
                        {c.preview || "—"}
                      </span>
                      {c.type === "lead" && <span className="shrink-0 rounded bg-secondary px-1.5 text-2xs text-muted-foreground">Lead</span>}
                      {c.unread > 0 ? (
                        <span className="min-w-5 shrink-0 rounded-full bg-emerald-500 px-1.5 text-center text-2xs font-semibold tabular-nums text-white" aria-label={`${c.unread} unread`}>
                          {c.unread > 99 ? "99+" : c.unread}
                        </span>
                      ) : c.awaiting ? (
                        <span className="size-2.5 shrink-0 rounded-full bg-emerald-500" aria-label="Awaiting reply" />
                      ) : null}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      {/* The chat */}
      <section className={`${selected ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col`}>
        {selected ? (
          <>
            <header className="flex items-center gap-2 border-b border-border px-3 py-2.5">
              <button type="button" onClick={() => open(null)} className="btn-icon md:hidden" aria-label="Back to chats">
                <ArrowLeft className="size-4" />
              </button>
              <div className="min-w-0 flex-1">
                <Link href={recordHref} className="block truncate text-sm font-semibold hover:underline">{selected.name}</Link>
                {selected.phone && (
                  <span className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                    <span>{selected.phone}</span>
                    <a href={`https://wa.me/${waMe(selected.phone)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-foreground">
                      Open in my WhatsApp <ExternalLink className="size-3" />
                    </a>
                  </span>
                )}
              </div>
            </header>
            <div className="min-h-0 flex-1 p-3">
              <WhatsAppRelatedList
                key={keyOf(selected)}
                entityType={selected.type}
                entityId={selected.id}
                entityName={selected.name}
                entityPhone={selected.phone}
                fill
              />
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
            <MessageCircle className="size-8 text-emerald-600/60" />
            Pick a chat
          </div>
        )}
      </section>
    </div>
  );
}
