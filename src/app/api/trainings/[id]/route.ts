/**
 * GET    /api/trainings/[id] — one training, its people and files (the mobile app)
 * PATCH  /api/trainings/[id] — change its details and who is on it
 * DELETE /api/trainings/[id] — remove it from the record
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { TRAINING_CAP, mayEditTraining, trainingScope } from "@/lib/trainings/access";
import { TrainingBody } from "@/lib/trainings/entry";
import { istToday } from "@/lib/dates/ist-input";
import { deleteTraining, getTraining, trainingFiles, trainingPeople, updateTraining } from "@/lib/trainings/service";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession();
    const { id } = await params;
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return NextResponse.json({ error: "Training not found" }, { status: 404 });
    const scope = trainingScope(session);
    const canManage = scope.kind !== "self";
    const data = await withTenant(session.tenantId, async (tx) => {
      const training = await getTraining(tx, session.tenantId, scope, id);
      if (!training) return null;
      return {
        training,
        people: await trainingPeople(tx, session.tenantId, scope, id),
        files: await trainingFiles(tx, session.tenantId, scope, id),
      };
    }, { userId: session.userId, branchId: session.branchId, roles: session.roles });
    if (!data) return NextResponse.json({ error: "Training not found" }, { status: 404 });
    const { training } = data;
    const canEdit = canManage && mayEditTraining(scope, training);
    return NextResponse.json({
      training,
      people: data.people,
      canManage,
      canEdit,
      canMark: canManage && training.status !== "cancelled" && istToday(new Date(training.startsAt)) <= istToday(),
      // The storage key never leaves the server.
      files: data.files.map(({ storageKey: _key, uploadedBy, ...f }) => ({
        ...f,
        canRemove: uploadedBy === session.userId || canEdit || (scope.kind === "branch" && f.userId !== null),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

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
