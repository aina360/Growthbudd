/**
 * Vartify chat — the server half: read a client's WhatsApp conversation from
 * Vartify, send a file into it, mark it read, and stream a message's file.
 *
 * Always called from the CRM's server with the FIRM's saved token (Settings →
 * Integrations); the browser never sees it (Vartify's own advice).
 *
 * Rate limit: Vartify allows 60 calls a minute per token, and the token is the
 * firm's — every RM shares it. So the contact → conversation lookup is cached
 * for 10 minutes and a conversation's newest page for 5 seconds, shared by
 * every viewer in this process; the chat polls one call at a time.
 */

import axios from "axios";
import type { Tx } from "@/db/client";
import { getTenantIntegration } from "./integrations";
import { authHeaders, describeError, toApiBase } from "./adapters/vartify";
import { pickContact, pickConversation, toChatMessage, phoneKey, toConversationSummary, type ChatMessage, type VartifyConversation } from "./vartify-chat-core";

export type VartifyCfg = { apiKey: string; baseUrl: string };

/** The firm's Vartify token, else the platform's (env), else null = not connected. */
export async function vartifyConfigFor(tx: Tx, tenantId: string): Promise<VartifyCfg | null> {
  const row = await getTenantIntegration(tx, tenantId, "vartify");
  const apiKey = row?.config.apiKey || process.env.VARTIFY_API_TOKEN || process.env.VARTIFY_API_KEY;
  if (!apiKey) return null;
  return { apiKey, baseUrl: toApiBase(row?.config.webhookUrl ?? process.env.VARTIFY_BASE_URL) };
}

class VartifyError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

async function call<T = any>(cfg: VartifyCfg, method: "get" | "post" | "delete", path: string, data?: unknown, timeout = 15_000): Promise<T> {
  try {
    const res = await axios.request({
      method,
      url: `${cfg.baseUrl}${path}`,
      data,
      timeout,
      headers: { ...authHeaders(cfg.apiKey), ...(data && !(data instanceof FormData) ? { "Content-Type": "application/json" } : {}) },
    });
    return res.data as T;
  } catch (err: any) {
    const status = err?.response?.status as number | undefined;
    if (status === 429) throw new VartifyError("WhatsApp is busy (Vartify rate limit) — trying again in a moment.", 429);
    if (status === 401 || status === 403) throw new VartifyError("Vartify refused the firm's token — check it in Settings → Integrations (it needs contacts:read, conversations:read, messages:write and webhooks:write).", status);
    throw new VartifyError(`Vartify: ${describeError(err)}`, status);
  }
}

const list = (d: any): any[] => (Array.isArray(d) ? d : Array.isArray(d?.data) ? d.data : []);

// ── tiny per-process caches ──────────────────────────────────────────
type Entry<T> = { at: number; v: T };
const convCache = new Map<string, Entry<{ conversationId: number | null; contactId: number | null }>>();
const pageCache = new Map<string, Entry<ThreadPage>>();
/** Message ids seen in each conversation — the media route only streams these. */
const seenIds = new Map<string, Entry<Set<string>>>();
/** The reply window changes at most when the client writes — re-read it once a minute. */
const windowCache = new Map<string, Entry<{ windowOpen: boolean | null; lastInboundAt: string | null }>>();
const WINDOW_TTL = 60_000;
const CONV_TTL = 10 * 60_000;
const PAGE_TTL = 5_000;
const SEEN_TTL = 6 * 3600_000;

function fresh<T>(m: Map<string, Entry<T>>, k: string, ttl: number): T | undefined {
  const e = m.get(k);
  if (e && Date.now() - e.at < ttl) return e.v;
  if (e) m.delete(k);
  return undefined;
}
function put<T>(m: Map<string, Entry<T>>, k: string, v: T) {
  if (m.size > 2000) m.delete(m.keys().next().value as string);
  m.set(k, { at: Date.now(), v });
}

/** The conversation for this number in the firm's Vartify workspace (or nulls). */
export async function findConversation(
  cfg: VartifyCfg, tenantId: string, phone: string, opts: { fresh?: boolean } = {},
): Promise<{ conversationId: number | null; contactId: number | null }> {
  const key = `${tenantId}:${phoneKey(phone)}`;
  const hit = opts.fresh ? undefined : fresh(convCache, key, CONV_TTL);
  if (hit && hit.conversationId) return hit;
  const contacts = list(await call(cfg, "get", `/contacts?search=${encodeURIComponent(phoneKey(phone))}`));
  const contact = pickContact(contacts, phone);
  if (!contact) {
    const none = { conversationId: null, contactId: null };
    put(convCache, key, none);
    return none;
  }
  const convs = list(await call(cfg, "get", `/conversations?contact_id=${encodeURIComponent(String(contact.id))}`));
  const conv = pickConversation(convs);
  const out = { conversationId: conv ? Number(conv.id) : null, contactId: Number(contact.id) };
  put(convCache, key, out);
  return out;
}

export type ThreadPage = {
  messages: ChatMessage[];
  page: number;
  lastPage: number;
  windowOpen: boolean | null;
  lastInboundAt: string | null;
};

