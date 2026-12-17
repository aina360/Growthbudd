/**
 * Open the CRM's WhatsApp chat (WhatsAppChatHost, mounted once in the dashboard
 * layout) from anywhere: a WhatsApp icon beside a client or lead calls
 * `openWhatsAppChat`. Plain module — no React — so any component can import it.
 */

export const OPEN_WA_CHAT_EVENT = "aina:open-whatsapp-chat";

export type WaChatTarget = { type: "investor" | "lead"; id: string; name: string; phone?: string | null };

export function openWhatsAppChat(t: WaChatTarget): void {
  if (typeof window === "undefined" || !t.id) return;
  window.dispatchEvent(new CustomEvent<WaChatTarget>(OPEN_WA_CHAT_EVENT, { detail: t }));
}

let enabled: Promise<boolean> | null = null;

/** Is the firm's WhatsApp chat on for this person? Asked once per page load. */
export function whatsappChatEnabled(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  enabled ??= fetch("/api/comms/whatsapp-chat/status")
    .then((r) => (r.ok ? r.json() : { enabled: false }))
    .then((j) => !!j?.enabled)
    .catch(() => false);
  return enabled;
}
