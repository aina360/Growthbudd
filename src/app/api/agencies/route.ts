/**
 * GET  /api/agencies — the active agencies, for the policy form
 * POST /api/agencies — add an agency to the Agency Master
 */
import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { AgencyBody } from "@/lib/agencies/entry";
import { activeAgencies, createAgency } from "@/lib/agencies/service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.view", session.permissions);
    const agencies = await withTenant(session.tenantId, (tx) => activeAgencies(tx, session.tenantId));
    return NextResponse.json({ agencies });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = AgencyBody.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid body" }, { status: 400 });
    }
    const agency = await withTenant(session.tenantId, (tx) => createAgency(tx, session, parsed.data), { userId: session.userId });
    return NextResponse.json({ agency }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
