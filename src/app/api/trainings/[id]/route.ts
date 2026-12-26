/**
 * PATCH  /api/trainings/[id] — change its details and who is on it
 * DELETE /api/trainings/[id] — remove it from the record
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { TRAINING_CAP, trainingScope } from "@/lib/trainings/access";
import { TrainingBody } from "@/lib/trainings/entry";
import { deleteTraining, updateTraining } from "@/lib/trainings/service";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession();
    requireAny(session.roles, [TRAINING_CAP], session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const { id } = await params;
    const parsed = TrainingBody.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid body", issues: parsed.error.issues }, { status: 400 });
    }
    await withTenant(session.tenantId, (tx) => updateTraining(tx, session, trainingScope(session), id, parsed.data),
      { userId: session.userId, branchId: session.branchId, roles: session.roles });
    return NextResponse.json({ id });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession();
    requireAny(session.roles, [TRAINING_CAP], session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const { id } = await params;
    await withTenant(session.tenantId, (tx) => deleteTraining(tx, session, trainingScope(session), id),
      { userId: session.userId, branchId: session.branchId, roles: session.roles });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
