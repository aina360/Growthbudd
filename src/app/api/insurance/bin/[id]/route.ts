import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { deletedRecords } from "@/db/schema";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit } from "@/lib/audit";
import { assertActiveLicense } from "@/lib/auth/license";
import { requireSession } from "@/lib/auth/session";
import { binOn, seesBin } from "@/lib/insurance/bin";
import { isUuid } from "@/lib/practice/sop-links";

export const dynamic = "force-dynamic";

/** Removes a deleted policy, claim or RFQ from Trash for good. */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    if (!isUuid(id) || !seesBin(session) || !(await binOn(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await assertActiveLicense(session.tenantId, session.roles);
    const gone = await withTenant(session.tenantId, async (tx) => {
      const [b] = await tx.delete(deletedRecords).where(and(eq(deletedRecords.id, id), eq(deletedRecords.tenantId, session.tenantId))).returning({ kind: deletedRecords.kind, recordId: deletedRecords.recordId, label: deletedRecords.label });
      if (b) await recordAudit(tx, { tenantId: session.tenantId, actorUserId: session.userId, action: `insurance_${b.kind}.purge`, entityType: `insurance_${b.kind}`, entityId: b.recordId, before: { label: b.label } });
      return !!b;
    });
    return gone ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
  } catch (err) {
    return handleApiError(err);
  }
}
