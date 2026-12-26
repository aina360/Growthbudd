"use client";

/**
 * One chat: its messages, and the box to write in. New messages arrive by
 * asking every 3 seconds for everything after the last number seen. What is
 * being sent lives in TeamChat, so going back to the list never loses it.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BellOff, Download, FileText, Paperclip, Reply, SendHorizontal, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DownloadButton, OpenDocButton } from "@/components/common/SecureLinkButtons";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { FileDrop } from "@/components/ui/FileDrop";
import { notify } from "@/components/ui/Toast";
import { api, clock, dayKey, dayLabel, fileSize, poll, problem } from "@/lib/chat/client";
import { MAX_BODY, filesProblem, isPicture, linkParts, mergeMessages, opensInTab, type ChatFile, type ChatMessage } from "@/lib/chat/rules";
import { PanelHead, RoomAvatar } from "./bits";
import type { Draft, Outgoing, RoomHead } from "./TeamChat";

type Page = { messages: ChatMessage[]; more: boolean; reads: { userId: string; seq: number }[] };

export function Room({ room, userId, outbox, draft, onDraft, onSend, onRetry, onDiscard, onRead, onGone, onBack, onInfo, onClose }: {
  room: RoomHead;
  userId: string;
  outbox: Outgoing[];
  draft: Draft;
  onDraft: (d: Draft) => void;
  onSend: (d: Draft) => void;
  onRetry: (key: string) => void;
  onDiscard: (key: string) => void;
  onRead: () => void;
  onGone: () => void;
  onBack: () => void;
  onInfo: () => void;
  onClose: () => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [older, setOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [reads, setReads] = useState<Page["reads"]>([]);
  const [error, setError] = useState<string | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const keep = useRef<number | null>(null);
  const live = useRef({ rev: null as number | null, read: 0, onGone, onRead });
  live.current.onGone = onGone;
  live.current.onRead = onRead;

  const load = useCallback(async () => {
    const l = live.current;
    try {
      let more = true;
      while (more) {
        const p: Page = await api<Page>(`/rooms/${room.id}/messages${l.rev == null ? "" : `?after=${l.rev}`}`);
        if (l.rev == null) { setOlder(p.more); more = false; } else more = p.more;
        l.rev = Math.max(l.rev ?? 0, ...p.messages.map((m) => m.rev));
        setMessages((have) => mergeMessages(have ?? [], p.messages));
        setReads(p.reads);
        setError(null);
      }
    } catch (e) {
      if ((e as { status?: number }).status === 404) l.onGone();
      else setError(problem(e));
    }
  }, [room.id]);

  useEffect(() => poll(load, 3_000, 30_000), [load]);
  // What I just sent shows at once, not at the next round.
  const sent = outbox.filter((o) => o.status === "sent").length;
  useEffect(() => { if (sent) void load(); }, [sent, load]);

  // Seen = on screen in a tab that is in front.
  const top = messages?.at(-1)?.seq ?? 0;
  useEffect(() => {
    const see = () => {
      if (!top || top <= live.current.read || document.hidden) return;
      live.current.read = top;
      api(`/rooms/${room.id}/read`, { method: "POST", json: { seq: top } }).then(() => live.current.onRead(), () => { live.current.read = 0; });
    };
    see();
    document.addEventListener("visibilitychange", see);
    return () => document.removeEventListener("visibilitychange", see);
  }, [top, room.id]);

  const waiting = useMemo(() => {
    const got = new Set(messages?.map((m) => m.clientKey));
    return outbox.filter((o) => !got.has(o.key));
  }, [outbox, messages]);

  // New messages keep the end in view, unless the person has scrolled up; older
  // ones keep the line being read where it is.
  useLayoutEffect(() => {
    const el = pane.current;
    if (!el) return;
    if (keep.current != null) { el.scrollTop = el.scrollHeight - keep.current; keep.current = null; }
    else if (atEnd.current) el.scrollTop = el.scrollHeight;
  }, [messages, waiting]);
  // The same when a picture opens, the message box grows or the window changes size.
  useEffect(() => {
    const el = pane.current;
    if (!el || !inner.current) return;
    const o = new ResizeObserver(() => { if (atEnd.current) el.scrollTop = el.scrollHeight; });
    o.observe(el);
    o.observe(inner.current);
    return () => o.disconnect();
  }, []);

  async function loadOlder() {
    const first = messages?.[0];
    if (!first || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const p = await api<Page>(`/rooms/${room.id}/messages?before=${first.seq}`);
      const el = pane.current;
      keep.current = el ? el.scrollHeight - el.scrollTop : null;
      setOlder(p.more);
      setMessages((have) => mergeMessages(have ?? [], p.messages));
    } catch (e) {
      notify.error(problem(e));
    } finally {
      setLoadingOlder(false);
    }
  }

  async function remove(m: ChatMessage) {
    if (!(await confirmDialog({ title: "Delete this message?", message: "It is removed for everyone in this chat.", confirmLabel: "Delete", tone: "danger" }))) return;
    try {
      await api(`/rooms/${room.id}/messages/${m.id}`, { method: "PATCH", json: { deleted: true } });
      await load();
    } catch (e) {
      notify.error(problem(e));
    }
  }

  const mine = messages?.filter((m) => m.senderId === userId && m.kind === "text").at(-1);
  const seenBy = mine && !mine.deleted && !waiting.length ? reads.filter((r) => r.seq >= mine.seq).length : 0;
  const isGroup = room.kind === "group";

  return (
    <>
      <PanelHead onBack={onBack} onClose={onClose}>
        <button type="button" onClick={onInfo} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md py-1 text-left hover:bg-secondary/60" aria-label={`${room.name}: details`}>
          <RoomAvatar kind={room.kind} name={room.name} src={room.avatarUrl} size={36} />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-semibold"><span className="truncate">{room.name}</span>{room.muted && <BellOff className="size-3.5 shrink-0 text-muted-foreground" aria-label="Muted" />}</span>
            {isGroup && room.members > 0 && <span className="block text-xs text-muted-foreground">{room.members} {room.members === 1 ? "person" : "people"}</span>}
          </span>
        </button>
      </PanelHead>

      <FileDrop className="flex min-h-0 flex-1 flex-col">
        <div ref={pane} className="min-h-0 flex-1 overflow-y-auto" role="log" aria-label="Messages" aria-live="polite"
          onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
          <div ref={inner} className="px-3 py-3">
          {error && !messages && <p className="text-sm text-destructive">{error}</p>}
          {!messages && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
          {older && <div className="mb-3 text-center"><Button size="sm" loading={loadingOlder} onClick={() => void loadOlder()}>Earlier messages</Button></div>}
          {messages?.map((m, i) => {
            const prev = messages[i - 1];
            const newDay = !prev || dayKey(prev.at) !== dayKey(m.at);
            const day = newDay && <div className="my-3 text-center text-2xs font-medium text-muted-foreground">{dayLabel(m.at)}</div>;
            if (m.kind === "system") return <div key={m.id}>{day}<p className="my-2 px-4 text-center text-xs text-muted-foreground">{m.body}</p></div>;
            const own = m.senderId === userId;
            const first = newDay || prev.kind === "system" || prev.senderId !== m.senderId;
            return (
              <div key={m.id}>
                {day}
                <Bubble own={own} first={first} sender={isGroup && !own && first ? m.sender : null} at={clock(m.at)} deleted={m.deleted}
                  reply={m.deleted ? null : m.replyTo && { sender: m.replyTo.sender, text: m.replyTo.text }}
                  body={m.body} files={m.files.map((f) => <SentFile key={f.id} file={f} own={own} />)}
                  actions={m.deleted ? null : (
                    <>
                      {room.open && (
                        <button type="button" className="btn-icon size-7" aria-label="Reply" title="Reply"
                          onClick={() => onDraft({ ...draft, replyTo: { id: m.id, sender: own ? "You" : m.sender, text: m.body ?? m.files[0]?.name ?? "" } })}>
                          <Reply className="size-4" />
                        </button>
                      )}
                      {own && <button type="button" className="btn-icon size-7" aria-label="Delete" title="Delete" onClick={() => void remove(m)}><Trash2 className="size-4" /></button>}
                    </>
                  )} />
              </div>
            );
          })}
          {seenBy > 0 && mine?.seq === top && <p className="mt-0.5 text-right text-2xs text-muted-foreground">{isGroup ? (seenBy === reads.length ? "Seen by all" : `Seen by ${seenBy}`) : "Seen"}</p>}
          {waiting.map((o) => (
            <div key={o.key}>
              <Bubble own first={false} sender={null} at={o.status === "failed" ? "Not sent" : o.status === "sent" ? "Sent" : "Sending…"} deleted={false} faded={o.status === "sending"}
                reply={o.draft.replyTo && { sender: o.draft.replyTo.sender, text: o.draft.replyTo.text }} body={o.draft.body}
                files={o.draft.files.map((f, i) => <span key={i} className="flex items-center gap-2 text-sm"><FileText className="size-4 shrink-0" /><span className="min-w-0 truncate">{f.name}</span></span>)} actions={null} />
              {o.status === "failed" && (
                <div className="mb-2 mt-1 flex flex-wrap items-center justify-end gap-2 text-xs">
                  <span className="text-destructive">{o.error}</span>
                  <Button size="sm" onClick={() => onRetry(o.key)}>Try again</Button>
                  <Button size="sm" variant="ghost" onClick={() => onDiscard(o.key)}>Discard</Button>
                </div>
              )}
            </div>
          ))}
          </div>
        </div>
        {room.open
          ? <Composer draft={draft} onDraft={onDraft} onSend={() => { atEnd.current = true; onSend(draft); }} />
          : <p className="shrink-0 border-t border-border p-4 text-center text-sm text-muted-foreground">{room.name} is not on team chat any more.</p>}
      </FileDrop>
    </>
  );
}

function Bubble({ own, first, sender, at, deleted, faded, reply, body, files, actions }: {
  own: boolean;
  first: boolean;
  sender: string | null;
  at: string;
  deleted: boolean;
  faded?: boolean;
  reply: { sender: string | null; text: string } | null;
  body: string | null;
  files: React.ReactNode[];
  actions: React.ReactNode;
}) {
  return (
    // Focusable, so a tap on a phone shows the actions a mouse shows on hover.
    <div tabIndex={actions ? 0 : undefined} className={`group/msg flex items-center gap-1 outline-none ${own ? "flex-row-reverse" : ""} ${first ? "mt-3" : "mt-1"} ${faded ? "opacity-60" : ""}`}>
      <div className={`min-w-0 rounded-2xl px-3 py-2 ${deleted ? "border border-border text-muted-foreground" : own ? "bg-primary text-primary-foreground" : "bg-secondary"}`} style={{ maxWidth: "80%" }}>
        {sender && <div className="mb-0.5 truncate text-xs font-semibold text-primary">{sender}</div>}
        {reply && (
          <div className={`mb-1.5 rounded-md border-l-2 px-2 py-1 text-xs ${own ? "border-primary-foreground/60 bg-primary-foreground/10" : "border-primary bg-card"}`}>
            <div className="truncate font-semibold">{reply.sender}</div>
            <div className="line-clamp-2 break-words opacity-80">{reply.text}</div>
          </div>
        )}
        {deleted ? <p className="text-sm italic">Message deleted</p> : (
          <>
            {files.length > 0 && <div className="space-y-1.5">{files}</div>}
            {body && (
              <p className={`whitespace-pre-wrap break-words text-sm ${files.length ? "mt-1.5" : ""}`} style={{ overflowWrap: "anywhere" }}>
                {linkParts(body).map((p, i) => (p.href ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className="underline">{p.text}</a> : p.text))}
              </p>
            )}
          </>
        )}
        <div className={`mt-0.5 text-right text-2xs ${own && !deleted ? "opacity-75" : "text-muted-foreground"}`}>{at}</div>
      </div>
      {actions && <div className="flex shrink-0 opacity-0 focus-within:opacity-100 group-hover/msg:opacity-100 group-focus/msg:opacity-100">{actions}</div>}
    </div>
  );
}

function SentFile({ file, own }: { file: ChatFile; own: boolean }) {
  const url = `/api/chat/files/${file.id}`;
  if (isPicture(file.type)) {
    return (
      <OpenDocButton url={`${url}?view=1`} ariaLabel={`Open ${file.name}`} className="block max-w-full overflow-hidden rounded-lg">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`${url}?view=1`} alt={file.name} className="block max-h-60 max-w-full object-contain" />
      </OpenDocButton>
    );
  }
  const line = (
    <>
      <FileText className="size-5 shrink-0" />
      <span className="min-w-0 flex-1 text-left">
        <span className="block break-words text-sm font-medium" style={{ overflowWrap: "anywhere" }}>{file.name}</span>
        <span className="block text-2xs opacity-75">{fileSize(file.size)}</span>
      </span>
    </>
  );
  const cls = "flex min-w-0 flex-1 items-center gap-2 hover:underline";
  return (
    <div className={`flex items-center gap-2 rounded-lg px-2.5 py-2 ${own ? "bg-primary-foreground/10" : "bg-card"}`}>
      {opensInTab(file.type) ? <OpenDocButton url={`${url}?view=1`} className={cls}>{line}</OpenDocButton> : <DownloadButton url={url} filename={file.name} className={cls}>{line}</DownloadButton>}
      <DownloadButton url={url} filename={file.name} ariaLabel={`Download ${file.name}`} title="Download" className="grid size-7 shrink-0 place-items-center rounded-md opacity-80 hover:opacity-100"><Download className="size-4" /></DownloadButton>
    </div>
  );
}

function Composer({ draft, onDraft, onSend }: { draft: Draft; onDraft: (d: Draft) => void; onSend: () => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const ready = !!draft.body.trim() || draft.files.length > 0;

  useEffect(() => { box.current?.focus(); }, [draft.replyTo]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, 140)}px`;
  }, [draft.body]);

  function add(files: File[]) {
    if (!files.length) return;
    const next = [...draft.files, ...files];
    const bad = filesProblem(next);
    if (bad) notify.error(bad);
    else onDraft({ ...draft, files: next });
  }

  return (
    <div className="shrink-0 border-t border-border p-2.5">
      {draft.replyTo && (
        <div className="mb-2 flex items-center gap-2 rounded-md border-l-2 border-primary bg-secondary px-2.5 py-1.5 text-xs">
          <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{draft.replyTo.sender}</span><span className="block truncate text-muted-foreground">{draft.replyTo.text}</span></span>
          <button type="button" className="btn-icon size-7 shrink-0" aria-label="Cancel reply" onClick={() => onDraft({ ...draft, replyTo: null })}><X className="size-4" /></button>
        </div>
      )}
      {draft.files.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5">
          {draft.files.map((f, i) => (
            <li key={i} className="flex max-w-full items-center gap-1.5 rounded-md bg-secondary py-1 pl-2.5 pr-1 text-xs">
              <span className="min-w-0 truncate">{f.name}</span>
              <span className="shrink-0 text-muted-foreground">{fileSize(f.size)}</span>
              <button type="button" className="grid size-6 shrink-0 place-items-center rounded hover:bg-card" aria-label={`Remove ${f.name}`} onClick={() => onDraft({ ...draft, files: draft.files.filter((_, j) => j !== i) })}><X className="size-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-end gap-1.5">
        <input ref={picker} type="file" multiple hidden aria-label="Attach files" onChange={(e) => { add(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
        <button type="button" className="btn-icon mb-1 size-9 shrink-0" aria-label="Attach files" title="Attach files" onClick={() => picker.current?.click()}><Paperclip className="size-4" /></button>
        <textarea ref={box} rows={1} value={draft.body} maxLength={MAX_BODY} placeholder="Write a message" aria-label="Message" className="input-base min-w-0 flex-1 resize-none"
          onChange={(e) => onDraft({ ...draft, body: e.target.value })}
          onPaste={(e) => { const f = Array.from(e.clipboardData.files); if (f.length) { e.preventDefault(); add(f); } }}
          onKeyDown={(e) => {
            // On a phone Enter starts a new line, as every phone keyboard does.
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || window.matchMedia("(pointer: coarse)").matches) return;
            e.preventDefault();
            if (ready) onSend();
          }} />
        <button type="button" disabled={!ready} onClick={onSend} aria-label="Send" className="mb-1 grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-40"><SendHorizontal className="size-4" /></button>
      </div>
    </div>
  );
}
