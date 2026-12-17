/**
 * The CRM's WhatsApp chat (Vartify): who the chat is with, keeping the CRM's
 * own history in step with Vartify, and sending a file.
 *
 * Text and template sends still go through dispatch() (POST
 * /api/comms/whatsapp-thread). A FILE cannot — dispatch sends text — so
 * `sendChatFile` runs the same gates itself, in the same order: consent
 * (consentDecision), the 24-hour window (Vartify's window_open), the
 * compliance gate on the caption, then a `communications` row (queued) BEFORE
 * the call and its outcome after. Every attempt leaves a row, blocked or not.
 */

import { and, eq } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import type { Tx } from "@/db/client";
import { withTenant } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { communications, investors, leads, tenants } from "@/db/schema";
import { assertThreadAccess } from "./inbox-scope";
import { consentDecision } from "./consent-rule";
import { getConsent } from "./pipeline";
import { runComplianceChecks } from "./compliance";
import { chatMessageSummary, vartifyExternalId, type ChatMessage } from "./vartify-chat-core";
import { findConversation, invalidateThread, sendAttachment, vartifyConfigFor, loadThread } from "./vartify-chat";

export type ChatSubjectType = "investor" | "lead";
export type ChatSubject = { type: ChatSubjectType; id: string; name: string; phone: string | null };

/** The client / lead the viewer may chat with — 404/403 otherwise. */
export async function loadChatSubject(
  tx: Tx, session: SessionUser, type: ChatSubjectType, id: string,
): Promise<ChatSubject> {
  await assertThreadAccess(tx, session, type, id);
  if (type === "investor") {
    const [r] = await tx
      .select({ name: investors.name, phone: investors.phone, wa: investors.whatsappPhone })
      .from(investors)
      .where(and(eq(investors.id, id), eq(investors.tenantId, session.tenantId)))
      .limit(1);
    if (!r) throw Object.assign(new Error("Client not found"), { status: 404 });
    return { type, id, name: r.name, phone: r.wa || r.phone || null };
  }
  const [r] = await tx
    .select({ name: leads.name, phone: leads.phone })
    .from(leads)
    .where(and(eq(leads.id, id), eq(leads.tenantId, session.tenantId)))
    .limit(1);
  if (!r) throw Object.assign(new Error("Lead not found"), { status: 404 });
  return { type, id, name: r.name, phone: r.phone || null };
}

/**
 * Record the customer's messages Vartify has and the CRM does not (a webhook
 * missed, or the firm connected after they wrote). Keyed like the webhook
 * (vartifyExternalId), so the two never double up; dated when they were sent,
 * which is what the 24-hour window and the timeline read.
 */
export async function recordInbound(tx: Tx, tenantId: string, subject: ChatSubject, messages: ChatMessage[]): Promise<number> {
  let n = 0;
  for (const m of messages) {
    if (m.direction !== "inbound") continue;
    const at = Date.parse(m.at);
    const when = Number.isFinite(at) ? new Date(at) : new Date();
    const rows = await tx
      .insert(communications)
      .values({
        id: uuid(),
        tenantId,
        investorId: subject.type === "investor" ? subject.id : null,
        leadId: subject.type === "lead" ? subject.id : null,
        channel: "whatsapp",
        direction: "inbound",
        status: "delivered",
        externalId: vartifyExternalId(m),
        inboundContent: { text: chatMessageSummary(m), messageId: m.providerMessageId, vartifyId: m.id, source: "vartify_sync" },
        sentAt: when,
        createdAt: when,
      } as any)
      .onConflictDoNothing()
      .returning({ id: communications.id });
    n += rows.length;
  }
  return n;
}

export type FileSendResult =
  | { status: "sent" | "queued"; communicationId: string }
  | { status: "skipped"; communicationId: string; reason: string }
  | { status: "failed"; communicationId: string; error: string };

