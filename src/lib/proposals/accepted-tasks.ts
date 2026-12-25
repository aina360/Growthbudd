/**
 * An accepted proposal finishes its tasks (2026-12-16).
 *
 * The "Proposal shared" follow-up (./shared-task) — and a change request or a
 * "declined — revise or close" task the yes has overtaken — is completed, and
 * a comment on it says when the proposal was accepted, by whom, and the
 * client's name, email and PAN.
 *
 * Every path that marks a proposal accepted calls this: the client's own link,
 * the CRM's status change and a workflow rule. Runs in a savepoint and never
 * throws — a task must not undo the acceptance it follows.
 */

import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { investors, leads, taskComments, tasks, users } from "@/db/schema";
import { loadTenantLicense } from "@/lib/auth/license";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import { ownPan } from "@/lib/investors/pan-display";
import { actAs } from "@/lib/tasks/history";
import { openSubTasksAsTasks } from "@/lib/tasks/carry-sub-tasks";
import { PROPOSAL_SHARED_TASK_TYPE } from "./shared-task";
import { acceptedComment, type AcceptedBy } from "./accepted-comment";

type Tx = any;

export type AcceptedProposal = {
  id: string;
  tenantId: string;
  proposalNumber: string;
  recipientName: string | null;
  recipientEmail?: string | null;
  investorId?: string | null;
  leadId?: string | null;
  products?: unknown;
};

export async function closeProposalTasksOnAcceptance(
  tx: Tx,
  p: AcceptedProposal,
  input: {
    by: { via: "client"; signatureName?: string | null } | { via: "staff"; userId: string } | { via: "rule" };
    at: Date;
    acceptedItems?: number[] | null;
    partial?: boolean;
  },
): Promise<void> {
  try {
    await tx.transaction(async (sp: Tx) => {
      const userId = input.by.via === "staff" ? input.by.userId : null;

      // This version and the ones it replaced: a revised proposal's earlier
      // "Proposal shared" task is still waiting for the same answer.
      const chain = await sp.execute(sql`
        WITH RECURSIVE chain AS (
          SELECT id, parent_proposal_id FROM proposals
           WHERE id = ${p.id}::uuid AND tenant_id = ${p.tenantId}::uuid
          UNION
          SELECT pr.id, pr.parent_proposal_id FROM proposals pr
            JOIN chain c ON pr.id = c.parent_proposal_id
           WHERE pr.tenant_id = ${p.tenantId}::uuid
        )
        SELECT id::text AS id FROM chain
      `);
      const ids = (chain.rows as Array<{ id: string }>).map((r) => r.id);
      if (!ids.length) return;

      const rows: Array<{ id: string; type: string; status: string; subjectId: string | null }> = await sp
        .select({ id: tasks.id, type: tasks.type, status: tasks.status, subjectId: tasks.subjectId })
        .from(tasks)
        .where(
          and(
            eq(tasks.tenantId, p.tenantId),
            isNull(tasks.deletedAt),
            ne(tasks.status, "cancelled"),
            or(
              and(eq(tasks.type, PROPOSAL_SHARED_TASK_TYPE), inArray(tasks.subjectId, ids)),
              and(
                inArray(sql`${tasks.meta}->>'proposalId'`, ids),
                sql`(${tasks.meta}->>'proposalEvent' = 'change_requested' OR ${tasks.meta}->>'opportunityId' IS NOT NULL)`,
              ),
            ),
          ),
        );
      // An open task is finished. The accepted version's own "Proposal shared"
      // task gets the comment even if someone had already ticked it off.
      const due = rows.filter(
        (t) => t.status !== "completed" || (t.type === PROPOSAL_SHARED_TASK_TYPE && t.subjectId === p.id),
      );
      if (!due.length) return;

      const body = acceptedComment({
        proposalNumber: p.proposalNumber,
        at: input.at,
        by: await describeActor(sp, p.tenantId, input.by),
        client: await clientDetails(sp, p),
        partial: partialOf(p, input),
      });

      await actAs(sp, userId); // the task timeline credits this person
      for (const t of due) {
        if (t.status !== "completed") {
          // completed_at is written by the database when the status changes.
          await sp
            .update(tasks)
            .set({ status: "completed", updatedAt: new Date() })
            .where(and(eq(tasks.id, t.id), eq(tasks.tenantId, p.tenantId)));
        }
        await sp.insert(taskComments).values({
          tenantId: p.tenantId,
          taskId: t.id,
          authorId: userId,
          body,
        });
      }
      await openSubTasksAsTasks(sp, { tenantId: p.tenantId, taskIds: due.map((t) => t.id), actorUserId: userId });
    });
  } catch (e) {
    console.warn("[proposals] acceptance task update skipped:", (e as Error)?.message);
  }
}

async function describeActor(
  tx: Tx,
  tenantId: string,
  by: Parameters<typeof closeProposalTasksOnAcceptance>[2]["by"],
): Promise<AcceptedBy> {
  if (by.via !== "staff") return by;
  const [u] = await tx
    .select({ name: users.name })
    .from(users)
    .where(and(eq(users.id, by.userId), eq(users.tenantId, tenantId)))
    .limit(1);
  return { via: "staff", userName: u?.name ?? null };
}

/**
 * The client as the CRM holds them now — the client record, else the lead, else
 * what the proposal was addressed to. A firm whose licence hides email or PAN
 * does not get them written into a comment either.
 */
async function clientDetails(tx: Tx, p: AcceptedProposal) {
  let investorId = p.investorId ?? null;
  let lead: { name: string | null; email: string | null; pan: string | null } | null = null;
  if (!investorId && p.leadId) {
    const [l] = await tx
      .select({ name: leads.name, email: leads.email, pan: leads.pan, converted: leads.convertedInvestorId })
      .from(leads)
      .where(and(eq(leads.id, p.leadId), eq(leads.tenantId, p.tenantId)))
      .limit(1);
    if (l) {
      lead = l;
      investorId = l.converted ?? null;
    }
  }
  const investor = investorId
    ? (
        await tx
          .select({ name: investors.name, email: investors.email, pan: investors.pan })
          .from(investors)
          .where(and(eq(investors.id, investorId), eq(investors.tenantId, p.tenantId)))
          .limit(1)
      )[0]
    : null;

  const license = await loadTenantLicense(p.tenantId);
  return {
    name: investor?.name || lead?.name || p.recipientName,
    email: isFieldAllowed(license, "investor", "email")
      ? investor?.email || lead?.email || p.recipientEmail || null
      : null,
    // ownPan: a stored import key (a minor under a guardian) is never a PAN.
    pan: isFieldAllowed(license, "investor", "pan") ? ownPan(investor?.pan) ?? ownPan(lead?.pan) : null,
  };
}

function partialOf(p: AcceptedProposal, input: { acceptedItems?: number[] | null; partial?: boolean }) {
  if (!input.partial) return null;
  const products = Array.isArray(p.products) ? (p.products as Array<Record<string, unknown>>) : [];
  const accepted = (input.acceptedItems ?? [])
    .map((i) => products[i])
    .filter(Boolean)
    .map((x) => String(x.schemeName ?? x.policyName ?? x.strategyName ?? x.fundName ?? x.productName ?? "Recommendation"));
  return { accepted, total: products.length };
}
