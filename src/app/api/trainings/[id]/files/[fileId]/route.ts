/**
 * GET    /api/trainings/[id]/files/[fileId] — download it
 * DELETE /api/trainings/[id]/files/[fileId] — remove it from the training
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { getObjectBytes } from "@/lib/storage/s3";
import { trainingScope } from "@/lib/trainings/access";
import { getTraining, removeTrainingFile, trainingFiles } from "@/lib/trainings/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string; fileId: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession();
    const { id, fileId } = await params;
    const scope = trainingScope(session);
    const file = await withTenant(session.tenantId, async (tx) => {
      if (!(await getTraining(tx, session.tenantId, scope, id))) return null;
      return (await trainingFiles(tx, session.tenantId, scope, id, fileId))[0] ?? null;
    }, { userId: session.userId, branchId: session.branchId, roles: session.roles });
    if (!file) return NextResponse.json({ error: "File not found" }, { status: 404 });
    const bytes = await getObjectBytes(file.storageKey);
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": file.contentType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${encodeURIComponent(file.fileName)}"`,
        "Content-Length": String(bytes.length),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession();
    await assertActiveLicense(session.tenantId, session.roles);
    const { id, fileId } = await params;
    await withTenant(session.tenantId, (tx) => removeTrainingFile(tx, session, trainingScope(session), id, fileId),
      { userId: session.userId, branchId: session.branchId, roles: session.roles });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
