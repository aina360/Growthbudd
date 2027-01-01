import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { openClaimProcess } from "@/lib/insurance/claim-process/api";
import { CLAIM_FILES_MAX, claimFileKey, type ClaimDocument, uploadsOf } from "@/lib/insurance/claim-process/files";
import { DOC_LABEL } from "@/lib/insurance/claim-checklist";
import { POLICY_FILE_MAX_BYTES, policyFileType, whyNotFile } from "@/lib/insurance/policy-care/files";
import { seesClaimPapers } from "@/lib/insurance/privacy";
import { loadViewableClaim } from "@/lib/insurance/register-access";
import { deleteObject, putObject } from "@/lib/storage/s3";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const refuse = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** POST /api/insurance-claims/[id]/files — multipart `file`, with which paper it is in `docType`. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { session, id, scope } = await openClaimProcess(params, true);
    requireCap(session.roles, "insurance.claims.write", session.permissions);
    if (!seesClaimPapers(session)) return refuse("Your access does not include claim papers.", 403);
    if (Number(req.headers.get("content-length") ?? 0) > POLICY_FILE_MAX_BYTES + 100_000) return refuse("The file is larger than 25 MB.");
    const form = await req.formData().catch(() => null), file = form?.get("file");
    if (!file || typeof file === "string") return refuse("Choose a file to upload.");
    if (file.size > POLICY_FILE_MAX_BYTES) return refuse("The file is larger than 25 MB.");
    const docType = String(form!.get("docType") ?? "");
    if (docType && !(docType in DOC_LABEL)) return refuse("Choose what the paper is.");
    const name = (file.name || "document").replace(/[^\w.\- ()]+/g, "_").slice(-180), bytes = Buffer.from(await file.arrayBuffer()), no = whyNotFile(name, bytes);
    if (no) return refuse(no);

    const claim = await withTenant(session.tenantId, (tx) => loadViewableClaim(tx, session, id), scope);
    if (!claim) return refuse("Not found", 404);
    if (uploadsOf(claim.documents).length >= CLAIM_FILES_MAX) return refuse(`A claim holds up to ${CLAIM_FILES_MAX} files.`);
    const fileId = randomUUID(), key = claimFileKey(session.tenantId, id, fileId), mime = policyFileType(name)!;
    await putObject(key, bytes, mime);
    const entry: ClaimDocument = { fileId, name, mime, size: bytes.length, uploadedAt: new Date().toISOString(), ...(docType ? { docType } : {}) };
    try {
      await withTenant(session.tenantId, async (tx) => {
        const r = await tx.execute(sql`
          UPDATE insurance_claims SET documents = COALESCE(documents, '[]'::jsonb) || ${JSON.stringify([entry])}::jsonb, updated_at = now()
           WHERE id = ${id}::uuid AND tenant_id = ${session.tenantId}::uuid RETURNING id`);
        if (!r.rows.length) throw Object.assign(new Error("Not found"), { status: 404 });
        await recordAudit(tx, {
          tenantId: session.tenantId, actorUserId: session.userId, action: "insurance_claim.file_upload", entityType: "insurance_claim", entityId: id,
          after: { file: name, docType: docType || null }, ...clientMetaFromHeaders(req.headers),
        });
      }, scope);
    } catch (e) {
      await deleteObject(key).catch(() => {});
      throw e;
    }
    return NextResponse.json({ file: entry }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
