import { describe, expect, it } from "vitest";
import { toConversationSummary, isOwnWebhookUrl,
  chatMessageSummary, phoneKey, pickContact, pickConversation, toChatMessage, vartifyExternalId, windowClosesAt,
} from "@/lib/comms/vartify-chat-core";

// Vartify's documented sample rows (support reply, 2026-12-17).
const OUT = {
  id: 48190, conversation_id: 912, direction: "out", channel: "whatsapp", type: "text",
  body: "Hello! Your demo is booked for 3 pm.", status: "read", provider_message_id: "wamid.A",
  sent_by: "human", sender_name: "Riya Shah", sent_at: "2026-12-17T09:30:02+00:00", media: null, error: null, template: null,
};
const IN_DOC = {
  id: 48211, conversation_id: 912, direction: "in", channel: "whatsapp", type: "document", body: "Signed form",
  status: "delivered", provider_message_id: "wamid.B", sent_by: "human", sender_name: null,
  sent_at: "2026-12-17T09:41:12+00:00",
  media: { type: "document", filename: null, caption: null, mime_type: null, url: "https://vartify.in/api/v1/messages/48211/media", preview_url: null },
  error: null, template: null,
};

describe("Vartify chat messages", () => {
  it("maps an agent's reply", () => {
    const m = toChatMessage(OUT)!;
    expect(m).toMatchObject({ id: "48190", direction: "outbound", text: OUT.body, status: "read", senderName: "Riya Shah", media: null });
    expect(vartifyExternalId(m)).toBe("wamid.A");
  });

  it("maps a customer's document and never keeps Vartify's file URL", () => {
    const m = toChatMessage(IN_DOC)!;
    expect(m.direction).toBe("inbound");
    expect(m.media).toEqual({ type: "document", filename: null, caption: null, mimeType: null });
    expect(JSON.stringify(m)).not.toContain("vartify.in");
    expect(chatMessageSummary(m)).toBe("[Document] Signed form");
  });

  it("keys a message without a WhatsApp id on Vartify's id", () => {
    expect(vartifyExternalId(toChatMessage({ ...OUT, provider_message_id: null })!)).toBe("vartify:48190");
  });

  it("reads a failure and a template", () => {
    const m = toChatMessage({ ...OUT, status: "failed", error: { code: 131047, message: "Re-engagement message" }, template: { name: "sip_reminder", language: "en" } })!;
    expect(m.error).toBe("131047: Re-engagement message");
    expect(m.template).toBe("sip_reminder");
  });

  it("ignores rows without an id", () => {
    expect(toChatMessage(null)).toBeNull();
    expect(toChatMessage({ body: "x" })).toBeNull();
  });
});

describe("finding the conversation", () => {
  it("matches numbers on their last ten digits", () => {
    expect(phoneKey("+91 98765-43210")).toBe("9876543210");
    const contacts = [{ id: 1, phone_e164: "+919876543211" }, { id: 2, phone_e164: "+919876543210" }];
    expect(pickContact(contacts, "9876543210")?.id).toBe(2);
    expect(pickContact(contacts, "09876543210")?.id).toBe(2);
    expect(pickContact(contacts, "12345")).toBeNull();
  });

  it("takes the WhatsApp conversation with the latest activity", () => {
    const c = pickConversation([
      { id: 1, channel: "whatsapp", last_inbound_at: "2026-12-01T00:00:00Z" },
      { id: 2, channel: "messenger", last_inbound_at: "2026-12-17T00:00:00Z" },
      { id: 3, channel: "whatsapp", last_inbound_at: "2026-12-16T00:00:00Z" },
    ]);
    expect(c?.id).toBe(3);
    expect(pickConversation([])).toBeNull();
  });

  it("closes the window 24 hours after the last inbound", () => {
    expect(windowClosesAt("2026-12-17T09:41:12+00:00")).toBe("2026-12-18T09:41:12.000Z");
    expect(windowClosesAt(null)).toBeNull();
  });
});

describe("toConversationSummary", () => {
  it("reads Vartify's conversation list row", () => {
    const v = toConversationSummary({
      id: 412, channel: "whatsapp", unread_count: 2, last_message_at: "2026-12-17T10:42:05+00:00",
      contact: { id: 9051, name: "Priya Shah", phone_e164: "+919876543210" },
      last_message: { body: "Is this still available?", direction: "in", status: "delivered", sent_at: "2026-12-17T10:42:05+00:00" },
    });
    expect(v).toMatchObject({ conversationId: 412, phone: "+919876543210", unread: 2, lastDirection: "inbound", lastBody: "Is this still available?" });
  });
  it("skips other channels and rows with no number", () => {
    expect(toConversationSummary({ id: 1, channel: "instagram", contact: { phone_e164: "+911" } })).toBeNull();
    expect(toConversationSummary({ id: 2, channel: "whatsapp", contact: { name: "x" } })).toBeNull();
  });
});

describe("isOwnWebhookUrl", () => {
  const T = "1659badb-92a3-41fb-b56f-50e109bb622f";
  const hosts = ["crm.ainatech.in", ".ainatech.in", "ainatech.in", "crm.firm.example"];
  it("replaces our old and current links for this firm", () => {
    expect(isOwnWebhookUrl("https://ainacrm.ainatech.in/api/webhooks/vartify", T, hosts)).toBe(true);
    expect(isOwnWebhookUrl(`https://crm.ainatech.in/api/webhooks/vartify?firm=${T}`, T, hosts)).toBe(true);
    expect(isOwnWebhookUrl("https://crm.firm.example/api/webhooks/vartify/", T, hosts)).toBe(true);
  });
  it("never touches another firm, another path or another host", () => {
    expect(isOwnWebhookUrl("https://crm.ainatech.in/api/webhooks/vartify?firm=other", T, hosts)).toBe(false);
    expect(isOwnWebhookUrl("https://ainacrm.ainatech.in/api/webhooks/aisensy", T, hosts)).toBe(false);
    expect(isOwnWebhookUrl("https://evilainatech.in/api/webhooks/vartify", T, hosts)).toBe(false);
    expect(isOwnWebhookUrl("https://zoho.example/api/webhooks/vartify", T, hosts)).toBe(false);
    expect(isOwnWebhookUrl("not a url", T, hosts)).toBe(false);
  });
});
