/**
 * Vartify webhook handler — https://vartify.in
 *
 * Receives, from the Vartify platform:
 *   - message.received  — a customer replied (the key event for CRM sync)
 *   - message.sent      — a message went out
 *   - contact.created / contact.updated / campaign.completed (acknowledged only)
 *
 * Security — Vartify signs every delivery:
 *   X-Webhook-Event      the event name
 *   X-Webhook-Signature  t=<unix_ts>,v1=<hmac_sha256>
 * where the signed value is `<t>.<raw body>` HMAC-SHA256'd with the endpoint
 * secret shown once at registration. We verify in constant time.
 *
 * Enforcement mirrors the previous provider's handling deliberately: when
 * VARTIFY_WEBHOOK_SECRET is set the signature MUST verify or we 401. When it is
 * unset we accept but log in production — so inbound WhatsApp doesn't go dark
 * during the window where only one side has been configured. An unverified
 * inbound path lets anyone who learns the URL forge messages, so set the secret.
 *
 * Idempotent by (external_id, channel).
 *
 * Per-firm link (2026-12-17): `/api/webhooks/vartify?firm=<tenant id>`. Each
 * firm registers that link in ITS Vartify workspace (Settings → Webhooks) and
 * saves the secret Vartify shows once in Settings → Integrations; a delivery
 * that verifies with that firm's secret belongs to that firm. Without a firm
 * secret, the platform secret (VARTIFY_WEBHOOK_SECRET) is used as before.
 *
 * Vartify's real `message.received` carries only the message id, its
 * conversation id, body and time — no phone, no file details. So the handler
 * asks Vartify for the conversation's number and the message itself
 * (lib/comms/vartify-chat.ts) before filing it against a client or lead.
 */

