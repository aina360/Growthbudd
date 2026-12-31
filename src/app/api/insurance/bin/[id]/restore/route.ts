import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { binOn, restoreError, restoreFromBin, seesBin } from "@/lib/insurance/bin";
import { isUuid } from "@/lib/practice/sop-links";

export const dynamic = "force-dynamic";

/** Puts a deleted policy, claim or RFQ back. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "records.delete", session.permissions);
    if (!isUuid(id) || !seesBin(session) || !(await binOn(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await assertActiveLicense(session.tenantId, session.roles);
    return NextResponse.json({ ok: true, ...(await withTenant(session.tenantId, (tx) => restoreFromBin(tx, session, id))) });
  } catch (err) {
    const said = restoreError(err);
    return said ? NextResponse.json({ error: said }, { status: 409 }) : handleApiError(err);
  }
}
