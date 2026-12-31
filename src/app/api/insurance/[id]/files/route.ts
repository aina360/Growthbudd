import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { FILE_KINDS, type FileKind, type PolicyFile } from "@/lib/insurance/policy-care/core";
import { POLICY_FILE_MAX_BYTES, policyFileKey, policyFileType, whyNotFile } from "@/lib/insurance/policy-care/files";
import { requirePolicyCare } from "@/lib/insurance/policy-care/service";
import { loadViewablePolicy } from "@/lib/insurance/register-access";
import { deleteObject, putObject } from "@/lib/storage/s3";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const refuse = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** POST /api/insurance/[id]/files — multipart `file`, with what it is in `kind` (and the endorsement it is a copy of). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    await requirePolicyCare(session);
    if (Number(req.headers.get("content-length") ?? 0) > POLICY_FILE_MAX_BYTES + 100_000) return refuse("The file is larger than 25 MB.");
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") return refuse("Choose a file to upload.");
    if (file.size > POLICY_FILE_MAX_BYTES) return refuse("The file is larger than 25 MB.");
    const kind = String(form!.get("kind") ?? "other");
    if (!(FILE_KINDS as readonly string[]).includes(kind)) return refuse("Choose what the file is.");
    const endorsementId = String(form!.get("endorsementId") ?? "");
    if (endorsementId && !UUID.test(endorsementId)) return refuse("Not found", 404);
    const name = (file.name || "document").replace(/[^\w.\- ()]+/g, "_").slice(-180);
    const bytes = Buffer.from(await file.arrayBuffer());
    const no = whyNotFile(name, bytes);
    if (no) return refuse(no);

    const fileId = randomUUID(), key = policyFileKey(session.tenantId, id, fileId);
    const may = await withTenant(session.tenantId, (tx) => loadViewablePolicy(tx, session, id));
    if (!may) return refuse("Not found", 404);
    await putObject(key, bytes, policyFileType(name)!);
    const entry: PolicyFile = { fileId, name, url: "", size: bytes.length, kind: kind as FileKind, uploadedAt: new Date().toISOString(), ...(endorsementId ? { endorsementId } : {}) };
    try {
      await withTenant(session.tenantId, async (tx) => {
        if (endorsementId) {
          const own = await tx.execute(sql`SELECT 1 FROM insurance_policy_endorsements WHERE id = ${endorsementId}::uuid AND policy_id = ${id}::uuid AND tenant_id = ${session.tenantId}::uuid`);
          if (!own.rows.length) throw Object.assign(new Error("Not found"), { status: 404 });
        }
        await tx.execute(sql`
          UPDATE insurance_policies SET documents = COALESCE(documents, '[]'::jsonb) || ${JSON.stringify([entry])}::jsonb, updated_at = now()
           WHERE id = ${id}::uuid AND tenant_id = ${session.tenantId}::uuid`);
        await recordAudit(tx, {
          tenantId: session.tenantId, actorUserId: session.userId, action: "insurance.file_upload", entityType: "insurance_policy", entityId: id,
          after: { fileId, name, kind, size: bytes.length }, ...clientMetaFromHeaders(req.headers),
        });
      });
    } catch (e) {
      await deleteObject(key).catch(() => {});
      throw e;
    }
    return NextResponse.json({ file: entry }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
