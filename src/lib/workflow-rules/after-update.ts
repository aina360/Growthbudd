/**
 * A workflow rule's "Update field" writes the column straight to the table.
 * The screens that make the same change run automations alongside the write —
 * a completed meeting moves the client's review, an inactive client's SIPs
 * stop, a lapsed policy is dated for lost business — and a rule that skipped
 * them left the record changed but every figure built on it stale.
 *
 * `afterRuleFieldUpdate` runs those automations for the fields a rule may
 * write, given the row as it was before the write. `moveLeadStageForRule`
 * moves a lead's stage through the journey (transitionTo), as bulk stage
 * change does, rather than writing `leads.stage` past it.
 *
 * Each hook runs in a savepoint: a failed automation is reported, never
 * allowed to abort the rule's transaction.
 */

import { sql } from "drizzle-orm";
import { recordAudit } from "@/lib/audit";
import { transitionTo } from "@/lib/blueprints/engine";
import { syncTaskBusinessEntry } from "@/lib/business/create-entry";
import { setFamilyRmFromClient } from "@/lib/families/head-rm";
import { applyInactive } from "@/lib/investors/demise";
import { advanceJourneyForProposal, notifyOpportunity } from "@/lib/proposals/journey";
import { closeProposalTasksOnAcceptance } from "@/lib/proposals/accepted-tasks";
import { applyMeetingCompleted, applyMeetingNoShow, cancelMeetingReminders } from "@/lib/review-meetings/complete";
import { spawnNextOccurrence } from "@/lib/tasks/recurrence";
import { proposals, reviewMeetings, tasks } from "@/db/schema";
import { and, eq } from "drizzle-orm";

type Tx = any;
type Row = Record<string, unknown>;

/** Old journey words a rule or recipe may still write, and the step each means. */
const LEGACY_STAGE: Record<string, string> = {
  contacted: "call_done",
  proposal_shared: "proposal_sent",
  docs_requested: "request_documents",
  docs_received: "documents_received",
  lost: "not_qualified",
  not_interested: "not_qualified",
};

/**
 * Move a lead to `stage` through its journey, as bulk stage change does
 * (system move: the rule is the firm's own configuration). An old stage word
 * is read as the journey step it means. A stage the journey does not have is
 * written as it was before this change, so a rule configured with one keeps
 * working — and says so in its result.
 */
export async function moveLeadStageForRule(
  tx: Tx, tenantId: string, leadId: string, stage: string, remarks: string,
): Promise<{ ok: boolean; detail: string }> {
  const target = LEGACY_STAGE[stage] ?? stage;
  // The workflow moving the stage does its own sending (the request-documents
  // recipe sends the checklist itself): the step's on-enter automations stay
  // quiet, or the client gets everything twice.
  const moved = await transitionTo(tx, tenantId, leadId, target, { remarks, systemBypass: true, suppressAutomations: true });
  if (moved.ok) return { ok: true, detail: `stage → ${target}` };
  if (moved.code === "stage_not_found") {
    await tx.execute(sql`
      UPDATE leads SET stage = ${stage}, stage_changed_at = now(), updated_at = now()
       WHERE id = ${leadId}::uuid AND tenant_id = ${tenantId}::uuid AND stage IS DISTINCT FROM ${stage}`);
    return { ok: true, detail: `stage → ${stage} (not a journey step; written as is)` };
  }
  return { ok: false, detail: moved.reason ?? `stage not moved (${moved.code ?? "refused"})` };
}

/** Someone to act as: the record's RM / assignee, else the firm's owner. */
async function actorFor(tx: Tx, tenantId: string, preferred: unknown): Promise<string | null> {
  if (typeof preferred === "string" && preferred) return preferred;
  const r = await tx.execute(sql`
    SELECT id FROM users WHERE tenant_id = ${tenantId}::uuid AND 'owner' = ANY(roles) AND deleted_at IS NULL
     ORDER BY created_at LIMIT 1`);
  return ((r.rows ?? [])[0] as { id: string } | undefined)?.id ?? null;
}

async function savepoint(tx: Tx, what: string, fn: (sp: Tx) => Promise<unknown>): Promise<string | null> {
  try {
    await tx.transaction(async (sp: Tx) => { await fn(sp); });
    return null;
  } catch (e) {
    return `${what} skipped: ${(e as Error)?.message ?? String(e)}`;
  }
}

/**
 * Run what the screens run for the fields this write changed. `before` is the
 * row (snake_case) read before the write; `updates` the columns written.
 * Returns notes on any automation that could not run.
 */
