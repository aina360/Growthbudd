"use client";

/**
 * Team Chat: the top bar's chat icon and the panel it opens. The panel sits
 * beside the page, not over it, and stays open from page to page, so a person
 * can write while looking at a client.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BellOff, MessagesSquare, Plus, Search } from "lucide-react";
import { InlineEmpty } from "@/components/common/EmptyState";
import { Button } from "@/components/ui/Button";
import { notify } from "@/components/ui/Toast";
import { Tooltip } from "@/components/ui/Tooltip";
import { api, listTime, poll, problem } from "@/lib/chat/client";
import { previewText, type ChatRoomDetail, type ChatRoomRow } from "@/lib/chat/rules";
import { alertNew, alertsPrimed, type AlertableNotification } from "@/lib/notifications/desktop-alerts";
import { PanelHead, RoomAvatar } from "./bits";
import { NewChat } from "./NewChat";
import { Room } from "./Room";
import { RoomInfo } from "./RoomInfo";

export type Draft = { body: string; files: File[]; replyTo: { id: string; sender: string | null; text: string } | null };
export type Outgoing = { key: string; roomId: string; draft: Draft; status: "sending" | "sent" | "failed"; error?: string };
export type RoomHead = Pick<ChatRoomRow, "id" | "kind" | "name" | "avatarUrl" | "members" | "muted" | "open">;

type View = { at: "list" } | { at: "new" } | { at: "room" | "info"; roomId: string };
const EMPTY: Draft = { body: "", files: [], replyTo: null };
/** A message older than this is not news: signing in never replays yesterday. */
const FRESH_MS = 5 * 60_000;

export function TeamChat({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>({ at: "list" });
  const [rooms, setRooms] = useState<ChatRoomRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A chat just opened with someone is not in the list until something is written.
  const [fresh, setFresh] = useState<RoomHead | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [outbox, setOutbox] = useState<Outgoing[]>([]);
  const lines = useRef(new Map<string, Promise<void>>());
  const button = useRef<HTMLButtonElement>(null);

  const roomId = view.at === "room" || view.at === "info" ? view.roomId : null;
  const looking = useRef<string | null>(null);
  looking.current = open && view.at === "room" ? view.roomId : null;

  const show = useCallback((id: string) => { setView({ at: "room", roomId: id }); setOpen(true); }, []);

  const load = useCallback(async () => {
    try {
      const { rooms: list } = await api<{ rooms: ChatRoomRow[] }>("");
      setRooms(list);
      setError(null);
      if (!alertsPrimed()) return;
      const news: AlertableNotification[] = list
        .filter((r) => r.unread > 0 && !r.muted && r.last && !r.last.mine && !r.last.deleted && Date.now() - new Date(r.lastAt).getTime() < FRESH_MS && !(looking.current === r.id && !document.hidden))
        .map((r) => ({ id: `chat:${r.id}:${r.lastSeq}`, kind: "chat.message", title: r.name, body: previewText(r.last, r.kind), severity: "info", createdAt: r.lastAt, meta: { roomId: r.id } }));
      if (news.length) {
        await alertNew(news, {
          onOpen: (n) => show(String(n.meta?.roomId)),
          onOpenAll: () => { setView({ at: "list" }); setOpen(true); },
          inAppToast: (n) => notify.info(n.body ?? "", n.title),
        }, "aina:chat-seen:v1");
      }
    } catch (e) {
      setError(problem(e));
    }
  }, [show]);

  const pace = !open || roomId ? 15_000 : 5_000;
  useEffect(() => poll(load, pace, 60_000), [load, pace]);

  const listed = rooms?.find((r) => r.id === roomId);
  const head: RoomHead | null = listed ?? (fresh?.id === roomId ? fresh : null);
  // Opened before the list knows it: a new chat with someone, or a new group.
  useEffect(() => {
    if (!roomId || head) return;
    let on = true;
    api<ChatRoomDetail>(`/rooms/${roomId}`).then((d) => {
      const other = d.members.find((m) => m.id !== userId);
      if (on) setFresh({ id: d.id, kind: d.kind, name: d.name, avatarUrl: other?.avatarUrl ?? null, members: d.members.length, muted: d.muted, open: d.kind === "group" || !!other?.active });
    }, () => on && setView({ at: "list" }));
    return () => { on = false; };
  }, [roomId, head, userId]);

  const patch = (key: string, p: Partial<Outgoing>) => setOutbox((o) => o.map((x) => (x.key === key ? { ...x, ...p } : x)));

  /** One at a time per chat, so messages arrive in the order they were written. */
  function deliver(item: Outgoing) {
    const before = lines.current.get(item.roomId) ?? Promise.resolve();
    lines.current.set(item.roomId, before.then(async () => {
      const form = new FormData();
      form.set("body", item.draft.body);
      form.set("clientKey", item.key);
      if (item.draft.replyTo) form.set("replyTo", item.draft.replyTo.id);
      item.draft.files.forEach((f) => form.append("files", f));
      try {
        await api(`/rooms/${item.roomId}/messages`, { method: "POST", form });
        patch(item.key, { status: "sent" });
        // The chat has fetched it by then; a closed one has nothing to show.
        setTimeout(() => setOutbox((o) => o.filter((x) => x.key !== item.key)), 10_000);
        void load();
      } catch (e) {
        patch(item.key, { status: "failed", error: problem(e) });
        if (looking.current !== item.roomId) notify.error(problem(e), "Message not sent");
      }
    }));
  }

  function send(id: string, d: Draft) {
    const item: Outgoing = { key: crypto.randomUUID(), roomId: id, draft: { ...d, body: d.body.trim() }, status: "sending" };
    setOutbox((o) => [...o, item]);
    setDrafts((all) => ({ ...all, [id]: EMPTY }));
    deliver(item);
  }

  const unread = useMemo(() => (rooms ?? []).reduce((n, r) => n + (r.muted ? 0 : r.unread), 0), [rooms]);
  const close = () => { setOpen(false); button.current?.focus(); };
  const toList = () => { setView({ at: "list" }); void load(); };

  return (
    <>
      <Tooltip label="Team chat" hidden={open}>
        <button ref={button} type="button" onClick={() => setOpen((o) => !o)} className="relative rounded-md p-1.5 hover:bg-accent"
          aria-label={unread ? `Team chat, ${unread} unread` : "Team chat"} aria-haspopup="dialog" aria-expanded={open}>
          <MessagesSquare className="size-4" />
          {unread > 0 && (
            <span className="absolute -right-1.5 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-rose-600 px-1 text-2xs font-semibold leading-none tabular-nums text-white">{unread > 99 ? "99+" : unread}</span>
          )}
        </button>
      </Tooltip>
      {open && createPortal(
        <section role="dialog" aria-label="Team chat"
          className="fixed inset-0 z-[60] flex flex-col border-border bg-card text-foreground shadow-xl sm:left-auto sm:top-16 sm:w-96 sm:border-l sm:border-t print:hidden"
          onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.stopPropagation(); close(); } }}>
          {view.at === "list" && <RoomList rooms={rooms} error={error} onNew={() => setView({ at: "new" })} onOpen={show} onClose={close} />}
          {view.at === "new" && <NewChat onBack={toList} onClose={close} onOpened={(id) => { show(id); void load(); }} />}
          {view.at === "room" && (head ? (
            <Room key={view.roomId} room={head} userId={userId} outbox={outbox.filter((o) => o.roomId === view.roomId)}
              draft={drafts[view.roomId] ?? EMPTY} onDraft={(d) => setDrafts((all) => ({ ...all, [view.roomId]: d }))}
              onSend={(d) => send(view.roomId, d)}
              onRetry={(key) => { const item = outbox.find((o) => o.key === key); if (item) { patch(key, { status: "sending", error: undefined }); deliver(item); } }}
              onDiscard={(key) => setOutbox((o) => o.filter((x) => x.key !== key))}
              onRead={() => void load()} onGone={() => { notify.info("You are no longer in this chat."); toList(); }}
              onBack={toList} onInfo={() => setView({ at: "info", roomId: view.roomId })} onClose={close} />
          ) : <PanelHead onBack={toList} onClose={close}><span className="text-sm text-muted-foreground">Loading…</span></PanelHead>)}
          {view.at === "info" && (
            <RoomInfo roomId={view.roomId} userId={userId} onBack={() => setView({ at: "room", roomId: view.roomId })} onClose={close} onLeft={toList}
              onChanged={() => { setFresh(null); void load(); }} />
          )}
        </section>,
        document.body,
      )}
    </>
  );
}

