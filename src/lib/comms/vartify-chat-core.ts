/**
 * Vartify chat — the pure half (browser-safe, tested).
 *
 * Vartify has no embeddable inbox: its own Zoho extension is a small chat
 * screen over the public API, and so is ours (lib/comms/vartify-chat.ts on the
 * server, components/comms/WhatsAppRelatedList.tsx in the page). These helpers
 * turn Vartify's message rows into what the chat draws, pick a contact by
 * phone, and say when the 24-hour reply window closes.
 *
 * API reference (Vartify support, 2026-12-17):
 *   GET  /contacts?search=<digits>                       → contacts
 *   GET  /conversations?contact_id=<id>                  → conversations (window_open, last_inbound_at)
 *   GET  /conversations/{id}/messages?latest=1&per_page  → messages, oldest first, paged
 *   GET  /conversations/{id}                             → window_open
 *   POST /conversations/{id}/read                        → clear unread + blue ticks
 *   POST /conversations/{id}/attachment (multipart file, caption)
 *   GET  /messages/{id}/media                            → redirect to the stored file
 */

export type ChatMedia = {
  type: "image" | "video" | "audio" | "document" | "sticker" | string;
  filename: string | null;
  caption: string | null;
  mimeType: string | null;
};

export type ChatMessage = {
  /** Vartify's message id (numeric, as a string). */
  id: string;
  direction: "inbound" | "outbound";
  type: string;
  text: string;
  status: string;
  /** human · bot · automation · broadcast */
  sentBy: string | null;
  /** The agent who sent it from the inbox / app / CRM. */
  senderName: string | null;
  at: string;
  media: ChatMedia | null;
  error: string | null;
  template: string | null;
  /** WhatsApp's id (wamid…) — what the CRM keys its own rows on. */
  providerMessageId: string | null;
};

const str = (v: unknown): string | null => (v == null || v === "" ? null : String(v));

/** One Vartify message row → the chat's shape. Never throws on odd input. */
export function toChatMessage(m: any): ChatMessage | null {
  if (!m || m.id == null) return null;
  const direction = String(m.direction ?? "").toLowerCase() === "in" ? "inbound" : "outbound";
  const media = m.media && typeof m.media === "object"
    ? {
        type: String(m.media.type ?? m.type ?? "document"),
        filename: str(m.media.filename),
        caption: str(m.media.caption),
        mimeType: str(m.media.mime_type),
      }
    : null;
  const tpl = m.template && typeof m.template === "object" ? str(m.template.name) : str(m.template);
  const err = m.error && typeof m.error === "object"
    ? [m.error.code, m.error.message].filter(Boolean).join(": ") || null
    : str(m.error);
  return {
    id: String(m.id),
    direction,
    type: String(m.type ?? (media ? media.type : "text")),
    text: String(m.body ?? media?.caption ?? ""),
    status: String(m.status ?? (direction === "inbound" ? "delivered" : "sent")).toLowerCase(),
    sentBy: str(m.sent_by),
    senderName: str(m.sender_name),
    at: String(m.sent_at ?? m.created_at ?? ""),
    media,
    error: err,
    template: tpl,
    providerMessageId: str(m.provider_message_id),
  };
}

/** The key the CRM stores a Vartify message under (communications.external_id). */
export function vartifyExternalId(m: Pick<ChatMessage, "id" | "providerMessageId">): string {
  return m.providerMessageId ?? `vartify:${m.id}`;
}

/** Last ten digits — how a CRM number and a Vartify number are compared. */
export function phoneKey(raw: string | null | undefined): string {
  const d = String(raw ?? "").replace(/\D/g, "");
  return d.length > 10 ? d.slice(-10) : d;
}

/** The contact whose number is this one (search can return near matches). */
export function pickContact(contacts: any[], phone: string): any | null {
  const want = phoneKey(phone);
  if (want.length < 7) return null;
  return (contacts ?? []).find((c) => phoneKey(c?.phone_e164 ?? c?.phone) === want) ?? null;
}

/** The WhatsApp conversation to show: the one with the latest activity. */
export function pickConversation(convs: any[]): any | null {
  const wa = (convs ?? []).filter((c) => !c?.channel || String(c.channel).toLowerCase() === "whatsapp");
  const at = (c: any) => Date.parse(c?.last_message_at ?? c?.last_inbound_at ?? c?.updated_at ?? c?.created_at ?? "") || 0;
  return wa.sort((a, b) => at(b) - at(a))[0] ?? null;
}

/** When the free-form window closes (last inbound + 24 h), or null. */
export function windowClosesAt(lastInboundAt: string | null | undefined): string | null {
  const t = Date.parse(lastInboundAt ?? "");
  return Number.isFinite(t) ? new Date(t + 24 * 3600_000).toISOString() : null;
}

/** What an inbound file reads as in the CRM's history and notifications. */
export function chatMessageSummary(m: ChatMessage): string {
  if (!m.media) return m.text;
  const label = { image: "Photo", video: "Video", audio: "Voice note", document: "Document", sticker: "Sticker" }[m.media.type] ?? "File";
  return m.text ? `[${label}] ${m.text}` : `[${label}]`;
}

/** Files an agent may send from the CRM (Vartify: 20 MB, images/video/audio/PDF/Office). */
/** One row of Vartify's GET /conversations (the workspace's chats, newest first). */
export type VartifyConversation = {
  conversationId: number;
  phone: string;
  name: string | null;
  unread: number;
  lastAt: string | null;
  lastDirection: "inbound" | "outbound" | null;
  lastBody: string;
  lastStatus: string | null;
};

export function toConversationSummary(c: any): VartifyConversation | null {
  if (!c || c.id == null) return null;
  if (c.channel && String(c.channel).toLowerCase() !== "whatsapp") return null;
  const phone = str(c.contact?.phone_e164) ?? str(c.phone_e164);
  if (!phone) return null;
  const lm = c.last_message && typeof c.last_message === "object" ? c.last_message : null;
  const dir = lm?.direction == null ? null : String(lm.direction).toLowerCase() === "in" ? "inbound" : "outbound";
  return {
    conversationId: Number(c.id),
    phone,
    name: str(c.contact?.name),
    unread: Math.max(0, Number(c.unread_count ?? 0) || 0),
    lastAt: str(lm?.sent_at) ?? str(c.last_message_at),
    lastDirection: dir,
    lastBody: String(lm?.body ?? ""),
    lastStatus: str(lm?.status),
  };
}

export const ATTACH_MAX_BYTES = 20 * 1024 * 1024;
export const ATTACH_ACCEPT = [
  "image/jpeg", "image/png", "image/webp",
  "video/mp4", "video/3gpp",
  "audio/mpeg", "audio/ogg", "audio/aac", "audio/mp4",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
];

/**
 * True when a webhook link is this CRM's own Vartify endpoint for this firm:
 * path /api/webhooks/vartify on one of our hosts, naming this firm or none
 * (the old platform-wide link). Another firm's link is never ours to delete.
 */
export function isOwnWebhookUrl(link: string, tenantId: string, ourHosts: string[]): boolean {
  let u: URL;
  try { u = new URL(link); } catch { return false; }
  if (u.pathname.replace(/\/+$/, "") !== "/api/webhooks/vartify") return false;
  const firm = u.searchParams.get("firm");
  if (firm && firm !== tenantId) return false;
  const host = u.hostname.toLowerCase();
  return ourHosts.some((h) => {
    const x = h.toLowerCase();
    return x.startsWith(".") ? host.endsWith(x) : host === x;
  });
}
