import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { filesOf } from "@/lib/insurance/policy-care/core";
import { policyFileKey, policyFileType } from "@/lib/insurance/policy-care/files";
import { requirePolicyCare } from "@/lib/insurance/policy-care/service";
import { zohoFileOf } from "@/lib/insurance/policy-care/zoho-files";
import { loadViewablePolicy } from "@/lib/insurance/register-access";
import { deleteObject, getObjectBytes } from "@/lib/storage/s3";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; fileId: string }> };
const gone = () => NextResponse.json({ error: "File not found" }, { status: 404 });

/** Only a file listed on a policy this person may see is served: the id is looked up, never used as a path. */
export async function GET(req: NextRequest, { params }: Params) {
  const { id, fileId } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.view", session.permissions);
    await requirePolicyCare(session);
    const file = await withTenant(session.tenantId, async (tx) => {
      const p = await loadViewablePolicy(tx, session, id);
      if (!p) return null;
      const own = filesOf(p.documents).find((f) => f.fileId === fileId);
      if (own) return { name: own.name, key: policyFileKey(session.tenantId, id, own.fileId) };
      // A paper that came from Zoho: kept with the client, so its opening is recorded as any client document's is.
      const old = await zohoFileOf(tx, p, fileId);
      if (!old?.storageKey) return null;
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "document.download", entityType: "compliance_document", entityId: old.id,
        after: { name: old.name, investorId: old.investorId, policyId: id }, ...clientMetaFromHeaders(req.headers),
      });
      return { name: old.name, key: old.storageKey };
    });
    if (!file) return gone();
    const bytes = await getObjectBytes(file.key);
    return new NextResponse(bytes as unknown as BodyInit, {
      headers: {
        "Content-Type": policyFileType(file.name) ?? "application/octet-stream",
        "Content-Disposition": `attachment; filename="${encodeURIComponent(file.name)}"`,
        "Content-Length": String(bytes.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const { id, fileId } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    requireCap(session.roles, "records.delete", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    await requirePolicyCare(session);
    const file = await withTenant(session.tenantId, async (tx) => {
      const p = await loadViewablePolicy(tx, session, id);
      const hit = filesOf(p?.documents).find((f) => f.fileId === fileId);
      if (!hit) return null;
      await tx.execute(sql`
        UPDATE insurance_policies
           SET documents = COALESCE((SELECT jsonb_agg(d) FROM jsonb_array_elements(documents) d WHERE d->>'fileId' IS DISTINCT FROM ${fileId}), '[]'::jsonb), updated_at = now()
         WHERE id = ${id}::uuid AND tenant_id = ${session.tenantId}::uuid`);
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "insurance.file_delete", entityType: "insurance_policy", entityId: id,
        before: { fileId, name: hit.name, kind: hit.kind }, ...clientMetaFromHeaders(req.headers),
      });
      return hit;
    });
    if (!file) return gone();
    // After the commit: a storage hiccup must not bring the file back.
    await deleteObject(policyFileKey(session.tenantId, id, fileId)).catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
