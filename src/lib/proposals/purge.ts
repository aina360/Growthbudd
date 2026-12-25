/**
 * Delete a proposal for good (the list's Delete button, beside Cancel).
 *
 * Cancel keeps the record as Rejected; this removes it: every version of it, the
 * client's link, any acceptance record, and its open follow-up tasks. A policy
 * that came from it stays, unlinked. Emails already sent stay in the
 * communication history, and the audit log keeps what was deleted and by whom.
 * A proposal the client has accepted is proof of what they approved, so only an
 * Owner / Admin may delete one.
 */

import { and, eq, inArray, sql } from "drizzle-orm";
import type { withTenant } from "@/db/client";
import { insurancePolicies, proposalApprovals, proposals, shareTokens, tasks } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { actAs } from "@/lib/tasks/history";
import type { SessionUser } from "@/lib/auth/session";
import { uploadedPdfOf } from "./uploaded-pdf-core";

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];

const APPROVED = ["accepted", "partially_approved", "executed"];

/**
 * `id` must already be one the caller may see (loadViewableProposal). Returns
 * the stored files of uploaded proposals, for the caller to delete AFTER the
 * commit (a rollback must not have lost them).
 */
export async function purgeProposal(
  tx: Tx,
  session: SessionUser,
  id: string,
  clientMeta: { ipAddress?: string | null; userAgent?: string | null },
): Promise<string[]> {
  const tenantId = session.tenantId;
  await actAs(tx, session.userId);

  // The row and every earlier or later version of it.
  const chain = await tx.execute(sql`
    WITH RECURSIVE chain AS (
      SELECT id, parent_proposal_id FROM proposals WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid
      UNION
      SELECT p.id, p.parent_proposal_id FROM proposals p
        JOIN chain c ON p.id = c.parent_proposal_id OR p.parent_proposal_id = c.id
       WHERE p.tenant_id = ${tenantId}::uuid
    )
    SELECT id FROM chain
  `);
  const ids = (chain.rows as Array<{ id: string }>).map((r) => String(r.id));
  if (!ids.length) return [];

  const versions = await tx.select().from(proposals).where(and(eq(proposals.tenantId, tenantId), inArray(proposals.id, ids)));
  const approved = versions.some((v) => APPROVED.includes(v.status) || v.acceptedAt);
  if (approved && !session.roles.includes("owner")) {
    throw Object.assign(
      new Error("The client has accepted this proposal, so only an Owner / Admin can delete it. You can cancel it instead."),
      { status: 403 },
    );
  }

  await tx
    .update(tasks)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(
      and(
        eq(tasks.tenantId, tenantId),
        sql`${tasks.status} NOT IN ('completed', 'cancelled')`,
        sql`(${tasks.meta}->>'proposalId' IN (${sql.join(ids.map((x) => sql`${x}`), sql`, `)})
          OR (${tasks.type} = 'proposal_shared' AND ${inArray(tasks.subjectId, ids)}))`,
      ),
    );
  await tx.delete(proposalApprovals).where(and(eq(proposalApprovals.tenantId, tenantId), inArray(proposalApprovals.proposalId, ids)));
  await tx
    .delete(shareTokens)
    .where(and(eq(shareTokens.tenantId, tenantId), eq(shareTokens.kind, "proposal_approval"), inArray(shareTokens.subjectId, ids)));
  await tx
    .update(insurancePolicies)
    .set({ sourceProposalId: null })
    .where(and(eq(insurancePolicies.tenantId, tenantId), inArray(insurancePolicies.sourceProposalId, ids)));

  await recordAudit(tx, {
    tenantId,
    actorUserId: session.userId,
    action: "proposal.purge",
    entityType: "proposal",
    entityId: id,
    before: {
      proposalNumber: versions[0]?.proposalNumber,
      recipientName: versions[0]?.recipientName,
      versions: versions.map((v) => ({ version: v.version, status: v.status, totalInvestment: v.totalInvestment, acceptedAt: v.acceptedAt })),
    },
    ...clientMeta,
  });

  // Scheme rows go with the proposal (ON DELETE CASCADE).
  await tx.delete(proposals).where(and(eq(proposals.tenantId, tenantId), inArray(proposals.id, ids)));
  return versions.flatMap((v) => uploadedPdfOf(v)?.key ?? []);
}