function RoomList({ rooms, error, onNew, onOpen, onClose }: {
  rooms: ChatRoomRow[] | null;
  error: string | null;
  onNew: () => void;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const find = q.trim().toLowerCase();
  const shown = (rooms ?? []).filter((r) => !find || r.name.toLowerCase().includes(find));
  return (
    <>
      <PanelHead onClose={onClose}>
        <h2 className="flex-1 truncate text-base font-semibold">Team chat</h2>
        <Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={onNew}>New</Button>
      </PanelHead>
      {(rooms?.length ?? 0) > 0 && (
        <label className="relative mx-3 my-2 block shrink-0">
          <span className="sr-only">Search chats</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats" className="input-base" style={{ paddingLeft: "2.25rem" }} autoComplete="off" />
        </label>
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {!rooms ? <li className={`p-4 text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>{error ?? "Loading…"}</li>
          : !shown.length ? <li className="p-4"><InlineEmpty message={find ? "No chat by that name." : "No chats yet."} /></li>
          : shown.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => onOpen(r.id)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-secondary/60">
                <RoomAvatar kind={r.kind} name={r.name} src={r.avatarUrl} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className={`min-w-0 flex-1 truncate text-sm ${r.unread ? "font-semibold" : "font-medium"}`}>{r.name}</span>
                    <span className={`shrink-0 text-2xs tabular-nums ${r.unread && !r.muted ? "font-semibold text-primary" : "text-muted-foreground"}`}>{listTime(r.lastAt)}</span>
                  </span>
                  <span className="mt-0.5 flex items-center gap-2">
                    <span className={`min-w-0 flex-1 truncate text-xs ${r.unread ? "text-foreground" : "text-muted-foreground"}`}>{previewText(r.last, r.kind)}</span>
                    {r.muted && <BellOff className="size-3.5 shrink-0 text-muted-foreground" aria-label="Muted" />}
                    {r.unread > 0 && (
                      <span className={`min-w-5 shrink-0 rounded-full px-1.5 text-center text-2xs font-semibold tabular-nums ${r.muted ? "bg-secondary text-muted-foreground" : "bg-primary text-primary-foreground"}`} aria-label={`${r.unread} unread`}>{r.unread > 99 ? "99+" : r.unread}</span>
                    )}
                  </span>
                </span>
              </button>
            </li>
          ))}
      </ul>
    </>
  );
}
