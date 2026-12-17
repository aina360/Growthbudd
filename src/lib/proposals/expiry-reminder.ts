/**
 * "Expires in 3 days" — a sent proposal the client has not answered, whose
 * validity runs out within three days, tells its owner once, so a proposal is
 * chased or extended (Revise) before it quietly lapses. Run by the daily ops
 * scanner; idempotent (one `proposal.expiring` notification per proposal).
 */

import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { proposals } from "@/db/schema";
import { proposalOwnerId } from "./public-link";
import { firstName, notifyProposalOwner } from "./journey";
import { formatDate } from "@/lib/format";

type Tx = Parameters<Parameters<typeof import("@/db/client").withTenant>[1]>[0];

export const EXPIRY_WARN_DAYS = 3;

export async function remindExpiringProposals(tx: Tx, tenantId: string, now = new Date()): Promise<number> {
  const until = new Date(now.getTime() + EXPIRY_WARN_DAYS * 86_400_000);
  const rows = await tx
    .select()
    .from(proposals)
    .where(
      and(
        eq(proposals.tenantId, tenantId),
        inArray(proposals.status, ["sent", "viewed"]),
        gte(proposals.validUntil, now),
        lte(proposals.validUntil, until),
        isNull(proposals.supersededById),
        sql`NOT EXISTS (
          SELECT 1 FROM notifications n
           WHERE n.tenant_id = ${tenantId}::uuid AND n.kind = 'proposal.expiring'
             AND n.meta->>'proposalId' = ${proposals.id}::text
        )`
      )
    )
    .limit(500);
  let sent = 0;
  for (const p of rows) {
    const owner = await proposalOwnerId(tx, p);
    if (!owner) continue;
    await notifyProposalOwner(tx, p, owner, {
      kind: "proposal.expiring",
      title: `${firstName(p.recipientName)}'s proposal expires ${formatDate(p.validUntil!)}`,
      body: `${p.proposalNumber} — still unanswered. Follow up, or revise it to extend the date.`,
      severity: "warning",
    });
    sent++;
  }
  return sent;
}