import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import { withSystem, withTenant } from "@/db/client";
import { communications, eventsOutbox, leads } from "@/db/schema";
import { applyMonotonicStatus } from "@/lib/comms/webhook-status";
import { autoTriageInbound } from "@/lib/comms/auto-responder";
import { captureError } from "@/lib/observability/capture";
import { vartifyWhatsappAdapter } from "@/lib/comms/adapters/vartify";
import { getTenantIntegration } from "@/lib/comms/integrations";
import { conversationPhone, findMessage, vartifyConfigFor } from "@/lib/comms/vartify-chat";
import { chatMessageSummary, phoneKey, toChatMessage, vartifyExternalId, type ChatMessage } from "@/lib/comms/vartify-chat-core";
import { markClientContacted } from "@/lib/investors/client-page-tidy";
import { refreshWhatsappForMessage } from "@/lib/data-cleanup/whatsapp";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The firm named in the link, and the secret it saved (null when none). */
async function firmSecret(firm: string | null): Promise<{ tenantId: string; secret: string | null } | null> {
  if (!firm || !UUID.test(firm)) return null;
  return withSystem(async (tx) => {
    const row = await getTenantIntegration(tx, firm, "vartify");
    if (!row) return null;
    const secret = typeof row.config.webhookSecret === "string" && row.config.webhookSecret.trim() ? row.config.webhookSecret.trim() : null;
    return { tenantId: firm, secret };
  });
}

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const rawBody = await req.text();

  // Signature gate: the firm's own secret when the link names a firm that saved
  // one, else the platform secret. No secret at all → refuse (503).
  const firm = await firmSecret(new URL(req.url).searchParams.get("firm")).catch(() => null);
  const secret = firm?.secret ?? process.env.VARTIFY_WEBHOOK_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      captureError("webhook.secret_unconfigured", null, { source: "vartify" });
    }
    return NextResponse.json({ error: "webhook verification is not configured" }, { status: 503 });
  } else {
    const sig = req.headers.get("x-webhook-signature");
    if (!vartifyWhatsappAdapter.verifyWebhookSignature(rawBody, sig, secret)) {
      captureError("webhook.signature_failed", null, { source: "vartify" });
      return NextResponse.json({ error: "invalid signature" }, { status: 401 });
    }
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  // Vartify names the event in a header; it also commonly repeats it in the
  // body. Trust the header first, fall back to the body.
  const event = (req.headers.get("x-webhook-event") ?? payload?.event ?? payload?.type ?? "").toString();
  const data = payload?.data ?? payload;

  try {
    switch (event) {
      case "message.received": {
        // Vartify's documented shape: { event, message: { id, conversation_id, body, sent_at } }.
        if (payload?.message?.conversation_id != null && !data?.from) {
          await handleVartifyMessage(payload.message, firm?.tenantId ?? null, payload);
          break;
        }
        await handleInbound({
          from: data?.from ?? data?.contact?.phone_e164 ?? data?.phone_e164 ?? "",
          to: data?.to ?? data?.business_phone ?? data?.metadata?.display_phone_number ?? "",
          text: extractText(data),
          messageId: data?.provider_message_id ?? data?.message_id ?? data?.id ?? null,
          workspaceId: payload?.workspace_id ?? data?.workspace_id ?? null,
          raw: payload,
        });
        break;
      }
      case "message.sent": {
        // Vartify's shape (announced 2026-12-17): every outgoing message —
        // agents in Vartify's app, automations, broadcasts, the phone app and
        // our own API sends — as { message: { id, conversation_id, … } }.
        if (payload?.message?.conversation_id != null) {
          if ((await handleVartifySent(payload.message, firm?.tenantId ?? null, payload)) === "retry") return retryLater();
          break;
        }
        // Outbound echo — advance our delivery status if it carries one.
        const status = String(data?.status ?? "sent").toLowerCase();
        await updateMessageStatus(
          data?.provider_message_id ?? data?.message_id ?? data?.id,
          status,
          data?.error?.code ?? data?.error_code
        );
        break;
      }
      case "message.status": {
        // { id, provider_message_id, conversation_id, status, changed_at, error }.
        // Never goes backwards (applyMonotonicStatus agrees); read implies delivered.
        const m = payload?.message ?? payload?.data ?? payload;
        const status = String(m?.status ?? "").toLowerCase();
        const reason = m?.error ? [m.error.code, m.error.message].filter(Boolean).join(": ") || undefined : undefined;
        const ids = [m?.provider_message_id, m?.id != null ? `vartify:${m.id}` : null].filter(Boolean) as string[];
        let found = false;
        for (const id of ids) {
          if (await updateMessageStatus(id, status, reason)) { found = true; break; }
        }
        // Order is not guaranteed: a status can beat its message.sent (and the
        // CRM's own send saves its id only when it finishes). A fresh one is
        // asked for again — Vartify retries in a minute; an old one is dropped
        // (a message to a number the CRM does not have).
        if (!found && ids.length && ageSeconds(m?.changed_at ?? payload?.timestamp) < 180) return retryLater();
        break;
      }
      case "contact.created":
      case "contact.updated":
      case "campaign.completed":
      case "automation.run.completed":
        // Acknowledged. The CRM is the system of record for contacts, so we
        // deliberately do NOT write these back — a Vartify-side edit must not
        // silently overwrite a client record here.
        break;
      default: {
        // Unknown/unhandled event, or a delivery-status shape we haven't seen.
        // Try the generic status path before giving up, then log it so an
        // unexpected payload is visible rather than silently dropped.
        const messageId = data?.provider_message_id ?? data?.message_id ?? data?.id;
        const status = String(data?.status ?? "").toLowerCase();
        if (messageId && status) {
          await updateMessageStatus(messageId, status, data?.error?.code ?? data?.error_code);
        } else if (event) {
          console.warn(`[webhook:vartify] unhandled event "${event}"`);
        }
      }
    }

    // Respond 2xx as soon as the event is stored — anything else is retried.
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[webhook:vartify]", err);
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
}

/** Pull the message text out of whichever field Vartify used. */
function extractText(d: any): string {
  return (
    d?.text ??
    d?.body ??
    d?.message ??
    d?.content ??
    d?.text?.body ??
    d?.interactive?.button_reply?.title ??
    d?.interactive?.list_reply?.title ??
    ""
  ).toString();
}

async function updateMessageStatus(externalId: string, status: string, errorCode?: string): Promise<boolean> {
  if (!externalId || !status) return false;
  // Meta/Wapi statuses already match our enum (delivered/read/failed/sent).
  // Unknown statuses pass through; the monotonic helper treats them as rank 0.
  const ourStatus = status;

  return withSystem(async (tx) => {
    const rows = await applyMonotonicStatus(tx, {
      externalId,
      channel: "whatsapp",
      newStatus: ourStatus,
      reason: errorCode ?? null,
    });
    for (const row of rows) {
      if (!row.advanced) continue;
      await tx.insert(eventsOutbox).values({
        tenantId: row.tenantId,
        kind: `communication.${ourStatus}.whatsapp`,
        entityType: "communication",
        entityId: row.id,
        after: { external_id: externalId, status: ourStatus, error_code: errorCode },
      } as any);
      // Delivered / read / "not a WhatsApp number" tells us whether they are on WhatsApp.
      if (ourStatus === "delivered" || ourStatus === "read" || ourStatus === "failed") {
        await tx.execute(sql`SAVEPOINT wa_presence`);
        try {
          await refreshWhatsappForMessage(tx, row.id);
          await tx.execute(sql`RELEASE SAVEPOINT wa_presence`);
        } catch {
          await tx.execute(sql`ROLLBACK TO SAVEPOINT wa_presence`);
        }
      }
    }
    return rows.length > 0;
  });
}

/**
 * Which firm does this inbound belong to?
 *
 * Unlike the previous provider, a Vartify payload does not reliably carry the
 * receiving business number, so number-matching alone is not enough. Resolution
 * order:
 *   1. the receiving WA number → `whatsapp_numbers` (works when Vartify sends it)
 *   2. the Vartify workspace id → the tenant that saved it on its integration
 *   3. single-tenant shortcut: exactly one firm has Vartify connected, so the
 *      message can only be theirs
 * Returns null when genuinely ambiguous — the caller logs rather than guessing,
 * because attributing a client's message to the wrong firm is a data leak.
 */
async function resolveTenant(
  to: string,
  workspaceId?: string | number | null
): Promise<string | null> {
  return withSystem(async (tx) => {
    if (to) {
      const r = await tx.execute(sql`
        SELECT tenant_id FROM whatsapp_numbers WHERE phone_e164 = ${normalizePhone(to)} LIMIT 1
      `);
      const t = (r.rows[0] as any)?.tenant_id;
      if (t) return t as string;
    }

    if (workspaceId != null && String(workspaceId).trim()) {
      const r = await tx.execute(sql`
        SELECT tenant_id FROM tenant_integrations
        WHERE provider = 'vartify' AND is_active = true
          AND config->>'workspaceId' = ${String(workspaceId)}
        LIMIT 1
      `);
      const t = (r.rows[0] as any)?.tenant_id;
      if (t) return t as string;
    }

    const only = await tx.execute(sql`
      SELECT tenant_id FROM tenant_integrations
      WHERE provider = 'vartify' AND is_active = true
      LIMIT 2
    `);
    if (only.rows.length === 1) return (only.rows[0] as any).tenant_id as string;

    return null;
  });
}

/**
 * A `message.received` in Vartify's documented shape: find the firm, ask
 * Vartify for the conversation's number and the message (its type and file),
 * then file it like any inbound.
 */
async function handleVartifyMessage(message: any, firmTenantId: string | null, raw: any) {
  const tenantId = firmTenantId ?? (await resolveTenant("", raw?.workspace_id ?? null));
  if (!tenantId) {
    console.warn("[webhook:vartify] message.received with no firm — register the webhook with ?firm=<id> (Settings → Integrations)");
    captureError("webhook.tenant_unresolved", null, { source: "vartify", conversation: String(message?.conversation_id ?? "") });
    return;
  }
  const cfg = await withSystem((tx) => vartifyConfigFor(tx, tenantId));
  if (!cfg) return;
  const conversationId = Number(message.conversation_id);
  // Vartify is adding the number, type and file to this event; until then
  // they come from the API.
  const from = payloadPhone(message, raw) ?? (await conversationPhone(cfg, conversationId));
  if (!from) {
    console.warn(`[webhook:vartify] conversation ${conversationId} has no phone — inbound not filed`);
    return;
  }
  // The open chat files messages by provider id (vartifyExternalId), so the
  // payload is enough only when it carries one — else ask for the message.
  const own = message.provider_message_id ? toChatMessage({ ...message, direction: "in" }) : null;
  const full = own ?? (await findMessage(cfg, tenantId, conversationId, String(message.id), 1).catch(() => null));
  // The payload's own type / file describe it when the API lookup fails.
  const described = full ?? (message.type ? toChatMessage({ ...message, direction: "in" }) : null);
  const text = described ? chatMessageSummary(described) : String(message.body ?? "");
  const messageId = full ? vartifyExternalId(full) : `vartify:${message.id}`;
  const name = String(raw?.contact?.name ?? message?.sender_name ?? "").trim() || undefined;
  await handleInbound({ from, to: "", text, messageId, raw, tenantId, name });
}

/** Any non-2xx makes Vartify try again: after 1 min, 5 min, 1 h, 1 day, 1 day. */
function retryLater() {
  return NextResponse.json({ retry: true }, { status: 503 });
}

function ageSeconds(iso: unknown): number {
  const t = typeof iso === "string" ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : (Date.now() - t) / 1000;
}

function payloadPhone(message: any, raw: any): string | null {
  const p = message?.phone_e164 ?? message?.contact?.phone_e164 ?? raw?.contact?.phone_e164 ?? null;
  return p ? String(p) : null;
}

/** The client or lead a number belongs to — never creates one (an outgoing
 *  message to a stranger has no record to land on). */
async function matchSubject(tx: any, tenantId: string, from: string): Promise<{ investorId: string | null; leadId: string | null }> {
  const key = phoneKey(from);
  if (key.length !== 10) return { investorId: null, leadId: null };
  const inv = await tx.execute(sql`
    SELECT id FROM investors
    WHERE tenant_id = ${tenantId} AND deleted_at IS NULL AND merged_into_id IS NULL
      AND (right(regexp_replace(coalesce(whatsapp_phone, ''), '[^0-9]', '', 'g'), 10) = ${key}
        OR right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) = ${key})
    ORDER BY (status IN ('closed', 'exited')) ASC, updated_at DESC
    LIMIT 1
  `);
  const investorId = (inv.rows[0] as { id?: string } | undefined)?.id ?? null;
  if (investorId) return { investorId, leadId: null };
  const ld = await tx.execute(sql`
    SELECT id FROM leads
    WHERE tenant_id = ${tenantId} AND lost_reason IS DISTINCT FROM '__deleted__'
      AND right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) = ${key}
    ORDER BY updated_at DESC
    LIMIT 1
  `);
  return { investorId: null, leadId: (ld.rows[0] as { id?: string } | undefined)?.id ?? null };
}

const OUT_STATUS: Record<string, "sent" | "delivered" | "read" | "failed"> = {
  queued: "sent", sent: "sent", delivered: "delivered", read: "read", failed: "failed",
};

/**
 * `message.sent`: a message went out from Vartify. One the CRM sent is already
 * in the log (same provider id) — only its status moves. Anything else (an
 * agent replying in Vartify's app, an automation, a broadcast, the phone) is
 * added to that client's or lead's history.
 */
async function handleVartifySent(message: any, firmTenantId: string | null, raw: any): Promise<"retry" | void> {
  const tenantId = firmTenantId ?? (await resolveTenant("", raw?.workspace_id ?? null));
  if (!tenantId) {
    console.warn("[webhook:vartify] message.sent with no firm — register the webhook with ?firm=<id> (Settings → Integrations)");
    return;
  }
  const cm: ChatMessage | null = toChatMessage({ ...message, direction: message.direction ?? "out" });
  if (!cm || cm.direction !== "outbound") return;
  const ids = [cm.providerMessageId, `vartify:${cm.id}`].filter(Boolean) as string[];
  const status = OUT_STATUS[cm.status] ?? "sent";

  const known = await withTenant(tenantId, async (tx) => {
    const r = await tx.execute(sql`
      SELECT external_id FROM communications
      WHERE tenant_id = ${tenantId} AND channel = 'whatsapp'
        AND external_id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
      LIMIT 1
    `);
    return (r.rows[0] as { external_id?: string } | undefined)?.external_id ?? null;
  });
  if (known) {
    await updateMessageStatus(known, status, cm.error ?? undefined);
    return;
  }

  let from = payloadPhone(message, raw);
  if (!from) {
    const cfg = await withSystem((tx) => vartifyConfigFor(tx, tenantId));
    if (cfg) from = await conversationPhone(cfg, Number(message.conversation_id));
  }
  if (!from) return;

  const at = cm.at && !Number.isNaN(Date.parse(cm.at)) ? new Date(cm.at) : new Date();
  // Vartify sends message.sent for the CRM's own sends too, and the CRM saves
  // a send's id only when its transaction commits. A message seen for the
  // first time is therefore taken on Vartify's retry a minute later, by when
  // a CRM send is in the log and this becomes a status update above.
  if (ageSeconds(cm.at || raw?.timestamp) < 45) {
    const known2 = await withTenant(tenantId, async (tx) => {
      const who = await matchSubject(tx, tenantId, from!);
      return !!(who.investorId || who.leadId);
    });
    return known2 ? "retry" : undefined;
  }
  const investorId = await withTenant(tenantId, async (tx) => {
    const who = await matchSubject(tx, tenantId, from!);
    if (!who.investorId && !who.leadId) return null;
    const subject = who.investorId ? sql`investor_id = ${who.investorId}` : sql`lead_id = ${who.leadId}`;
    // A send the CRM has started but not finished hears about itself here
    // first; its own row takes the id when the send returns.
    const pending = await tx.execute(sql`
      SELECT 1 FROM communications
      WHERE tenant_id = ${tenantId} AND ${subject} AND channel = 'whatsapp' AND direction = 'outbound'
        AND external_id IS NULL AND status = 'queued' AND created_at > now() - interval '10 minutes'
      LIMIT 1
    `);
    if (pending.rows.length) return null;
    await tx
      .insert(communications)
      .values({
        tenantId,
        investorId: who.investorId,
        leadId: who.leadId,
        channel: "whatsapp",
        direction: "outbound",
        status,
        statusReason: status === "failed" ? cm.error : null,
        externalId: ids[0],
        templateKey: cm.template,
        payload: {
          text: chatMessageSummary(cm),
          source: "vartify",
          sentBy: cm.sentBy,
          senderName: cm.senderName,
          template: cm.template,
        },
        createdAt: at,
        sentAt: at,
        failedAt: status === "failed" ? at : null,
      })
      .onConflictDoNothing();
    return cm.sentBy === "human" ? who.investorId : null;
  });
  // An agent writing to a client in Vartify's app is contact, as from the CRM.
  if (investorId) await markClientContacted(tenantId, investorId);
}

async function handleInbound(msg: {
  from: string;
  to: string;
  text: string;
  messageId: string | null;
  workspaceId?: string | number | null;
  raw: any;
  /** Already known (the per-firm link) — skips the lookup. */
  tenantId?: string;
  /** The sender's WhatsApp / Vartify contact name, for a lead made from them. */
  name?: string;
}) {
  const { from, to, text, messageId: providerMsgId, workspaceId, raw } = msg;
  if (!from) return;

  const tenantId = msg.tenantId ?? (await resolveTenant(to, workspaceId));
  if (!tenantId) {
    // Never silently drop: an unroutable inbound means a real client message is
    // invisible in the CRM. Logged loudly so it can be traced to a missing
    // whatsapp_numbers row or an unmapped Vartify workspace.
    console.warn(
      `[webhook:vartify] could not resolve tenant (to="${to}", workspace="${workspaceId ?? ""}") — inbound from ${from} dropped`
    );
    captureError("webhook.tenant_unresolved", null, { source: "vartify", to, workspaceId: String(workspaceId ?? "") });
    return;
  }

  await withTenant(tenantId, async (tx) => {
    // Associate the inbound to a record: existing client (investor) first, then
    // an existing lead, otherwise AUTO-CREATE a lead so the conversation always
    // has a home (no orphaned inbound from an unknown number).
    const fromNorm = normalizePhone(from);
    // Compare the last ten digits: Vartify sends +91…, the CRM often holds the
    // bare number — an exact match filed every reply under a new "WhatsApp:" lead.
    const key = phoneKey(from);
    const invRows = await tx.execute(sql`
      SELECT id FROM investors
      WHERE tenant_id = ${tenantId} AND deleted_at IS NULL AND merged_into_id IS NULL
        AND (phone = ${from} OR whatsapp_phone = ${from}
             OR (${key.length === 10} AND (right(regexp_replace(coalesce(whatsapp_phone, ''), '[^0-9]', '', 'g'), 10) = ${key}
                                        OR right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) = ${key})))
      ORDER BY (status IN ('closed', 'exited')) ASC, updated_at DESC
      LIMIT 1
    `);
    const investorId: string | null = (invRows.rows[0] as any)?.id ?? null;
    let leadId: string | null = null;

    if (!investorId) {
      const leadRows = await tx.execute(sql`
        SELECT id FROM leads
        WHERE tenant_id = ${tenantId} AND lost_reason IS DISTINCT FROM '__deleted__'
          AND (phone = ${from} OR phone_normalized = ${fromNorm}
               OR (${key.length === 10} AND right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) = ${key}))
        ORDER BY updated_at DESC
        LIMIT 1
      `);
      leadId = (leadRows.rows[0] as any)?.id ?? null;

      if (!leadId) {
        const [created] = await tx
          .insert(leads)
          .values({
            tenantId,
            name: msg.name ? msg.name.slice(0, 120) : `WhatsApp: ${from}`,
            phone: from,
            phoneNormalized: fromNorm,
            source: "other",
            sourceCampaign: "WhatsApp inbound",
          } as any)
          .returning({ id: leads.id });
        leadId = created?.id ?? null;
      }
    }

    const commId = uuid();
    const inserted = await tx
      .insert(communications)
      .values({
        id: commId,
        tenantId,
        investorId,
        leadId,
        channel: "whatsapp",
        direction: "inbound",
        status: "delivered",
        externalId: providerMsgId ?? null,
        inboundContent: { text, raw, messageId: providerMsgId } as any,
        sentAt: new Date(),
      })
      .onConflictDoNothing()
      .returning({ id: communications.id });

    if (inserted.length === 0) return; // duplicate inbound delivery

    // Mark the most recent outbound to this subject as 'replied' (two-way thread).
    if (investorId || leadId) {
      const subjectCond = investorId ? sql`investor_id = ${investorId}` : sql`lead_id = ${leadId}`;
      await tx.execute(sql`
        UPDATE communications
        SET status = 'replied', replied_at = COALESCE(replied_at, now()), updated_at = now()
        WHERE id = (
          SELECT id FROM communications
          WHERE tenant_id = ${tenantId} AND ${subjectCond}
            AND channel = 'whatsapp' AND direction = 'outbound'
            AND status IN ('sent', 'delivered', 'read')
          ORDER BY created_at DESC
          LIMIT 1
        )
      `);
    }

    const isOptOut = /^(stop|unsubscribe|opt out|opt-out)$/i.test(text.trim());
    if (isOptOut && investorId) {
      await tx.execute(sql`
        INSERT INTO consents (id, tenant_id, investor_id, channel, scope, status, revoked_at, source, created_at, updated_at)
        VALUES (gen_random_uuid(), ${tenantId}, ${investorId}, 'whatsapp', 'marketing', 'revoked', now(), 'wa_optin', now(), now())
        ON CONFLICT (tenant_id, investor_id, channel, scope) DO UPDATE
        SET status = 'revoked', revoked_at = now(), updated_at = now()
      `);
    }

    await tx.insert(eventsOutbox).values({
      tenantId,
      kind: "inbound_message.whatsapp",
      entityType: "communication",
      entityId: commId,
      after: { from, text, investor_id: investorId, lead_id: leadId },
    } as any);

    // AI triage + RM routing applies to known clients (investors have an RM).
    if (!isOptOut && investorId) {
      await autoTriageInbound({ tx, tenantId, investorId, fromPhone: from, text });
    }
  });
}

function normalizePhone(num: string): string {
  let n = (num ?? "").replace(/[^\d+]/g, "");
  if (n.startsWith("+")) n = n.slice(1);
  if (n.length === 10) n = `91${n}`;
  return n;
}
