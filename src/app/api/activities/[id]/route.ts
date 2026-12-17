import { handleApiError } from "@/lib/api/error-handler";
/**
 * Single activity.
 *
 *   GET    /api/activities/[id]  — one activity's full detail (mobile detail screen)
 *   PATCH  /api/activities/[id]  — edit outcome/notes/status/follow-up
 *   DELETE /api/activities/[id]  — remove a mis-logged activity
 *
 * Authors can edit their own; managers (owner/branch_head) can edit any.
 * Rewriting a lead's note also rewrites its copy in the lead's text log.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { withIdempotentMutation } from "@/lib/api/idempotent-mutation";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { mobileActivityScope } from "@/lib/mobile/access";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { ACTIVITY_DIRECTIONS, ACTIVITY_STATUSES, activities } from "@/db/schema";
import { activityScopeSql } from "@/lib/activities/scope";
import { CALL_PURPOSE_KEYS, CALL_RESULT_KEYS } from "@/lib/activities/call-fields";
import { rewriteLeadNoteBlock, safeNoteText } from "@/lib/notes/lead-note-blocks";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    const row = await withTenant(session.tenantId, async (tx) => {
      const r = await tx.execute(sql`
        SELECT a.id, a.kind, a.direction, a.status, a.subject, a.notes,
               a.occurred_at, a.duration_sec, a.next_followup_at,
               a.subject_type, a.subject_id, a.subject_name, a.subject_phone,
               a.owner_user_id, a.location_label, a.geo_lat, a.geo_lng, a.purpose, a.result,
               u.name AS owner_name
        FROM activities a
        LEFT JOIN users u ON u.id = a.owner_user_id
        WHERE a.tenant_id = ${session.tenantId}::uuid AND a.id = ${id}::uuid
          AND ${session.mobile ? mobileActivityScope(session) : sql`TRUE`}
          AND ${await activityScopeSql(tx, session, "a")}
        LIMIT 1
      `);
      return r.rows[0] ?? null;
    });
    if (!row) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(row);
  } catch (err: any) {
    return handleApiError(err);
  }
}

const Patch = z.object({
  subject: z.string().max(200).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
  expectedNotes: z.string().max(4000).nullable().optional(),
  status: z.enum(ACTIVITY_STATUSES).nullable().optional(),
  direction: z.enum(ACTIVITY_DIRECTIONS).nullable().optional(),
  durationSec: z.number().int().min(0).max(86400).nullable().optional(),
  occurredAt: z.string().datetime().optional(),
  nextFollowupAt: z.string().datetime().nullable().optional(),
  /** A call may become a visit and back (the call page's Edit); other kinds stay what they are. */
  kind: z.enum(["call", "visit"]).optional(),
  purpose: z.enum(CALL_PURPOSE_KEYS).nullable().optional(),
  result: z.enum(CALL_RESULT_KEYS).nullable().optional(),
  ownerUserId: z.string().uuid().optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    const isManager = can(session.roles, "dashboard.view.owner", (session as any).permissions);
    const parse = Patch.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body", issues: parse.error.issues }, { status: 400 });
    const meta = clientMetaFromHeaders(req.headers);

    const result = await withIdempotentMutation(session, req, parse.data, async (tx) => {
        const before = (
          await tx.select().from(activities).where(and(eq(activities.id, id), eq(activities.tenantId, session.tenantId), session.mobile ? mobileActivityScope(session, "activities") : undefined)).limit(1).for("update")
        )[0];
        if (!before) return null;
        if (!isManager && before.ownerUserId !== session.userId) return "forbidden" as const;
        // A manager reaches only entries whose client / lead / family is in scope.
        const inScope = await tx.execute(sql`SELECT 1 FROM activities a WHERE a.id = ${id}::uuid AND ${await activityScopeSql(tx, session, "a")}`);
        if (!inScope.rows.length) return null;

        const patch: any = { updatedAt: new Date() };
        const d = parse.data;
        if (d.expectedNotes !== undefined && d.expectedNotes !== before.notes) {
          throw Object.assign(new Error("Call notes changed while you were saving. Review the latest notes and try again; your summary draft is preserved."), { status: 409 });
        }
        if (d.subject !== undefined) patch.subject = d.subject;
        if (d.notes !== undefined) {
          patch.notes = before.subjectType === "lead" && d.notes ? safeNoteText(d.notes) : d.notes;
        }
        if (d.status !== undefined) patch.status = d.status;
        if (d.direction !== undefined) patch.direction = d.direction;
        if (d.durationSec !== undefined) patch.durationSec = d.durationSec;
        if (d.occurredAt !== undefined) patch.occurredAt = new Date(d.occurredAt);
        if (d.nextFollowupAt !== undefined) patch.nextFollowupAt = d.nextFollowupAt ? new Date(d.nextFollowupAt) : null;
        if (d.kind !== undefined && (before.kind === "call" || before.kind === "visit")) patch.kind = d.kind;
        if (d.purpose !== undefined) patch.purpose = d.purpose;
        if (d.result !== undefined) patch.result = d.result;
        if (d.ownerUserId !== undefined && d.ownerUserId !== before.ownerUserId) {
          const ok = await tx.execute(sql`
            SELECT 1 FROM users WHERE id = ${d.ownerUserId}::uuid AND tenant_id = ${session.tenantId}::uuid
               AND deleted_at IS NULL AND COALESCE(status, 'active') = 'active'`);
          if (!ok.rows.length) throw Object.assign(new Error("Pick an active team member as the call owner."), { status: 400 });
          patch.ownerUserId = d.ownerUserId;
        }

        const next = await tx
          .update(activities)
          .set(patch)
          .where(and(eq(activities.id, id), eq(activities.tenantId, session.tenantId)))
          .returning();
        // The lead's text log holds a copy of the same note; left as it was, the
        // old text would show again as a second note.
        const was = before.notes?.trim();
        if (before.subjectType === "lead" && was && d.notes !== undefined && d.notes !== before.notes) {
          const row = (await tx.execute(sql`
            SELECT follow_up_notes FROM leads
             WHERE id = ${before.subjectId}::uuid AND tenant_id = ${session.tenantId}::uuid FOR UPDATE
          `)).rows[0] as { follow_up_notes: string | null } | undefined;
          const loggedAt = new Date(before.occurredAt).getTime();
          const copy = rewriteLeadNoteBlock(
            row?.follow_up_notes,
            (b) => b.body === was && Math.abs(b.at - loggedAt) < 120_000,
            patch.notes ?? "",
          );
          if (copy) {
            await tx.execute(sql`
              UPDATE leads SET follow_up_notes = ${copy.log || null}, updated_at = now()
               WHERE id = ${before.subjectId}::uuid AND tenant_id = ${session.tenantId}::uuid
            `);
          }
        }
        await recordAudit(tx, {
          tenantId: session.tenantId,
          actorUserId: session.userId,
          action: "activity.update",
          entityType: "activity",
          entityId: id,
          // Old text kept: a rewritten note must not lose what it first said.
          ...(d.notes !== undefined && d.notes !== before.notes && before.notes?.trim()
            ? { before: { notes: before.notes }, meta: { notesRewritten: true } }
            : {}),
          after: d as any,
          ...meta,
        });
        return next[0];
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );
    if (result === null) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (result === "forbidden") return NextResponse.json({ error: "not allowed" }, { status: 403 });
    return NextResponse.json({ activity: result });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    const isManager = can(session.roles, "dashboard.view.owner", (session as any).permissions);
    const meta = clientMetaFromHeaders(req.headers);

    const result = await withTenant(
      session.tenantId,
      async (tx) => {
        const before = (
          await tx.select().from(activities).where(and(eq(activities.id, id), eq(activities.tenantId, session.tenantId), session.mobile ? mobileActivityScope(session, "activities") : undefined)).limit(1)
        )[0];
        if (!before) return null;
        if (!isManager && before.ownerUserId !== session.userId) return "forbidden" as const;
        // A manager reaches only entries whose client / lead / family is in scope.
        const inScope = await tx.execute(sql`SELECT 1 FROM activities a WHERE a.id = ${id}::uuid AND ${await activityScopeSql(tx, session, "a")}`);
        if (!inScope.rows.length) return null;
        await tx.delete(activities).where(and(eq(activities.id, id), eq(activities.tenantId, session.tenantId)));
        await recordAudit(tx, {
          tenantId: session.tenantId,
          actorUserId: session.userId,
          action: "activity.delete",
          entityType: "activity",
          entityId: id,
          ...meta,
        });
        return before;
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );
    if (result === null) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (result === "forbidden") return NextResponse.json({ error: "not allowed" }, { status: 403 });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return handleApiError(err);
  }
}