/** Send one file into the subject's WhatsApp chat (see the file docblock). */
export async function sendChatFile(
  session: SessionUser,
  type: ChatSubjectType,
  id: string,
  file: { bytes: Buffer; name: string; type: string },
  caption: string,
): Promise<FileSendResult> {
  const tenantId = session.tenantId;
  const commId = uuid();

  // 1. Gates + the queued row, committed before Vartify is called.
  const prep = await withTenant(tenantId, async (tx) => {
    const subject = await loadChatSubject(tx, session, type, id);
    if (!subject.phone) throw Object.assign(new Error(`No WhatsApp number on file for this ${type === "investor" ? "client" : "lead"}.`), { status: 400 });
    const cfg = await vartifyConfigFor(tx, tenantId);
    if (!cfg) throw Object.assign(new Error("WhatsApp isn't connected — Settings → Integrations → Vartify."), { status: 409 });

    const base = {
      id: commId,
      tenantId,
      investorId: type === "investor" ? id : null,
      leadId: type === "lead" ? id : null,
      userId: session.userId,
      channel: "whatsapp" as const,
      direction: "outbound" as const,
      payload: { text: caption, attachment: { name: file.name, type: file.type, size: file.bytes.length }, sentBy: session.name ?? null },
    };
    const skip = async (status: "skipped_consent" | "skipped_session" | "skipped_compliance", reason: string, extra: Record<string, unknown> = {}) => {
      await tx.insert(communications).values({ ...base, status, statusReason: reason, ...extra } as any);
      return { skip: reason } as const;
    };

    const consent = type === "investor" ? await getConsent(tx, tenantId, id, "whatsapp", "transactional") : null;
    const decision = consentDecision("utility", consent, "whatsapp");
    if (decision.blocked) return skip("skipped_consent", decision.message);

    const conv = await findConversation(cfg, tenantId, subject.phone, { fresh: true });
    if (!conv.conversationId) return skip("skipped_session", "No WhatsApp conversation with this number yet — send a template first.");
    const thread = await loadThread(cfg, tenantId, conv.conversationId);
    if (thread.windowOpen === false) {
      return skip("skipped_session", "The 24-hour reply window is closed — a file can only be sent after the client writes. Send a template to reopen it.");
    }

    const [t] = await tx
      .select({ legalName: tenants.legalName, arn: tenants.arn, euin: tenants.principalEuin, ria: tenants.riaRegistered })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    const compliance = runComplianceChecks({
      channel: "whatsapp",
      category: "utility",
      tenant: { legalName: t?.legalName, arn: t?.arn ?? undefined, principalEuin: t?.euin ?? undefined, riaRegistered: t?.ria ?? false },
      text: caption,
      whatsappSessionActive: true,
      hasMarketingConsent: true,
    });
    if (compliance.blocked) {
      return skip("skipped_compliance", compliance.findings.filter((f) => f.severity === "block").map((f) => f.message).join("; ") || "Blocked by the compliance gate", { complianceSnapshot: compliance });
    }

    await tx.insert(communications).values({
      ...base,
      status: "queued",
      queuedAt: new Date(),
      consentSnapshot: consent ?? null,
      complianceSnapshot: compliance,
    } as any);
    return { cfg, conversationId: conv.conversationId } as const;
  });

  if ("skip" in prep) return { status: "skipped", communicationId: commId, reason: prep.skip as string };

  // 2. The send, outside any transaction; 3. its outcome.
  try {
    const sent = await sendAttachment(prep.cfg, prep.conversationId, file, caption || undefined, session.name || undefined);
    invalidateThread(tenantId, prep.conversationId);
    await withTenant(tenantId, (tx) =>
      tx.update(communications)
        .set({
          status: sent.status === "queued" ? "queued" : "sent",
          sentAt: new Date(),
          externalId: sent.providerMessageId ?? (sent.id ? `vartify:${sent.id}` : null),
          updatedAt: new Date(),
        } as any)
        .where(and(eq(communications.id, commId), eq(communications.tenantId, tenantId))),
    );
    return { status: sent.status === "queued" ? "queued" : "sent", communicationId: commId };
  } catch (err: any) {
    const error = String(err?.message ?? "Send failed");
    await withTenant(tenantId, (tx) =>
      tx.update(communications)
        .set({ status: "failed", failedAt: new Date(), statusReason: error.slice(0, 500), updatedAt: new Date() } as any)
        .where(and(eq(communications.id, commId), eq(communications.tenantId, tenantId))),
    );
    return { status: "failed", communicationId: commId, error };
  }
}

/** Is WhatsApp chat (Vartify) set up for this firm? */
export async function chatEnabled(tx: Tx, tenantId: string): Promise<boolean> {
  return !!(await vartifyConfigFor(tx, tenantId));
}

