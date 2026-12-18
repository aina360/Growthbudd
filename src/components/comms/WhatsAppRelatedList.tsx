"use client";

/**
 * WhatsAppRelatedList — two-way WhatsApp conversation for one Client (investor)
 * or Lead. Shows inbound + outbound messages as a chat timeline, with delivery
 * status on outbound bubbles. Composer:
 *   - inside the 24h window  → free-form reply (+ quick replies) or a template
 *   - outside the window     → template-only (WhatsApp rule), with a note
 * Everything sends through the comms pipeline (consent + session + compliance).
 *
 * With the firm's Vartify connected, the thread is Vartify's own conversation
 * (GET /api/comms/whatsapp-chat): replies the team sent from the Vartify inbox
 * or app, photos, PDFs and voice notes, who sent what — refreshed every 15
 * seconds while the page is in view. A file goes through
 * POST /api/comms/whatsapp-chat. The CRM's blocked attempts (consent, window,
 * compliance) never reached Vartify, so they are shown from the CRM's record.
 */

import { FileDrop } from "@/components/ui/FileDrop";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MessageCircle, Send, Loader2, RefreshCw, Inbox, Check, CheckCheck, AlertTriangle, Zap, Paperclip, X, FileText, Download } from "lucide-react";
import { OpenDocButton, DownloadButton } from "@/components/common/SecureLinkButtons";
import { ATTACH_ACCEPT, ATTACH_MAX_BYTES, type ChatMessage } from "@/lib/comms/vartify-chat-core";
import { useToast } from "@/components/ui/Toast";
import { Select } from "@/components/ui/Select";
import { formatDate } from "@/lib/format";

type WaMsg = {
  id: string;
  direction: "inbound" | "outbound";
  status: string;
  statusReason: string | null;
  text: string;
  templateKey: string | null;
  createdAt: string;
  readAt: string | null;
  deliveredAt: string | null;
  failedAt: string | null;
};

type Live = {
  connected: boolean;
  conversationId: number | null;
  messages: ChatMessage[];
  page: number;
  lastPage: number;
  windowOpen: boolean | null;
  windowClosesAt: string | null;
  noPhone?: boolean;
};

const SENT_BY: Record<string, string> = { bot: "Bot", automation: "Automation", broadcast: "Campaign" };

