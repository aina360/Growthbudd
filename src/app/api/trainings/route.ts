/**
 * GET  /api/trainings — the trainings the viewer may see (the page's own list,
 *      filters and headline figures), for the mobile app. `team=1` adds the
 *      people a manager may put on one.
 * POST /api/trainings — record or plan a team training.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { TRAINING_CAP, mayEditTraining, trainingScope } from "@/lib/trainings/access";
import { NewTrainingBody, PAGE_SIZE } from "@/lib/trainings/entry";
import { trainingConditions } from "@/lib/trainings/list-filter";
import { createTraining, listTrainings, teamOptions, trainingStats } from "@/lib/trainings/service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const scope = trainingScope(session);
    const canManage = scope.kind !== "self";
    const params = req.nextUrl.searchParams;
    const page = Math.max(1, Math.floor(Number(params.get("page"))) || 1);
    const data = await withTenant(session.tenantId, async (tx) => {
      const stats = await trainingStats(tx, session.tenantId, scope);
      const { rows, total } = await listTrainings(tx, scope, trainingConditions(session.tenantId, scope, params), page, PAGE_SIZE);
      const team = canManage && params.get("team") === "1" ? await teamOptions(tx, session.tenantId, scope) : undefined;
      return { stats, total, team, rows: rows.map((r) => ({ ...r, canEdit: canManage && mayEditTraining(scope, r) })) };
    }, { userId: session.userId, branchId: session.branchId, roles: session.roles });
    return NextResponse.json({ canManage, ...data });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, [TRAINING_CAP], session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = NewTrainingBody.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid body", issues: parsed.error.issues }, { status: 400 });
    }
    const id = await withTenant(session.tenantId, (tx) => createTraining(tx, session, trainingScope(session), parsed.data),
      { userId: session.userId, branchId: session.branchId, roles: session.roles });
    return NextResponse.json({ id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
