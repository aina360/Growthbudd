/**
 * GET  /api/daily-activities?q=&activity_from=&activity_to=&member=&status=&page= — newest day first
 * POST /api/daily-activities — record a team member's day
 * Daily Activities (Khushi Wealth, 2026-12-17) — 404 for a firm without it.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { ACTIVITY_WRITE_CAPS, activityViewer, assertDailyActivities } from "@/lib/daily-activities/access";
import { ActivityCreateBody, parseActivityFilter } from "@/lib/daily-activities/entry";
import { createActivity, listActivities } from "@/lib/daily-activities/service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    await assertDailyActivities(session);
    const filter = parseActivityFilter(Object.fromEntries(req.nextUrl.searchParams));
    const data = await withTenant(session.tenantId, (tx) => listActivities(tx, activityViewer(session), filter),
      { userId: session.userId, branchId: session.branchId, roles: session.roles });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    await assertDailyActivities(session);
    requireAny(session.roles, ACTIVITY_WRITE_CAPS, session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = ActivityCreateBody.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid body", issues: parsed.error.issues }, { status: 400 });
    }
    const activity = await withTenant(session.tenantId, (tx) => createActivity(tx, activityViewer(session), parsed.data),
      { userId: session.userId, branchId: session.branchId, roles: session.roles });
    return NextResponse.json({ activity }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
