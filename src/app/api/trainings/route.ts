/** POST /api/trainings — record or plan a team training. */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { TRAINING_CAP, trainingScope } from "@/lib/trainings/access";
import { NewTrainingBody } from "@/lib/trainings/entry";
import { createTraining } from "@/lib/trainings/service";

export const dynamic = "force-dynamic";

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