export async function afterRuleFieldUpdate(
  tx: Tx,
  args: { tenantId: string; table: string; id: string; before: Row; updates: Record<string, unknown> },
): Promise<string[]> {
  const { tenantId, table, id, before, updates } = args;
  const notes: string[] = [];
  const changed = (k: string) => k in updates && String(updates[k] ?? "") !== String(before[k] ?? "");
  const run = async (what: string, fn: (sp: Tx) => Promise<unknown>) => {
    const n = await savepoint(tx, what, fn);
    if (n) notes.push(n);
  };

  if (table === "review_meetings" && changed("status")) {
    const to = String(updates.status);
    const [row] = await tx.select().from(reviewMeetings)
      .where(and(eq(reviewMeetings.id, id), eq(reviewMeetings.tenantId, tenantId))).limit(1);
    if (row) {
      const actorId = await actorFor(tx, tenantId, row.rmId);
      const prior = { ...row, status: before.status } as typeof row;
      if (to === "completed" && actorId) {
        await run("meeting completion", async (sp) => {
          await sp.update(reviewMeetings).set({ actualEndAt: new Date() })
            .where(and(eq(reviewMeetings.id, id), eq(reviewMeetings.tenantId, tenantId)));
          await applyMeetingCompleted(sp, { tenantId, actorId, before: prior, reviewedAt: row.meetingDate });
        });
      } else if (to === "no_show" && actorId) {
        await run("no-show follow-up", (sp) => applyMeetingNoShow(sp, { tenantId, actorId, before: prior }));
      } else if (to === "cancelled") {
        await run("meeting reminders", (sp) => cancelMeetingReminders(sp, tenantId, [id]));
      }
    }
  }

  if (table === "investors") {
    if (changed("status") && updates.status === "inactive") {
      await run("inactive client", (sp) => applyInactive(sp, { tenantId, investorId: id, actorUserId: null }));
    }
    if (changed("rm_id") && typeof updates.rm_id === "string" && updates.rm_id) {
      await run("family RM", (sp) => setFamilyRmFromClient(sp, { tenantId, investorId: id, rmId: updates.rm_id as string, actorUserId: null }));
    }
  }

  if (table === "insurance_policies" && changed("status")) {
    // Lost business and retention date a status change from this audit row.
    await recordAudit(tx, {
      tenantId, actorUserId: null, actorType: "workflow", action: "insurance.update",
      entityType: "insurance_policy", entityId: id,
      before: { status: before.status },
      after: { status: updates.status, source: "workflow_rule" },
    });
  }

  if (table === "tasks" && changed("status")) {
    const [task] = await tx.select().from(tasks).where(and(eq(tasks.id, id), eq(tasks.tenantId, tenantId))).limit(1);
    if (task) {
      const actorId = await actorFor(tx, tenantId, task.assigneeId);
      const prior = { ...task, status: before.status } as typeof task;
      const to = String(updates.status);
      const was = String(before.status ?? "");
      if (actorId) {
        const ctx = { tenantId, userId: actorId };
        if (to === "completed") {
          await run("task business entry", (sp) => syncTaskBusinessEntry(sp, ctx, prior, "completed"));
          await run("next occurrence", (sp) => spawnNextOccurrence(sp, prior, actorId));
        } else if (to === "cancelled") {
          await run("task business entry", (sp) => syncTaskBusinessEntry(sp, ctx, prior, "cancelled"));
        } else if (was === "cancelled" || was === "completed") {
          await run("task business entry", (sp) => syncTaskBusinessEntry(sp, ctx, prior, "reopened"));
        }
      }
    }
  }

  if (table === "service_requests" && changed("status")) {
    // As on the ticket: resolved date stamped once, moving off "open" is the
    // first response (else the nightly scan escalates it as a missed response).
    const to = String(updates.status);
    await tx.execute(sql`
      UPDATE service_requests SET
        resolved_at = CASE WHEN ${to} IN ('resolved', 'closed') THEN COALESCE(resolved_at, now()) ELSE resolved_at END,
        responded_at = CASE WHEN ${to} <> 'open' THEN COALESCE(responded_at, now()) ELSE responded_at END
       WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid`);
  }

  if (table === "proposals" && changed("status")) {
    // The opportunity the proposal answers moves as when the proposals module
    // sends, or the client accepts / declines.
    // Sent / accepted also move a lead's journey, forward only.
    const to = String(updates.status);
    if (to === "rejected") await notifyOpportunity(tx, tenantId, id, "declined");
    else if (to === "sent" || to === "accepted" || to === "partially_approved") {
      const [p] = await tx.select().from(proposals).where(and(eq(proposals.id, id), eq(proposals.tenantId, tenantId))).limit(1);
      if (p) {
        if (to !== "sent") {
          await run("proposal tasks", (sp) =>
            closeProposalTasksOnAcceptance(sp, p, {
              by: { via: "rule" },
              at: p.acceptedAt ?? new Date(),
              acceptedItems: (p.acceptedItems as number[] | null) ?? null,
              partial: to === "partially_approved",
            }));
        }
        await run("proposal journey", (sp) =>
          advanceJourneyForProposal(sp, p, to === "sent" ? "proposal.sent" : "proposal.accepted", "Workflow rule: proposal status changed."));
      }
    }
  }

  return notes;
}