/** A file in the chat: a photo / video / voice note plays in place, a document opens. */
function MediaBlock({ m, src, out, onLoad }: { m: ChatMessage; src: string; out: boolean; onLoad?: () => void }) {
  const t = m.media?.type;
  const name = m.media?.filename ?? (t === "document" ? "Document" : "File");
  if (t === "image" || t === "sticker") {
    return (
      <OpenDocButton url={src} className="block" title="Open photo" ariaLabel="Open photo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={m.text || "Photo"} onLoad={onLoad} className="max-h-56 min-h-16 max-w-full rounded-lg bg-secondary object-contain" />
      </OpenDocButton>
    );
  }
  if (t === "video") return <video src={src} controls preload="none" className="max-h-56 max-w-full rounded-lg bg-black" />;
  if (t === "audio") return <audio src={src} controls preload="none" className="max-w-full" />;
  return (
    <div className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${out ? "bg-white/15" : "bg-secondary"}`}>
      <FileText className="size-4 shrink-0" />
      <OpenDocButton url={src} className="min-w-0 truncate text-left underline-offset-2 hover:underline" title={`Open ${name}`}>
        {name}
      </OpenDocButton>
      <DownloadButton url={`${src}&download=1`} filename={name} className="btn-icon shrink-0" title="Download" ariaLabel="Download">
        <Download className="size-3.5" />
      </DownloadButton>
    </div>
  );
}

type TemplateVar = { key: string; type?: string; required?: boolean };
type TemplateInfo = {
  key: string;
  name: string;
  description: string | null;
  category: string;
  status?: string;
  variables: TemplateVar[] | null;
  /** Stored media-header URL is an expiring Meta CDN URL → will 131053 on send. */
  mediaBroken?: boolean;
  /** Meta-approved (Vartify) template → deliverable anytime. CRM-authored → free-form
   *  text, delivers only inside the 24h session window. */
  isMetaTemplate?: boolean;
};

const QUICK_REPLIES = [
  "Thank you for reaching out! How can I help you today?",
  "Sure — I'll get back to you shortly with the details.",
  "Could you please share your folio number or PAN so I can check?",
  "Your request has been noted. We'll process it and update you.",
  "Thank you! Is there anything else I can help you with?",
];

function fmtWhen(s?: string | null): string {
  if (!s) return "";
  const d = new Date(s);
  return isNaN(d.getTime()) ? "" : formatDate(d, "dateTime");
}

/** Tiny delivery indicator for an outbound bubble. */
function Ticks({ status }: { status: string }) {
  if (status === "read" || status === "replied") return <CheckCheck className="size-3 text-sky-500" />;
  if (status === "delivered") return <CheckCheck className="size-3 text-muted-foreground" />;
  if (status === "sent" || status === "queued") return <Check className="size-3 text-muted-foreground" />;
  if (status === "failed" || status === "bounced") return <AlertTriangle className="size-3 text-rose-500" />;
  if (status?.startsWith("skipped")) return <AlertTriangle className="size-3 text-amber-500" />;
  return null;
}

export function WhatsAppRelatedList({
  entityType,
  entityId,
  entityName,
  entityPhone,
  fill = false,
}: {
  entityType: "investor" | "lead";
  entityId: string;
  entityName?: string;
  entityPhone?: string | null;
  /** In the pop-up chat: the thread takes the height it is given. */
  fill?: boolean;
}) {
  const toast = useToast();
  const [messages, setMessages] = useState<WaMsg[]>([]);
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [sessionActive, setSessionActive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<Live | null>(null);
  /** Earlier pages, oldest first, prepended by "Load earlier". */
  const [older, setOlder] = useState<{ page: number; messages: ChatMessage[] } | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const stickToEnd = useRef(true);
  const opened = useRef(false);

  const base = `type=${entityType}&id=${entityId}`;

  const loadLive = useCallback(async () => {
    const first = !opened.current;
    const res = await fetch(`/api/comms/whatsapp-chat?${base}${first ? "&read=1" : ""}`, { cache: "no-store" });
    if (res.status === 429) return; // shared firm limit — the next poll catches up
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error ?? "Could not load the WhatsApp chat");
    opened.current = true;
    setLive(j as Live);
  }, [base]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res] = await Promise.all([
        fetch(`/api/comms/whatsapp-thread?${base}`),
        loadLive().catch((e) => setError(e?.message ?? "Could not load the WhatsApp chat")),
      ]);
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Failed to load WhatsApp messages");
      setMessages(j.messages ?? []);
      setTemplates(j.templates ?? []);
      setSessionActive(!!j.sessionActive);
    } catch (e: any) {
      setError(e?.message ?? "Failed to load WhatsApp messages");
    } finally {
      setLoading(false);
    }
  }, [base, loadLive]);

  useEffect(() => {
    opened.current = false;
    setOlder(null);
    load();
  }, [load]);

  // Live chat: refresh every 15 s while the chat itself is on screen — the
  // firm's Vartify token allows 60 calls a minute for everyone together.
  const liveOn = !!live?.connected && !!live.conversationId;
  const rootRef = useRef<HTMLDivElement>(null);
  const onScreen = useRef(true);
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => { onScreen.current = e.isIntersecting; });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!live?.connected) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible" && onScreen.current) loadLive().catch(() => undefined);
    }, 15_000);
    return () => clearInterval(t);
  }, [live?.connected, loadLive]);

  async function loadEarlier() {
    const from = older?.page ?? live?.page ?? 1;
    if (from <= 1) return;
    setLoadingOlder(true);
    stickToEnd.current = false;
    try {
      const res = await fetch(`/api/comms/whatsapp-chat?${base}&page=${from - 1}`, { cache: "no-store" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Could not load earlier messages");
      setOlder((o) => ({ page: from - 1, messages: [...(j.messages ?? []), ...(o?.messages ?? [])] }));
    } catch (e: any) {
      toast.error(e?.message ?? "Could not load earlier messages");
    } finally {
      setLoadingOlder(false);
    }
  }

  /** What the thread shows: Vartify's conversation + the CRM's blocked attempts. */
  const rows = useMemo(() => {
    if (!liveOn) return null;
    const seen = new Set<string>();
    const all = [...(older?.messages ?? []), ...(live?.messages ?? [])].filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)));
    const oldest = all.length ? Date.parse(all[0].at) : 0;
    const blocked = messages
      .filter((m) => m.direction === "outbound" && m.status?.startsWith("skipped") && Date.parse(m.createdAt) >= oldest)
      .map((m) => ({ kind: "blocked" as const, at: m.createdAt, m }));
    return [...all.map((m) => ({ kind: "live" as const, at: m.at, m })), ...blocked].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }, [liveOn, older, live, messages]);

  const shown = rows?.length ?? messages.length;
  useEffect(() => {
    // Keep the newest message in view — unless the user went back to read earlier ones.
    const el = scrollRef.current;
    if (!el) return;
    if (stickToEnd.current) el.scrollTop = el.scrollHeight;
  }, [shown, loading]);

  // Composer state
  const [tab, setTab] = useState<"reply" | "template">("reply");
  const [text, setText] = useState("");
  const [tplKey, setTplKey] = useState("");
  const [vars, setVars] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);

  // Vartify knows the window exactly; the CRM's own record is the fallback.
  const windowOpen = liveOn && live?.windowOpen != null ? live.windowOpen : sessionActive;
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function pickFile(f: File | undefined) {
    if (!f) return;
    if (f.size > ATTACH_MAX_BYTES) return void toast.error("WhatsApp files can be up to 20 MB.");
    if (!ATTACH_ACCEPT.includes(f.type)) return void toast.error("WhatsApp takes photos, videos, audio, PDF and Office files.");
    setFile(f);
  }

  async function sendFile() {
    if (!file) return;
    setSending(true);
    try {
      const fd = new FormData();
      fd.append("type", entityType);
      fd.append("id", entityId);
      fd.append("file", file);
      if (text.trim()) fd.append("caption", text.trim());
      const res = await fetch("/api/comms/whatsapp-chat", { method: "POST", body: fd });
      const j = await res.json().catch(() => ({}));
      if (j.status === "skipped") toast.error(`Blocked: ${j.reason}`);
      else if (!res.ok || j.status === "failed") toast.error(j.error ?? "Could not send the file");
      else {
        toast.success("File sent.");
        setFile(null);
        setText("");
      }
      stickToEnd.current = true;
      load();
    } catch (e: any) {
      toast.error(e?.message ?? "Network error");
    } finally {
      setSending(false);
    }
  }

  // Outside the window, free-form isn't allowed — default to the template tab.
  useEffect(() => {
    setTab(windowOpen ? "reply" : "template");
  }, [windowOpen]);

  const selectedTpl = useMemo(() => templates.find((t) => t.key === tplKey), [templates, tplKey]);
  useEffect(() => {
    if (!selectedTpl) {
      setVars({});
      return;
    }
    const init: Record<string, string> = {};
    (selectedTpl.variables ?? []).forEach((v) => {
      init[v.key] = /name/i.test(v.key) && entityName ? entityName : "";
    });
    setVars(init);
  }, [selectedTpl, entityName]);

  async function send(body: Record<string, unknown>, okMsg: string) {
    setSending(true);
    try {
      const res = await fetch("/api/comms/whatsapp-thread", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: entityType, id: entityId, ...body }),
      });
      const j = await res.json();
      if (!res.ok) {
        toast.error(j.error ?? "Failed to send");
        return;
      }
      if (j.status === "skipped") {
        const reason = String(j.skipped?.reason ?? "compliance / consent / session");
        // If blocked purely on consent, offer a one-click "record consent & resend"
        // (only for clients — consent is keyed to an investor).
        if (/consent/i.test(reason) && entityType === "investor") {
          setBlockedSend({ body, okMsg });
        }
        toast.error(`Blocked: ${reason}`);
        return;
      }
      setBlockedSend(null);
      toast.success(okMsg);
      setText("");
      setTplKey("");
      stickToEnd.current = true;
      load();
      // Vartify's copy of the thread is cached for a few seconds — look again.
      setTimeout(() => loadLive().catch(() => undefined), 6_000);
    } catch (e: any) {
      toast.error(e?.message ?? "Network error");
    } finally {
      setSending(false);
    }
  }

  // A send blocked on consent — surfaced so the RM can record the client's opt-in
  // and immediately retry.
  const [blockedSend, setBlockedSend] = useState<{ body: Record<string, unknown>; okMsg: string } | null>(null);
  const [recording, setRecording] = useState(false);

  async function recordConsentAndResend() {
    if (!blockedSend) return;
    setRecording(true);
    try {
      const res = await fetch("/api/comms/consent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ investorId: entityId, channel: "whatsapp", scope: "all", status: "granted" }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        toast.error(j.error ?? "Could not record consent");
        return;
      }
      toast.success("Consent recorded — resending…");
      const retry = blockedSend;
      setBlockedSend(null);
      await send(retry.body, retry.okMsg);
    } catch (e: any) {
      toast.error(e?.message ?? "Network error");
    } finally {
      setRecording(false);
    }
  }

  const canFreeform = windowOpen && !!entityPhone;

  return (
    <div ref={rootRef} className={fill ? "flex h-full min-h-0 flex-col gap-3" : "space-y-3"}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <MessageCircle className="size-4 text-emerald-600" />
          <span className="font-medium text-foreground">WhatsApp</span>
          {!liveOn && <span className="text-xs">· {messages.length}</span>}
          <span
            className={`text-2xs font-semibold px-1.5 py-0.5 rounded-full border ${windowOpen ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-secondary text-muted-foreground border-border"}`}
            title={windowOpen && live?.windowClosesAt ? `Free replies until ${fmtWhen(live.windowClosesAt)}` : undefined}
          >
            {windowOpen ? "Window open" : "Window closed"}
          </span>
        </div>
        <button type="button" onClick={load} className="btn-icon" title="Refresh" aria-label="Refresh">
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {error ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs px-3 py-2">{error}</div>
      ) : loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground py-6 justify-center">
          <Loader2 className="size-4 animate-spin" /> Loading conversation…
        </div>
      ) : (
        <div
          ref={scrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickToEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          }}
          className={`rounded-xl border border-border bg-secondary/20 p-3 overflow-y-auto scrollbar-thin space-y-2 ${fill ? "min-h-0 flex-1" : "max-h-96"}`}
        >
          {rows ? (
            <>
              {(older?.page ?? live?.page ?? 1) > 1 && (
                <div className="flex justify-center">
                  <button type="button" onClick={loadEarlier} disabled={loadingOlder} className="text-2xs rounded-full border border-border bg-card px-2.5 py-0.5 hover:bg-secondary">
                    {loadingOlder ? "Loading…" : "Load earlier messages"}
                  </button>
                </div>
              )}
              {rows.length === 0 && (
                <div className="text-center text-sm text-muted-foreground py-8">
                  <Inbox className="size-6 mx-auto mb-2 opacity-50" />
                  No WhatsApp messages yet.
                </div>
              )}
              {rows.map((r) => {
                if (r.kind === "blocked") {
                  return (
                    <div key={`c-${r.m.id}`} className="flex justify-end">
                      <div className="max-w-[78%] rounded-2xl rounded-br-sm border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                        <div className="whitespace-pre-wrap break-words">{r.m.text || r.m.templateKey || "(message)"}</div>
                        <div className="mt-0.5 flex items-center justify-end gap-1 text-2xs">
                          <AlertTriangle className="size-3" /> Not sent{r.m.statusReason ? ` — ${r.m.statusReason}` : ""} · {fmtWhen(r.m.createdAt)}
                        </div>
                      </div>
                    </div>
                  );
                }
                const m = r.m;
                const out = m.direction === "outbound";
                const who = out ? m.senderName ?? (m.sentBy ? SENT_BY[m.sentBy] : null) : null;
                const src = `/api/comms/whatsapp-chat/media?${base}&msg=${encodeURIComponent(m.id)}`;
                return (
                  <div key={`v-${m.id}`} className={`flex ${out ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-[78%] space-y-1 rounded-2xl px-3 py-2 text-sm shadow-sm ${out ? "bg-emerald-600 text-white rounded-br-sm" : "bg-card border border-border rounded-bl-sm"}`}>
                      {m.media && (
                        <MediaBlock
                          m={m}
                          src={src}
                          out={out}
                          onLoad={() => { const el = scrollRef.current; if (el && stickToEnd.current) el.scrollTop = el.scrollHeight; }}
                        />
                      )}
                      {(m.text || !m.media) && (
                        <div className="whitespace-pre-wrap break-words">{m.text || <span className="italic opacity-70">({m.template ?? m.type})</span>}</div>
                      )}
                      <div className={`flex flex-wrap items-center gap-1 text-2xs ${out ? "text-emerald-50/80 justify-end" : "text-muted-foreground"}`}>
                        {who && <span className="font-medium">{who} ·</span>}
                        {m.template && <span className="opacity-80">{m.template}</span>}
                        <span>{fmtWhen(m.at)}</span>
                        {out && <Ticks status={m.status} />}
                      </div>
                      {out && m.status === "failed" && m.error && <div className="text-2xs text-rose-100">{m.error}</div>}
                    </div>
                  </div>
                );
              })}
            </>
          ) : messages.length === 0 ? (
            <div className="text-center text-sm text-muted-foreground py-8">
              <Inbox className="size-6 mx-auto mb-2 opacity-50" />
              No WhatsApp messages yet.
            </div>
          ) : (
            messages.map((m) => {
              const out = m.direction === "outbound";
              return (
                <div key={m.id} className={`flex ${out ? "justify-end" : "justify-start"}`}>
                  <div className={`max-w-[78%] rounded-2xl px-3 py-2 text-sm shadow-sm ${out ? "bg-emerald-600 text-white rounded-br-sm" : "bg-card border border-border rounded-bl-sm"}`}>
                    <div className="whitespace-pre-wrap break-words">{m.text || <span className="italic opacity-70">(no content)</span>}</div>
                    <div className={`mt-0.5 flex items-center gap-1 text-2xs ${out ? "text-emerald-50/80 justify-end" : "text-muted-foreground"}`}>
                      {m.templateKey && <span className="opacity-80">{m.templateKey}</span>}
                      <span>{fmtWhen(m.createdAt)}</span>
                      {out && <Ticks status={m.status} />}
                    </div>
                    {out && m.status?.startsWith("skipped") && m.statusReason && (
                      <div className="text-2xs text-amber-100/90 mt-0.5">{m.statusReason}</div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Composer */}
      <FileDrop label="Drop to send"><div className="rounded-xl border border-border bg-card p-3 space-y-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTab("reply")}
            disabled={!canFreeform}
            className={`text-xs font-medium px-2.5 py-1 rounded-md transition ${tab === "reply" ? "bg-emerald-600 text-white" : "border border-border hover:bg-secondary"} disabled:opacity-40 disabled:cursor-not-allowed`}
            title={canFreeform ? "" : "Free-form replies are only allowed within 24h of the client's last message"}
          >
            Reply
          </button>
          <button
            type="button"
            onClick={() => setTab("template")}
            className={`text-xs font-medium px-2.5 py-1 rounded-md transition ${tab === "template" ? "bg-emerald-600 text-white" : "border border-border hover:bg-secondary"}`}
          >
            Template
          </button>
          <span className="text-2xs text-muted-foreground ml-1 truncate">To: {entityPhone || "— no number —"}</span>
        </div>

        {tab === "reply" ? (
          canFreeform ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1">
                {QUICK_REPLIES.map((q, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setText(q)}
                    className="inline-flex items-center gap-1 text-2xs rounded-full border border-border bg-secondary/40 px-2 py-0.5 hover:bg-secondary"
                  >
                    <Zap className="size-2.5 text-emerald-600" /> {q.length > 32 ? q.slice(0, 32) + "…" : q}
                  </button>
                ))}
              </div>
              {file && (
                <div className="flex items-center gap-2 rounded-lg border border-border bg-secondary/40 px-2.5 py-1.5 text-xs">
                  <FileText className="size-3.5 shrink-0 text-emerald-600" />
                  <span className="min-w-0 flex-1 truncate">{file.name}</span>
                  <button type="button" onClick={() => setFile(null)} className="btn-icon" title="Remove file" aria-label="Remove file">
                    <X className="size-3.5" />
                  </button>
                </div>
              )}
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={3}
                placeholder={file ? "Add a caption (optional)…" : "Type a reply…"}
                aria-label={file ? "Caption" : "Reply"}
                className="input-base w-full resize-none"
              />
              <div className="flex items-center justify-between gap-2">
                {liveOn ? (
                  <>
                    <input
                      ref={fileRef}
                      type="file"
                      accept={ATTACH_ACCEPT.join(",")}
                      className="hidden"
                      aria-label="Attach a file"
                      onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ""; }}
                    />
                    <button type="button" onClick={() => fileRef.current?.click()} className="btn-ghost text-xs" title="Attach a photo, PDF or document (up to 20 MB)">
                      <Paperclip className="size-3.5" /> Attach
                    </button>
                  </>
                ) : <span />}
                <button
                  type="button"
                  onClick={() => (file ? sendFile() : send({ text }, "Reply sent."))}
                  disabled={sending || (!file && !text.trim())}
                  className="btn-primary text-sm"
                >
                  {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                  {sending ? "Sending…" : file ? "Send file" : "Send reply"}
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-xs px-3 py-2">
              The 24-hour reply window is closed. Send an approved <b>template</b> to reopen the conversation.
            </div>
          )
        ) : (
          <div className="space-y-2">
            {templates.length === 0 ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-xs px-3 py-2">
                No WhatsApp templates yet. Create one under Templates → New (channel: WhatsApp).
              </div>
            ) : (
              <Select
                value={tplKey}
                onChange={setTplKey}
                placeholder="Select a template…"
                searchable
                searchPlaceholder="Search templates…"
                options={templates.map((t) => ({
                  value: t.key,
                  label: `${t.isMetaTemplate ? "✅ " : "✏ "}${t.status && t.status !== "approved" ? `${t.name} (${t.status.replace(/_/g, " ")})` : t.name}${t.mediaBroken ? "  ⚠ media expired" : ""}`,
                }))}
              />
            )}
            {selectedTpl && (selectedTpl.variables ?? []).length > 0 && (
              <div className="space-y-2">
                {(selectedTpl.variables ?? []).map((v) => (
                  <label key={v.key} className="block">
                    <div className="text-2xs font-medium mb-0.5">
                      {v.key.replace(/_/g, " ")}
                      {v.required && <span className="text-rose-600"> *</span>}
                    </div>
                    <input value={vars[v.key] ?? ""} onChange={(e) => setVars((s) => ({ ...s, [v.key]: e.target.value }))} className="input-base" />
                  </label>
                ))}
              </div>
            )}
            {selectedTpl?.mediaBroken && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                ⚠ This template's header image/video link has <span className="font-medium">expired</span> on Meta's
                side (error 131053). Re-upload the sample media for this template in the Vartify console, then{" "}
                <span className="font-medium">Fetch from WhatsApp</span> again — otherwise the send will fail.
              </div>
            )}
            {selectedTpl && selectedTpl.isMetaTemplate === false && !windowOpen && (
              <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                ⚠ <span className="font-medium">This is a CRM template, not a Meta-approved WhatsApp template.</span>{" "}
                It sends as free-form text, which WhatsApp <span className="font-medium">only delivers within 24h of
                the client messaging you</span>. This client has no open chat, so it will show “sent” but{" "}
                <span className="font-medium">won't be delivered</span>. Pick a ✅ Meta-approved template (fetched
                from WhatsApp) for proactive sends.
              </div>
            )}
            {blockedSend && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center justify-between gap-3">
                <span>
                  Blocked — this client hasn’t opted in to WhatsApp. If they’ve agreed to receive messages from
                  you, record their consent and resend.
                </span>
                <button
                  type="button"
                  onClick={recordConsentAndResend}
                  disabled={recording}
                  className="btn-primary text-xs whitespace-nowrap"
                >
                  {recording ? <Loader2 className="size-3.5 animate-spin" /> : null}
                  {recording ? "Recording…" : "Record consent & resend"}
                </button>
              </div>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => send({ templateKey: tplKey, variables: vars }, "WhatsApp sent.")}
                disabled={sending || !tplKey || !entityPhone}
                className="btn-primary text-sm"
              >
                {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                {sending ? "Sending…" : "Send template"}
              </button>
            </div>
          </div>
        )}
      </div></FileDrop>
    </div>
  );
}
