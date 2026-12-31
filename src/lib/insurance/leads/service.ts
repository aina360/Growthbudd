/** Insurance leads (flag "insuranceLeads"): who has them, the status change, and what conversion carries. Server only. */

import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { eventsOutbox, leads } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { loadTenantLicense } from "@/lib/auth/license";
import type { SessionUser } from "@/lib/auth/session";
import { transitionTo } from "@/lib/blueprints/engine";
import { scoreFields } from "@/lib/leads/score";
import { loadRecordNotes } from "@/lib/notes/record-notes";
import { fromLeadNotes } from "@/lib/timeline";
import { INSURANCE_LEAD_STAGES, INSURANCE_LEADS_FLAG, insuranceLeadStatus, isInsuranceLead, JUNK_REASON, LEAD_STATUSES, MOVABLE_STAGES, statusProblem, type LeadStatusKey } from "./core";

type Lead = typeof leads.$inferSelect;
type Meta = { ipAddress?: string | null; userAgent?: string | null };

export async function hasInsuranceLeads(session: Pick<SessionUser, "tenantId" | "roles">): Promise<boolean> {
  return (await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.[INSURANCE_LEADS_FLAG] === true;
}

const refuse = (message: string, status = 409) => Object.assign(new Error(message), { status });

/** Naming a product puts the lead on the insurance path, which a lead already in the investment steps cannot join. */
export function insurancePatch(before: Lead, product: string | null): { insuranceProduct: string | null; pipeline?: string } {
  if (product && !before.insuranceProduct && !INSURANCE_LEAD_STAGES.includes(before.stage ?? "new")) {
    throw refuse("This lead is already in the investment steps (documents, KYC, mandate). Add a new lead for the insurance.");
  }
  if (product) return { insuranceProduct: product, pipeline: "insurance" };
  return { insuranceProduct: null, ...(before.insuranceProduct ? { pipeline: "mf" } : {}) };
}

/** An insurance lead has no documents, KYC or mandate step to be moved to, and is won only with its client. */
export function assertInsuranceStage(lead: Pick<Lead, "insuranceProduct">, stage: string): void {
  if (!isInsuranceLead(lead) || MOVABLE_STAGES.includes(stage)) return;
  throw refuse(INSURANCE_LEAD_STAGES.includes(stage) ? "Use Convert to client." : "An insurance lead has no such step.");
}

export async function setInsuranceLeadStatus(tx: Tx, session: SessionUser, lead: Lead, to: { status: LeadStatusKey; reason: string | null }, meta: Meta): Promise<Lead> {
  if (!isInsuranceLead(lead)) throw refuse("This is not an insurance lead.", 400);
  if (lead.convertedInvestorId) throw refuse("This lead is already a client.");
  const reason = to.status === "junk" ? JUNK_REASON : to.status === "lost" ? to.reason?.trim() ?? null : null;
  const problem = statusProblem(to.status, reason);
  if (problem) throw refuse(problem, 400);
  if (insuranceLeadStatus(lead)?.key === to.status && (lead.lostReason ?? null) === reason) return lead;

  const stage = LEAD_STATUSES.find((s) => s.key === to.status)!.stage;
  if (stage !== lead.stage) {
    const moved = await transitionTo(tx, session.tenantId, lead.id, stage, {
      actorUserId: session.userId, actorRoles: session.roles ?? [], remarks: reason ?? "Status changed.", systemBypass: true, ...meta,
    });
    if (!moved.ok) throw refuse(moved.reason ?? "The status could not be changed.");
  }
  const now = new Date();
  const next = { ...lead, stage, stageChangedAt: now } as Lead;
  const [after] = await tx.update(leads)
    .set({ stage: stage as Lead["stage"], stageChangedAt: now, lostReason: reason, lostAt: reason ? now : null, updatedAt: now, ...scoreFields(next, now.getTime()) })
    .where(and(eq(leads.id, lead.id), eq(leads.tenantId, session.tenantId))).returning();
  const event = { tenantId: session.tenantId, entityType: "lead", entityId: lead.id };
  await tx.insert(eventsOutbox).values([
    { ...event, kind: `lead.stage.${stage}`, before: { stage: lead.stage }, after: { stage }, meta: { userId: session.userId } },
    { ...event, kind: "lead.updated", before: lead, after, meta: { userId: session.userId, source: "insurance_status" } },
  ]);
  await recordAudit(tx, {
    tenantId: session.tenantId, actorUserId: session.userId, action: "lead.stage_change", entityType: "lead", entityId: lead.id,
    before: { stage: lead.stage, lostReason: lead.lostReason ?? null }, after: { stage, status: to.status, lostReason: reason }, ...meta,
  });
  return after;
}

/**
 * The lead's notes, calls and tasks, onto the client. The shared conversion
 * already carries files, meetings, messages and proposals. A task keeps its
 * link to the lead and gains the client.
 */
export async function carryNotesAndTasks(tx: Tx, tenantId: string, lead: Pick<Lead, "id" | "followUpNotes">, investorId: string, userId: string): Promise<void> {
  // The older text log: only what the activity log does not already hold.
  const log = lead.followUpNotes?.trim() ?? "";
  const typed: Array<{ at: string; text: string }> = !log ? []
    : fromLeadNotes(log).length ? (await loadRecordNotes(tx, tenantId, { type: "lead", id: lead.id }, log)).filter((n) => n.id.startsWith("note-")).map((n) => ({ at: new Date(n.at).toISOString(), text: n.body! }))
    : [{ at: new Date().toISOString(), text: log }];
  await tx.execute(sql`
    UPDATE activities SET subject_type = 'investor', subject_id = ${investorId}::uuid, updated_at = now()
     WHERE tenant_id = ${tenantId}::uuid AND subject_type = 'lead' AND subject_id = ${lead.id}::uuid`);
  await tx.execute(sql`
    UPDATE tasks SET related_lead_id = ${lead.id}::uuid, related_investor_id = COALESCE(related_investor_id, ${investorId}::uuid),
           subject_type = 'investor', subject_id = ${investorId}::uuid, updated_at = now()
     WHERE tenant_id = ${tenantId}::uuid AND deleted_at IS NULL
       AND (related_lead_id = ${lead.id}::uuid OR (subject_type = 'lead' AND subject_id = ${lead.id}::uuid))`);
  for (const n of typed) {
    await tx.execute(sql`
      INSERT INTO activities (tenant_id, subject_type, subject_id, kind, notes, occurred_at, owner_user_id)
      VALUES (${tenantId}::uuid, 'investor', ${investorId}::uuid, 'note', ${n.text}, ${n.at}::timestamptz, ${userId}::uuid)`);
  }
}
