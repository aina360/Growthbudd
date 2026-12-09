/**
 * GET /api/insurance/member-relations?holderId=&memberIds=a,b
 *
 * How each insured member is related to the policyholder, from the family
 * mapping and the client master (lib/insurance/member-relation).
 *
 *   200 { relations: { [investorId]: "Spouse" } }  — unknown ones are left out
 */
import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { relationsToHolder } from "@/lib/insurance/member-relation-load";
import { requireInvestorView } from "@/lib/investors/access";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireInvestorView(session);
    const holderId = req.nextUrl.searchParams.get("holderId") ?? "";
    const memberIds = (req.nextUrl.searchParams.get("memberIds") ?? "").split(",").filter((x) => UUID.test(x)).slice(0, 30);
    if (!UUID.test(holderId)) return NextResponse.json({ error: "invalid holderId" }, { status: 400 });
    if (!memberIds.length) return NextResponse.json({ relations: {} });
    const relations = await withTenant(
      session.tenantId,
      (tx) => relationsToHolder(tx, session, holderId, memberIds),
      { userId: session.userId, branchId: session.branchId, roles: session.roles },
    );
    return NextResponse.json({ relations });
  } catch (err) {
    return handleApiError(err);
  }
}
