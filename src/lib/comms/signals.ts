/**
 * Live signals: the client opened the email a team member sent them, or tapped
 * its link, and that person hears about it at once — the best moment to call.
 *
 * Only a message a PERSON sent to one client or lead: a campaign or an
 * automation would ring for every recipient. First open and first click only.
 * Opens come from Resend's webhook (mail sent through the CRM's mail service);
 * a click is seen however the mail was sent, because the link itself passes
 * through /lc.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { createNotification } from "@/lib/notifications/create";

export type Signal = "opened" | "clicked";

/** Mail scanners open and follow links the second a mail lands; a person takes longer. */
export const SCANNER_SECONDS = 30;

export type SignalMessage = {
  tenant_id: string;
  investor_id: string | null;
  lead_id: string | null;
  person: string | null;
  subject: string | null;
  sender_id: string | null;
  sender_active: boolean | null;
  campaign_id: string | null;
  workflow_run_id: string | null;
  seconds_since_sent: number | string | null;
};

/** The notification this signal makes, or null when nobody should hear of it. Pure. */
export function signalNotice(m: SignalMessage, signal: Signal): { userId: string; title: string; body: string | null; linkUrl: string } | null {
  if (!m.sender_id || !m.sender_active || m.campaign_id || m.workflow_run_id) return null;
  if (!m.investor_id && !m.lead_id) return null;
  if (m.seconds_since_sent == null || Number(m.seconds_since_sent) < SCANNER_SECONDS) return null;
  const who = m.person?.trim() || (m.investor_id ? "Your client" : "Your lead");
  return {
    userId: m.sender_id,
    title: signal === "opened" ? `${who} opened your email` : `${who} clicked the link in your email`,
    body: m.subject?.trim() || null,
    linkUrl: m.investor_id ? `/dashboard/investors/${m.investor_id}` : `/dashboard/leads/${m.lead_id}`,
  };
}

/** Runs in the webhook's / redirect's system context, so every read names the message's own tenant. Never throws. */
export async function notifySignal(tx: Tx, communicationId: string, signal: Signal): Promise<void> {
  await tx.execute(sql`SAVEPOINT live_signal`);
  try {
    const m = (await tx.execute(sql`
      SELECT c.tenant_id::text AS tenant_id, c.investor_id::text AS investor_id, c.lead_id::text AS lead_id,
             COALESCE(i.name, l.name) AS person,
             COALESCE(c.payload->'rendered'->>'subject', c.payload->>'subject') AS subject,
             u.id::text AS sender_id, (u.status = 'active' AND u.deleted_at IS NULL) AS sender_active,
             c.campaign_id::text AS campaign_id, c.workflow_run_id::text AS workflow_run_id,
             EXTRACT(EPOCH FROM now() - COALESCE(c.sent_at, c.created_at)) AS seconds_since_sent
        FROM communications c
        LEFT JOIN users u ON u.tenant_id = c.tenant_id AND u.id::text = COALESCE(c.user_id::text, c.payload->>'sentBy')
        LEFT JOIN investors i ON i.id = c.investor_id AND i.tenant_id = c.tenant_id
        LEFT JOIN leads l ON l.id = c.lead_id AND l.tenant_id = c.tenant_id
       WHERE c.id = ${communicationId}::uuid AND c.channel = 'email' AND c.direction = 'outbound'`)).rows[0] as SignalMessage | undefined;
    const notice = m && signalNotice(m, signal);
    if (m && notice) {
      await createNotification(tx, { tenantId: m.tenant_id, kind: `email.${signal}`, severity: "info", meta: { communicationId }, ...notice });
    }
    await tx.execute(sql`RELEASE SAVEPOINT live_signal`);
  } catch (e) {
    // A signal is a courtesy: the delivery status and the redirect matter more.
    await tx.execute(sql`ROLLBACK TO SAVEPOINT live_signal`);
    console.error("[signals]", (e as Error)?.message);
  }
}
