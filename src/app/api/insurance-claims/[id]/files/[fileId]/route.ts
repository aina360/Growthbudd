import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { require as requireCap } from "@/lib/auth/rbac";
import { openClaimProcess } from "@/lib/insurance/claim-process/api";
import { claimFileKey, uploadsOf } from "@/lib/insurance/claim-process/files";
import { policyFileType } from "@/lib/insurance/policy-care/files";
import { zohoFileOfClaim } from "@/lib/insurance/policy-care/zoho-files";
import { seesClaimPapers } from "@/lib/insurance/privacy";
import { loadViewableClaim } from "@/lib/insurance/register-access";
import { deleteObject, getObjectBytes } from "@/lib/storage/s3";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; fileId: string }> };
const gone = () => NextResponse.json({ error: "File not found" }, { status: 404 });

/** Only a file listed on a claim this person may see is served: the id is looked up, never used as a path. */
export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { session, id, scope } = await openClaimProcess(params), { fileId } = await params;
    if (!seesClaimPapers(session)) return gone();
    const file = await withTenant(session.tenantId, async (tx) => {
      const claim = await loadViewableClaim(tx, session, id);
      if (!claim) return null;
      const own = uploadsOf(claim.documents).find((f) => f.fileId === fileId);
      if (own) return { name: own.name, key: claimFileKey(session.tenantId, id, own.fileId) };
      // A paper that came from Zoho: kept with the client, so its opening is recorded as any client document's is.
      const old = await zohoFileOfClaim(tx, claim, fileId);
      if (!old?.storageKey) return null;
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "document.download", entityType: "compliance_document", entityId: old.id,
        after: { name: old.name, investorId: old.investorId, claimId: id }, ...clientMetaFromHeaders(req.headers),
      });
      return { name: old.name, key: old.storageKey };
    }, scope);
    if (!file) return gone();
    const bytes = await getObjectBytes(file.key);
    return new NextResponse(bytes as unknown as BodyInit, {
      headers: {
        "Content-Type": policyFileType(file.name) ?? "application/octet-stream", "Content-Disposition": `attachment; filename="${encodeURIComponent(file.name)}"`,
        "Content-Length": String(bytes.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const { session, id, scope } = await openClaimProcess(params, true), { fileId } = await params;
    requireCap(session.roles, "records.delete", session.permissions);
    if (!seesClaimPapers(session)) return gone();
    const file = await withTenant(session.tenantId, async (tx) => {
      const hit = uploadsOf((await loadViewableClaim(tx, session, id))?.documents).find((f) => f.fileId === fileId);
      if (!hit) return null;
      await tx.execute(sql`
        UPDATE insurance_claims
           SET documents = COALESCE((SELECT jsonb_agg(d) FROM jsonb_array_elements(documents) d WHERE d->>'fileId' IS DISTINCT FROM ${fileId}), '[]'::jsonb), updated_at = now()
         WHERE id = ${id}::uuid AND tenant_id = ${session.tenantId}::uuid`);
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "insurance_claim.file_delete", entityType: "insurance_claim", entityId: id,
        before: { file: hit.name, docType: hit.docType ?? null }, ...clientMetaFromHeaders(req.headers),
      });
      return hit;
    }, scope);
    if (!file) return gone();
    // After the commit: a storage hiccup must not bring the file back.
    await deleteObject(claimFileKey(session.tenantId, id, file.fileId)).catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
