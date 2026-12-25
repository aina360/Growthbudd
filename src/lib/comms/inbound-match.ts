/**
 * Whose is an incoming email? Only mail that belongs to a client or a lead is
 * stored (the firm's decision of 2026-12-25): a connected mailbox also holds
 * personal, bank and OTP mail that has no place in the CRM.
 *
 * The sender's address decides. A reply to an email the CRM sent to a client or
 * lead is theirs too, even when it comes from another address of theirs.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { communications } from "@/db/schema";

export interface InboundMatch {
  investorId: string | null;
  leadId: string | null;
  /** The email we sent that this one answers, when its headers name one. */
  parent: { id: string; threadId: string | null } | null;
}

/** The client or lead behind the message, or null when it is neither. */
export async function matchInbound(
  tx: Tx,
  tenantId: string,
  m: { from: string | null; inReplyTo: string | null; references: string | null },
): Promise<InboundMatch | null> {
  const refIds = [m.inReplyTo, ...(m.references?.split(/\s+/) ?? [])]
    .map((r) => r?.trim())
    .filter(Boolean) as string[];
  const [sent] = refIds.length
    ? await tx
        .select({
          id: communications.id,
          threadId: communications.threadId,
          investorId: communications.investorId,
          leadId: communications.leadId,
        })
        .from(communications)
        .where(and(eq(communications.tenantId, tenantId), eq(communications.channel, "email"), eq(communications.direction, "outbound"), inArray(communications.messageId, refIds)))
        .orderBy(sql`(${communications.investorId} IS NULL AND ${communications.leadId} IS NULL), ${communications.createdAt} DESC`)
        .limit(1)
    : [];
  const parent = sent ? { id: sent.id, threadId: sent.threadId ?? null } : null;

  const from = m.from?.toLowerCase().trim() || null;
  if (from) {
    // A merged record's address still finds the client it was merged into.
    const client = await tx.execute(sql`
      SELECT k.id FROM investors i
        JOIN investors k ON k.id = COALESCE(i.merged_into_id, i.id) AND k.deleted_at IS NULL
       WHERE i.tenant_id = ${tenantId}::uuid AND lower(trim(i.email)) = ${from}
         AND (i.deleted_at IS NULL OR i.merged_into_id IS NOT NULL)
       ORDER BY (i.merged_into_id IS NOT NULL), i.id
       LIMIT 1
    `);
    const investorId = (client.rows[0] as { id: string } | undefined)?.id;
    if (investorId) return { investorId, leadId: null, parent };

    const lead = await tx.execute(sql`
      SELECT id FROM leads
       WHERE tenant_id = ${tenantId}::uuid AND lost_reason IS DISTINCT FROM '__deleted__'
         AND (lower(trim(email)) = ${from} OR lower(trim(alt_email)) = ${from})
       ORDER BY id
       LIMIT 1
    `);
    const leadId = (lead.rows[0] as { id: string } | undefined)?.id;
    if (leadId) return { investorId: null, leadId, parent };
  }

  if (sent && (sent.investorId || sent.leadId)) return { investorId: sent.investorId, leadId: sent.leadId, parent };
  return null;
}
