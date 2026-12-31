import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { binOn } from "@/lib/insurance/bin";
import { restoreLead } from "@/lib/leads/restore";

export const dynamic = "force-dynamic";

/** Brings a deleted lead back from Trash. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "records.delete", session.permissions);
    if (!/^[0-9a-f-]{36}$/i.test(id) || !(await binOn(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await assertActiveLicense(session.tenantId, session.roles);
    await withTenant(session.tenantId, (tx) => restoreLead(tx, session, id));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