/** One page of the conversation. No page = the newest one (`latest=1`). */
export async function loadThread(
  cfg: VartifyCfg, tenantId: string, conversationId: number, page?: number,
): Promise<ThreadPage> {
  const key = `${tenantId}:${conversationId}:${page ?? "latest"}`;
  const hit = fresh(pageCache, key, PAGE_TTL);
  if (hit) return hit;
  const q = page ? `page=${page}&per_page=50` : "latest=1&per_page=50";
  const wk = `${tenantId}:${conversationId}`;
  const knownWindow = page ? null : fresh(windowCache, wk, WINDOW_TTL);
  const [msgs, conv] = await Promise.all([
    call(cfg, "get", `/conversations/${conversationId}/messages?${q}`),
    // The window only matters for the newest page (the composer reads it).
    page || knownWindow ? Promise.resolve(null) : call(cfg, "get", `/conversations/${conversationId}`).catch(() => null),
  ]);
  const messages = list(msgs).map(toChatMessage).filter((m): m is ChatMessage => !!m);
  const c = conv?.data ?? conv;
  let win = knownWindow ?? {
    windowOpen: c && typeof c.window_open === "boolean" ? c.window_open : null,
    lastInboundAt: c?.last_inbound_at ?? null,
  };
  // A customer message newer than the cached window opens it at once.
  const newestIn = [...messages].reverse().find((m) => m.direction === "inbound")?.at ?? null;
  if (newestIn && (!win.lastInboundAt || Date.parse(newestIn) > Date.parse(win.lastInboundAt))) {
    win = { windowOpen: Date.now() - Date.parse(newestIn) < 24 * 3600_000, lastInboundAt: newestIn };
  }
  if (!page && (conv || knownWindow)) put(windowCache, wk, win);
  const out: ThreadPage = {
    messages,
    page: Number(msgs?.meta?.current_page ?? page ?? 1),
    lastPage: Number(msgs?.meta?.last_page ?? 1),
    windowOpen: win.windowOpen,
    lastInboundAt: win.lastInboundAt,
  };
  put(pageCache, key, out);
  const sk = `${tenantId}:${conversationId}`;
  const seen = fresh(seenIds, sk, SEEN_TTL) ?? new Set<string>();
  for (const m of messages) if (m.media) seen.add(m.id);
  put(seenIds, sk, seen);
  return out;
}

/** Forget the cached newest page (after a send, so the next poll shows it). */
export function invalidateThread(tenantId: string, conversationId: number | null) {
  if (conversationId) pageCache.delete(`${tenantId}:${conversationId}:latest`);
}

/** Clear unread in Vartify and send the customer blue ticks. Best effort. */
export async function markConversationRead(cfg: VartifyCfg, conversationId: number, tenantId?: string): Promise<void> {
  await call(cfg, "post", `/conversations/${conversationId}/read`).catch(() => undefined);
  // The unread count on WhatsApp Chats clears at once, not after the cache.
  if (tenantId) convListCache.delete(tenantId);
}

/** The firm's chats as Vartify lists them, shared by everyone for 30 s (one
 *  token's 60 calls a minute serve the whole firm). */
const convListCache = new Map<string, Entry<VartifyConversation[]>>();
const CONV_LIST_TTL = 30_000;
const CONV_LIST_MAX = 50;

export async function listConversations(cfg: VartifyCfg, tenantId: string): Promise<VartifyConversation[]> {
  const hit = fresh(convListCache, tenantId, CONV_LIST_TTL);
  if (hit) return hit;
  const out: VartifyConversation[] = [];
  // per_page is honoured once Vartify ships it (max 100); until then 25 a page.
  let path = `/conversations?per_page=${CONV_LIST_MAX}`;
  for (let i = 0; i < 3 && path && out.length < CONV_LIST_MAX; i++) {
    const r = await call(cfg, "get", path);
    for (const c of list(r)) {
      const v = toConversationSummary(c);
      if (v) out.push(v);
    }
    const next = r?.meta?.next_cursor;
    path = next ? `/conversations?per_page=${CONV_LIST_MAX}&cursor=${encodeURIComponent(String(next))}` : "";
  }
  const v = out.slice(0, CONV_LIST_MAX);
  put(convListCache, tenantId, v);
  return v;
}

/** Send a file the agent picked (Vartify: multipart `file` + optional `caption`). */
export async function sendAttachment(
  cfg: VartifyCfg,
  conversationId: number,
  file: { bytes: Buffer; name: string; type: string },
  caption?: string,
  sentBy?: string,
): Promise<{ id: string | null; providerMessageId: string | null; status: string }> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.name);
  if (caption) form.append("caption", caption);
  // The name Vartify's inbox shows as the sender (else the token's owner, "API").
  if (sentBy) form.append("sent_by", sentBy);
  const res = await call(cfg, "post", `/conversations/${conversationId}/attachment`, form, 60_000);
  const d = res?.data ?? res ?? {};
  return {
    id: d.id != null ? String(d.id) : null,
    providerMessageId: d.provider_message_id ?? null,
    status: String(d.status ?? "sent").toLowerCase(),
  };
}

