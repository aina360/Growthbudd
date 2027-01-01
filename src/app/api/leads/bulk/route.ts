import { handleApiError } from "@/lib/api/error-handler";
/**
 * POST /api/leads/bulk — apply one action to many leads at once.
 *
 * Body: { ids: string[], action, value? }
 *   action = "assign"     value = ownerId (uuid) | null   → reassign RM
 *          = "follow_up"  value = ISO date string         → set next follow-up
 *          = "stage"      value = stage key               → move stage (override)
 *          = "lost"       value = lost reason (optional)  → mark not_qualified
 *          = "delete"     (no value)                      → soft-delete (hidden)
 *          = "insurance_status"  value = status key, reason → an insurance lead's own status
 *
 * Tenant-scoped via withTenant + RLS; only leads in the caller's tenant are
 * touched. Audited as a single bulk action.
 *
 * Needs "edit all leads". The insurance desk (lib/insurance/desk-bulk) may
 * assign, delete and change the status of the insurance leads it can edit one
 * by one; the others are left and counted in `skipped`.
 *
 * "stage" and "lost" move each lead's journey (blueprint) the way a Kanban
 * drag does — an admin override, recorded in its history — so the journey
 * card and leads.stage never disagree. A lead whose journey refuses the move
 * (a finished journey) is left as it is and counted in `skipped`.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireRecordDelete } from "@/lib/auth/record-delete";
import { can, require as requireCap } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { leads, users, eventsOutbox } from "@/db/schema";
import { scoreFields } from "@/lib/leads/score";
import { CANONICAL_LEAD_STAGES } from "@/lib/leads/normalize";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { transitionTo } from "@/lib/blueprints/engine";
import { MOVABLE_STAGES, PICKABLE_STATUSES, statusProblem } from "@/lib/insurance/leads/core";
import { hasInsuranceLeads } from "@/lib/insurance/leads/service";
import { deskLeads, deskMayBulkLeads, leadsForOwner, setLeadStatuses } from "@/lib/insurance/desk-bulk";
import { ownLeadSql } from "@/lib/insurance/staff-line";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const dynamic = "force-dynamic";

const Body = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
  action: z.enum(["assign", "follow_up", "stage", "lost", "delete", "insurance_status"]),
  value: z.string().nullable().optional(),
  /** insurance_status only: why the leads were lost. */
  reason: z.string().max(300).nullable().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    // Bulk acts on arbitrary lead ids (no per-row ownership re-check), so it's a
    // manager-level capability — RMs do single-lead edits via their own routes.
    // The insurance desk's ids are re-checked row by row below.
    const editsAll = can(session.roles, "lead.edit.all", session.permissions);
    if (!editsAll && !(await deskMayBulkLeads(session))) requireCap(session.roles, "lead.edit.all", session.permissions);
    // A lapsed tenant must not be able to mutate the pipeline in bulk (the
    // single-lead PATCH already enforces this; bulk skipped it).
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "invalid body", issues: parsed.error.issues }, { status: 400 });
    }
    const { action, value } = parsed.data;
    let { ids } = parsed.data;
    if (!editsAll && !["assign", "delete", "insurance_status"].includes(action)) requireCap(session.roles, "lead.edit.all", session.permissions);
    if (action === "delete") requireRecordDelete(session);
    const insurance = await hasInsuranceLeads(session);
    const meta = clientMetaFromHeaders(req.headers);

    if (action === "insurance_status") {
      const status = PICKABLE_STATUSES.find((s) => s.key === value)?.key;
      if (!insurance || !status) return NextResponse.json({ error: "Choose a status." }, { status: 400 });
      const reason = parsed.data.reason ?? null;
      const problem = statusProblem(status, reason);
      if (problem) return NextResponse.json({ error: problem }, { status: 400 });
      const changed = await withTenant(session.tenantId, (tx) => setLeadStatuses(tx, session, ids, { status, reason }, meta));
      return NextResponse.json({ ok: true, updated: changed, skipped: new Set(ids).size - changed });
    }

    const patch: Record<string, any> = { updatedAt: new Date() };
    switch (action) {
      case "assign":
        if (value && value.length > 0) {
          if (!UUID_RE.test(value)) {
            return NextResponse.json({ error: "assign value must be a user id" }, { status: 400 });
          }
          // Assigning to an out-of-tenant uuid would orphan the leads under an
          // owner who can't see them — verify the target is a user in this firm.
          const exists = await withTenant(session.tenantId, async (tx) => {
            const [u] = await tx
              .select({ id: users.id })
              .from(users)
              .where(and(eq(users.id, value), eq(users.tenantId, session.tenantId)))
              .limit(1);
            return !!u;
          });
          if (!exists) return NextResponse.json({ error: "selected owner is not a user in this firm" }, { status: 400 });
          patch.ownerId = value;
        } else {
          patch.ownerId = null;
        }
        break;
      case "follow_up":
        if (!value) return NextResponse.json({ error: "value (date) required" }, { status: 400 });
        patch.nextFollowUpAt = new Date(value);
        break;
      case "stage":
        if (!value) return NextResponse.json({ error: "value (stage) required" }, { status: 400 });
        // Guard the enum: a raw arbitrary stage would violate the column check
        // (500) or store garbage. Only canonical stage keys are accepted.
        if (!(CANONICAL_LEAD_STAGES as readonly string[]).includes(value)) {
          return NextResponse.json({ error: "invalid stage" }, { status: 400 });
        }
        patch.stage = value;
        patch.stageChangedAt = new Date();
        break;
      case "lost":
        patch.stage = "not_qualified";
        patch.lostAt = new Date();
        patch.lostReason = value || "Bulk-marked not qualified";
        break;
      case "delete":
        // Mirror the single-lead DELETE: soft-delete with the __deleted__
        // sentinel so these leads are HIDDEN from every list / kanban / KPI
        // (filtered out), not dumped into the genuine "Not qualified" bucket.
        patch.stage = "not_qualified";
        patch.stageChangedAt = new Date();
        patch.lostAt = new Date();
        patch.lostReason = "__deleted__";
        break;
    }

    const { count, skipped } = await withTenant(session.tenantId, async (tx) => {
      // Someone on one insurance line never touches the other line's leads.
      if (session.insuranceLine) ids = (await tx.select({ id: leads.id }).from(leads).where(and(inArray(leads.id, ids), ownLeadSql(session, "leads")))).map((l) => l.id);
      const asked = new Set(parsed.data.ids).size;
      if (!editsAll) ids = await deskLeads(tx, session, ids);
      if (insurance && action === "assign" && patch.ownerId) ids = await leadsForOwner(tx, session, ids, patch.ownerId);
      const left = insurance ? asked - new Set(ids).size : 0;
      // Move the journey first; only leads it moved get the rest of the patch.
      let targetIds = ids;
      const refused: string[] = [];
      if (action === "stage" || action === "lost") {
        const visible = await tx.select({ id: leads.id, insuranceProduct: leads.insuranceProduct }).from(leads).where(inArray(leads.id, ids));
        targetIds = [];
        for (const { id, insuranceProduct } of visible) {
          if (insuranceProduct && !MOVABLE_STAGES.includes(patch.stage)) { refused.push(id); continue; }
          const moved = await transitionTo(tx, session.tenantId, id, patch.stage, {
            actorUserId: session.userId,
            actorRoles: session.roles ?? [],
            remarks: action === "lost" ? `Bulk-marked not qualified: ${patch.lostReason}` : "Bulk stage change.",
            systemBypass: true,
            ...meta,
          });
          if (moved.ok) targetIds.push(id);
          else refused.push(id);
        }
      }

      // Whose each was, so a mistaken hand-over can be put right.
      const owners = action === "assign" ? await tx.select({ id: leads.id, ownerId: leads.ownerId }).from(leads).where(inArray(leads.id, targetIds)) : [];
      // Where each stood, so Trash can put it back there.
      const stood = action === "delete" ? await tx.select({ id: leads.id, stage: leads.stage }).from(leads).where(inArray(leads.id, targetIds)) : [];

      // Tenant isolation is enforced by RLS (withTenant sets app.tenant_id);
      // matching the single-lead route convention — scope by id only, never
      // add a redundant tenant_id predicate. RLS guarantees only the caller's
      // tenant's leads are visible/updatable.
      const updated = targetIds.length
        ? await tx
            .update(leads)
            .set(patch as any)
            .where(inArray(leads.id, targetIds))
            .returning({ id: leads.id })
        : [];

      // Re-score affected leads when the action changed a scoring input (stage,
      // follow-up momentum, or marking lost). Owner reassignment doesn't move
      // the score, so we skip the recompute there.
      if (action === "stage" || action === "lost" || action === "follow_up") {
        const touchedIds = updated.map((u) => u.id);
        if (touchedIds.length) {
          const rows = await tx.select().from(leads).where(inArray(leads.id, touchedIds));
          for (const l of rows) {
            const sf = scoreFields({
              source: l.source,
              stage: l.stage,
              intendedAmount: l.intendedAmount,
              lastContactAt: l.lastContactAt,
              nextFollowUpAt: l.nextFollowUpAt,
              stageChangedAt: l.stageChangedAt,
              email: l.email,
              phone: l.phone,
              pan: l.pan,
              interestProducts: l.interestProducts,
            });
            await tx.update(leads).set(sf as any).where(eq(leads.id, l.id));
          }
        }
      }

      // Emit lead.updated per affected lead so record_action "edit" workflow
      // rules fire on bulk changes too (not just on /won + single edits). The
      // after-snapshot is the post-update row; before is omitted — bulk is a
      // coarse admin action, not a field-level change worth diffing.
      const finalIds = updated.map((u) => u.id);
      if (finalIds.length) {
        const finalRows = await tx.select().from(leads).where(inArray(leads.id, finalIds));
        await tx.insert(eventsOutbox).values(
          finalRows.map((l) => ({
            tenantId: session.tenantId,
            kind: action === "delete" ? "lead.deleted" : "lead.updated",
            entityType: "lead",
            entityId: l.id,
            after: l as any,
            meta: { userId: session.userId, source: `bulk_${action}` } as any,
          })) as any
        );
      }

      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: `lead.bulk_${action}`,
        entityType: "lead",
        entityId: session.tenantId,
        ...(stood.length ? { before: { stages: Object.fromEntries(stood.map((l) => [l.id, l.stage])) } as any } : {}),
        ...(owners.length ? { before: { owners: Object.fromEntries(owners.map((l) => [l.id, l.ownerId])) } as any } : {}),
        after: { action, value: value ?? null, count: updated.length, ids, skipped: refused } as any,
        ...meta,
      });
      return { count: updated.length, skipped: refused.length + left };
    });

    return NextResponse.json({ ok: true, updated: count, skipped });
  } catch (err: any) {
    return handleApiError(err);
  }
}
