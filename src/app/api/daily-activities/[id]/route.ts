/**
 * GET    /api/daily-activities/[id] — one entry
 * PATCH  /api/daily-activities/[id] — edit it
 * DELETE /api/daily-activities/[id] — remove it from the list
 * Daily Activities (Khushi Wealth, 2026-12-17) — 404 for a firm without it, and
 * for an entry the viewer may not see.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { ACTIVITY_WRITE_CAPS, activityViewer, assertDailyActivities } from "@/lib/daily-activities/access";
import { ActivityPatchBody } from "@/lib/daily-activities/entry";
import { deleteActivity, getActivity, updateActivity } from "@/lib/daily-activities/service";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession();
    await assertDailyActivities(session);
    const { id } = await params;
    const activity = await withTenant(session.tenantId, (tx) => getActivity(tx, activityViewer(session), id),
      { userId: session.userId, branchId: session.branchId, roles: session.roles });
    if (!activity) return NextResponse.json({ error: "Activity entry not found" }, { status: 404 });
    return NextResponse.json({ activity });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession();
    await assertDailyActivities(session);
    requireAny(session.roles, ACTIVITY_WRITE_CAPS, session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const { id } = await params;
    const parsed = ActivityPatchBody.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid body", issues: parsed.error.issues }, { status: 400 });
    }
    const activity = await withTenant(session.tenantId, (tx) => updateActivity(tx, activityViewer(session), id, parsed.data),
      { userId: session.userId, branchId: session.branchId, roles: session.roles });
    return NextResponse.json({ activity });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession();
    await assertDailyActivities(session);
    requireAny(session.roles, ACTIVITY_WRITE_CAPS, session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const { id } = await params;
    await withTenant(session.tenantId, (tx) => deleteActivity(tx, activityViewer(session), id),
      { userId: session.userId, branchId: session.branchId, roles: session.roles });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
