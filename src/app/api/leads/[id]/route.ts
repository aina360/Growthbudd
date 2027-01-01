import { handleApiError } from "@/lib/api/error-handler";
/**
 * Single-lead endpoints.
 *
 *   GET    /api/leads/[id]   — fetch one lead
 *   PATCH  /api/leads/[id]   — partial update
 *   DELETE /api/leads/[id]   — soft delete (stage='lost', lostReason='deleted')
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense, loadTenantLicense } from "@/lib/auth/license";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { leads, eventsOutbox, users } from "@/db/schema";
import { createNotification } from "@/lib/notifications/create";
import { LEAD_ASSIGN_FLAG, mayChangeLeadOwner } from "@/lib/leads/assign-rule";
import { canEditAllLeads, loadEditableLead, loadViewableLead } from "@/lib/leads/access";
import { scoreFields } from "@/lib/leads/score";
import { leadAmountInput } from "@/lib/leads/amount";
import { transitionTo } from "@/lib/blueprints/engine";
import {
  normalizeEmail,
  normalizeLeadSource,
  normalizeLeadStage,
  normalizePan,
  normalizePhoneLast10,
} from "@/lib/leads/normalize";
import { LEAD_TYPE_KEYS } from "@/lib/leads/conversion";
import { panInput } from "@/lib/leads/pan-field";
import { LEAD_PRODUCTS, POLICY_NATURES } from "@/lib/insurance/leads/core";
import { assertInsuranceStage, hasInsuranceLeads, insurancePatch } from "@/lib/insurance/leads/service";
import { leadCells } from "@/lib/sheet/cells";
import { clashBody, findSheetClash } from "@/lib/sheet/conflict-server";
import { assertOwnLeadProduct } from "@/lib/insurance/staff-line";

export const dynamic = "force-dynamic";

const Patch = z.object({
  name: z.string().min(2).max(120).optional(),
  leadType: z.enum(LEAD_TYPE_KEYS).nullable().optional(),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().optional(),
  pan: panInput,
  city: z.string().optional(),
  pincode: z.string().optional(),
  source: z.string().optional(),
  sourceCampaign: z.string().optional(),
  stage: z.string().optional(),
  ownerId: z.string().uuid().optional(),
  intendedAmount: z.string().optional(),
  followUpNotes: z.string().optional(),
  nextFollowUpAt: z.string().optional(),
  lostReason: z.string().optional(),
  notes: z.string().optional(),
  /** Insurance leads (flag insuranceLeads); ignored for any other firm. */
  insuranceProduct: z.enum(LEAD_PRODUCTS as [string, ...string[]]).nullable().optional(),
  policyNature: z.enum(POLICY_NATURES).nullable().optional(),
  companyName: z.string().trim().max(200).nullable().optional(),
  doNotContact: z.boolean().optional(),
  /** Sheet view: what these fields showed when it was opened (lib/sheet/conflict-server.ts). */
  expected: z.record(z.string(), z.string()).optional(),
});

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    const row = await withTenant(session.tenantId, async (tx) => loadViewableLead(tx, session, id));
    if (!row) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(row);
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    await assertActiveLicense(session.tenantId, session.roles);

    const parse = Patch.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body", issues: parse.error.issues }, { status: 400 });
    const clientMeta = clientMetaFromHeaders(req.headers);
    const insurance = await hasInsuranceLeads(session);
    // This firm lets whoever may edit a lead hand it to anyone in the team.
    const handsOver = (await loadTenantLicense(session.tenantId)).featureFlags?.[LEAD_ASSIGN_FLAG] === true;

    const result = await withTenant(session.tenantId, async (tx) => {
      const before = await loadEditableLead(tx, session, id);
      const { expected, ...fields } = parse.data;
      const clash = await findSheetClash(tx, { tenantId: session.tenantId, entityType: "lead", entityId: id, now: leadCells(before), expected });
      if (clash) return { clash };
      const patch: Record<string, any> = { ...fields };
      if (!insurance) {
        delete patch.insuranceProduct; delete patch.policyNature; delete patch.companyName; delete patch.doNotContact;
      } else {
        assertOwnLeadProduct(session, patch.insuranceProduct);
        if ("companyName" in patch) patch.companyName = patch.companyName || null;
        if ("insuranceProduct" in patch && patch.insuranceProduct !== before.insuranceProduct) Object.assign(patch, insurancePatch(before, patch.insuranceProduct));
        const product = "insuranceProduct" in patch ? patch.insuranceProduct : before.insuranceProduct;
        if (!product) patch.policyNature = null;
        else if (!("policyNature" in patch ? patch.policyNature : before.policyNature)) patch.policyNature = "New";
      }
      // loadEditableLead has already refused a lead this person may not edit.
      if (!mayChangeLeadOwner({ editsAll: canEditAllLeads(session), editsOwn: true, flag: handsOver }) && !(session.mobile && session.roles.includes("rm"))) delete patch.ownerId;
      // Reassigning the owner must stay inside the firm — a uuid from another
      // tenant would orphan the lead under someone who can't see it.
      if (patch.ownerId && patch.ownerId !== before.ownerId) {
        const [u] = await tx
          .select({ id: users.id, branchId: users.branchId, status: users.status })
          .from(users)
          .where(and(eq(users.id, patch.ownerId), eq(users.tenantId, session.tenantId)))
          .limit(1);
        if (!u) return "bad_owner" as const;
        if (u.status !== "active") return "bad_owner" as const;
        if (session.mobile && !handsOver && !session.roles.some(r => ["owner", "ops", "back_office"].includes(r))
          && (!session.branchId || u.branchId !== session.branchId)) return "bad_owner" as const;
        if (session.mobile) patch.branchId = u.branchId;
      }
      if (Object.prototype.hasOwnProperty.call(patch, "email")) {
        patch.email = patch.email || null;
        patch.emailNormalized = normalizeEmail(patch.email);
      }
      if (Object.prototype.hasOwnProperty.call(patch, "phone")) {
        patch.phone = patch.phone || null;
        patch.phoneNormalized = normalizePhoneLast10(patch.phone);
      }
      if (Object.prototype.hasOwnProperty.call(patch, "pan")) {
        patch.pan = normalizePan(patch.pan);
      }
      if (Object.prototype.hasOwnProperty.call(patch, "source")) {
        patch.source = normalizeLeadSource(patch.source);
      }
      if (Object.prototype.hasOwnProperty.call(patch, "stage")) {
        patch.stage = normalizeLeadStage(patch.stage);
        if (patch.stage === before.stage) {
          delete patch.stage;
        } else {
          assertInsuranceStage(before, patch.stage);
          // Through the journey, as the board and the bulk change do — a raw
          // write left the journey card and leads.stage disagreeing.
          const moved = await transitionTo(tx, session.tenantId, id, patch.stage, {
            actorUserId: session.userId,
            actorRoles: session.roles ?? [],
            remarks: "Stage changed on the lead.",
            systemBypass: true,
            ...clientMeta,
          });
          if (!moved.ok) throw Object.assign(new Error(moved.reason ?? "The journey cannot move to that stage."), { status: 409 });
          patch.stageChangedAt = new Date();
        }
      }
      // An amount already on file goes back as it is; a changed one must be a number.
      if ("intendedAmount" in patch) {
        if ((patch.intendedAmount ?? "") === (before.intendedAmount ?? "")) delete patch.intendedAmount;
        else {
          patch.intendedAmount = leadAmountInput(patch.intendedAmount);
          // The pipeline reads expected_business_amount first, so it follows the edit.
          if (before.expectedBusinessAmount != null) patch.expectedBusinessAmount = patch.intendedAmount;
        }
      }
      if (Object.prototype.hasOwnProperty.call(patch, "nextFollowUpAt")) {
        patch.nextFollowUpAt = patch.nextFollowUpAt ? new Date(patch.nextFollowUpAt) : null;
      }
      // Re-score on edit. The deterministic score depends on source / stage /
      // amount / contact fields; recompute from the merged row so an edit moves
      // the hot/warm/cold band immediately (previously only create + the stage
      // route re-scored, so editing the intended amount left the score stale).
      const merged: any = { ...before, ...patch };
      const scored = scoreFields({
        source: merged.source,
        stage: merged.stage,
        intendedAmount: merged.intendedAmount,
        lastContactAt: merged.lastContactAt,
        nextFollowUpAt: merged.nextFollowUpAt,
        stageChangedAt: merged.stageChangedAt,
        email: merged.email,
        phone: merged.phone,
        pan: merged.pan,
        interestProducts: merged.interestProducts,
      });
      const after = await tx
        .update(leads)
        .set({ ...patch, ...scored, updatedAt: new Date() } as any)
        .where(and(eq(leads.id, id), eq(leads.tenantId, session.tenantId)))
        .returning();

      // Emit lead.updated (before/after) so the workflow-rules engine can react
      // to a lead edit — e.g. a stage change made from the edit panel. (Only the
      // /won route emitted this before, so panel edits fired no automations.)
      await tx.insert(eventsOutbox).values({
        tenantId: session.tenantId,
        kind: "lead.updated",
        entityType: "lead",
        entityId: id,
        before: before as any,
        after: (after[0] ?? before) as any,
        meta: { userId: session.userId } as any,
      } as any);

      if (handsOver && patch.ownerId && patch.ownerId !== before.ownerId && patch.ownerId !== session.userId) {
        await createNotification(tx, {
          tenantId: session.tenantId,
          userId: patch.ownerId,
          kind: "lead.assigned",
          title: "Lead assigned to you",
          body: before.name,
          linkUrl: `/dashboard/leads/${id}`,
        });
      }

      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "lead.update",
        entityType: "lead",
        entityId: id,
        // The old value of every field that was sent, so the trail says what it was.
        before: { ...Object.fromEntries(Object.keys(patch).map((k) => [k, (before as Record<string, unknown>)[k] ?? null])), name: before.name, stage: before.stage } as any,
        after: patch as any,
        ...clientMeta,
      });
      return after[0];
    });
    if (result === "bad_owner") return NextResponse.json({ error: "selected owner is not a user in this firm" }, { status: 400 });
    if (!result) return NextResponse.json({ error: "not found" }, { status: 404 });
    if ("clash" in result && result.clash) return NextResponse.json(clashBody(result.clash), { status: 409 });
    return NextResponse.json(result);
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    await assertActiveLicense(session.tenantId, session.roles);

    const clientMeta = clientMetaFromHeaders(req.headers);
    await withTenant(session.tenantId, async (tx) => {
      const before = await loadEditableLead(tx, session, id);
      await tx
        .update(leads)
        .set({
          stage: "not_qualified",
          stageChangedAt: new Date(),
          // Distinct sentinel so deleted leads are HIDDEN from every lead list /
          // kanban / KPI (filtered out), instead of polluting the genuine
          // "Not qualified" bucket. (A real archived_at column is staged for the
          // next migration; this is the no-migration equivalent.)
          lostReason: "__deleted__",
          lostAt: new Date(),
          updatedAt: new Date(),
        } as any)
        .where(and(eq(leads.id, id), eq(leads.tenantId, session.tenantId)));
      await tx.insert(eventsOutbox).values({
        tenantId: session.tenantId,
        kind: "lead.deleted",
        entityType: "lead",
        entityId: id,
        meta: { userId: session.userId } as any,
      } as any);
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "lead.delete",
        entityType: "lead",
        entityId: id,
        before: { name: before.name, stage: before.stage } as any,
        ...clientMeta,
      });
    });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return handleApiError(err);
  }
}