/** One message, found in the conversation's newest pages (webhook + media checks). */
export async function findMessage(
  cfg: VartifyCfg, tenantId: string, conversationId: number, messageId: string, pages = 3,
): Promise<ChatMessage | null> {
  let page: ThreadPage = await loadThread(cfg, tenantId, conversationId);
  for (let i = 0; ; i++) {
    const m = page.messages.find((x) => x.id === messageId);
    if (m) return m;
    const prev = page.page - 1;
    if (i + 1 >= pages || prev < 1) return null;
    page = await loadThread(cfg, tenantId, conversationId, prev);
  }
}

/** Is this message one of this conversation's files? (cache first, then look). */
export async function messageInConversation(
  cfg: VartifyCfg, tenantId: string, conversationId: number, messageId: string,
): Promise<boolean> {
  if (fresh(seenIds, `${tenantId}:${conversationId}`, SEEN_TTL)?.has(messageId)) return true;
  const m = await findMessage(cfg, tenantId, conversationId, messageId, 5);
  return !!m?.media;
}

/** The phone number behind a conversation (the webhook carries only its id). */
export async function conversationPhone(cfg: VartifyCfg, conversationId: number): Promise<string | null> {
  const conv = await call(cfg, "get", `/conversations/${conversationId}`);
  const c = conv?.data ?? conv;
  const direct = c?.contact?.phone_e164 ?? c?.contact?.phone ?? c?.phone_e164 ?? null;
  if (direct) return String(direct);
  if (c?.contact_id == null) return null;
  const contact = await call(cfg, "get", `/contacts/${encodeURIComponent(String(c.contact_id))}`);
  const k = contact?.data ?? contact;
  return k?.phone_e164 ? String(k.phone_e164) : k?.phone ? String(k.phone) : null;
}

/** Download a message's file (Vartify redirects to its stored copy). */
export async function fetchMedia(
  cfg: VartifyCfg, messageId: string,
): Promise<{ bytes: Buffer; contentType: string; filename: string | null }> {
  try {
    const res = await axios.get(`${cfg.baseUrl}/messages/${encodeURIComponent(messageId)}/media`, {
      responseType: "arraybuffer",
      timeout: 60_000,
      maxContentLength: 100 * 1024 * 1024,
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
    });
    const cd = String(res.headers["content-disposition"] ?? "");
    const fn = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd)?.[1] ?? null;
    return {
      bytes: Buffer.from(res.data),
      contentType: String(res.headers["content-type"] ?? "application/octet-stream"),
      filename: fn ? decodeURIComponent(fn) : null,
    };
  } catch (err: any) {
    throw new VartifyError(`Vartify file: ${describeError(err)}`, err?.response?.status);
  }
}

/** The events the CRM handles (lib: app/api/webhooks/vartify). */
export const WEBHOOK_EVENTS = ["message.received", "message.sent", "message.status"] as const;

/**
 * Point the firm's Vartify workspace at the CRM: create a webhook for
 * WEBHOOK_EVENTS (Vartify shows its whsec_ secret only in this answer), then
 * delete any older webhook of this token's user that points at this CRM
 * (`isOurs`: the same link, or another of our addresses for this firm), so a
 * message never arrives twice. Webhooks elsewhere are reported, never touched.
 * Needs the webhooks:write permission on the token.
 */
export async function registerWebhook(
  cfg: VartifyCfg, url: string, isOurs: (otherUrl: string) => boolean = (u) => u === url,
): Promise<{ id: string; secret: string; removed: number; others: string[] }> {
  let existing: any[] = [];
  try {
    existing = list(await call(cfg, "get", "/webhooks"));
  } catch (e) {
    if (e instanceof VartifyError && e.status === 403) throw webhooksPermission();
    throw e;
  }
  let created: any;
  try {
    created = await call(cfg, "post", "/webhooks", { url, events: [...WEBHOOK_EVENTS], description: "Aina CRM" });
  } catch (e) {
    if (e instanceof VartifyError && e.status === 403) throw webhooksPermission();
    throw e;
  }
  const d = created?.data ?? created ?? {};
  const secret = typeof d.secret === "string" ? d.secret : "";
  if (!secret || d.id == null) throw new VartifyError("Vartify did not return the webhook's secret — try again.", 502);
  let removed = 0;
  const others: string[] = [];
  for (const w of existing) {
    if (w?.id == null || String(w.id) === String(d.id)) continue;
    if (w.url && isOurs(String(w.url))) {
      await call(cfg, "delete", `/webhooks/${w.id}`).then(() => removed++, () => undefined);
    } else if (w.url) {
      others.push(String(w.url));
    }
  }
  return { id: String(d.id), secret, removed, others };
}

function webhooksPermission() {
  return new VartifyError("The firm's Vartify token needs the webhooks:write permission to connect incoming messages. Add it in Vartify → Settings → API Tokens (or create a token with it), save it here, and try again.", 403);
}

export { VartifyError };
export { isOwnWebhookUrl } from "./vartify-chat-core";
