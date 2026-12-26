/**
 * POST /api/trainings/[id]/files — attach a file (multipart: `file`, and
 * `userId` when it is one person's certificate).
 *
 * Open to everyone on the training: someone who only attends it can add their
 * own certificate, which filePlace() files under them whatever was sent.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { isUuid } from "@/lib/couriers/entry";
import { deleteObject, putObject } from "@/lib/storage/s3";
import { trainingScope } from "@/lib/trainings/access";
import { addTrainingFile, filePlace } from "@/lib/trainings/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BYTES = 25 * 1024 * 1024;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    await assertActiveLicense(session.tenantId, session.roles);
    const { id } = await params;
    const scope = trainingScope(session);
    const context = { userId: session.userId, branchId: session.branchId, roles: session.roles };

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") return NextResponse.json({ error: "Choose a file." }, { status: 400 });
    if (file.size > MAX_BYTES) return NextResponse.json({ error: "The file is larger than 25 MB." }, { status: 400 });
    if (!file.size) return NextResponse.json({ error: "The file is empty." }, { status: 400 });
    const forUser = form?.get("userId");
    if (typeof forUser === "string" && forUser && !isUuid(forUser)) return NextResponse.json({ error: "That person is not on this training." }, { status: 400 });

    // Checked first, stored outside any transaction, then recorded.
    const place = await withTenant(session.tenantId, (tx) => filePlace(tx, session.tenantId, scope, id, typeof forUser === "string" && forUser ? forUser : null), context);
    const fileName = (file.name || "file").replace(/[^\w.\- ()]+/g, "_").slice(0, 180);
    const storageKey = `tenants/${session.tenantId}/trainings/${id}/${crypto.randomUUID().slice(0, 12)}-${fileName}`;
    const contentType = file.type || "application/octet-stream";
    await putObject(storageKey, Buffer.from(await file.arrayBuffer()), contentType);
    try {
      const fileId = await withTenant(session.tenantId,
        (tx) => addTrainingFile(tx, session, id, { userId: place.userId, fileName, contentType, sizeBytes: file.size, storageKey }), context);
      return NextResponse.json({ id: fileId }, { status: 201 });
    } catch (err) {
      await deleteObject(storageKey).catch(() => {});
      throw err;
    }
  } catch (err) {
    return handleApiError(err);
  }
}
