import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { renewableOf, requirePolicyCare } from "@/lib/insurance/policy-care/service";
import { loadViewableInvestor } from "@/lib/investors/access";

export const dynamic = "force-dynamic";

/** GET ?investorId= — the client's policies a new one can renew. */
export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    await requirePolicyCare(session);
    const investorId = req.nextUrl.searchParams.get("investorId") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(investorId)) return NextResponse.json({ error: "Choose a client" }, { status: 400 });
    const policies = await withTenant(session.tenantId, async (tx) =>
      (await loadViewableInvestor(tx, session, investorId)) ? renewableOf(tx, session, investorId) : null);
    return policies ? NextResponse.json({ policies }) : NextResponse.json({ error: "Not found" }, { status: 404 });
  } catch (err) {
    return handleApiError(err);
  }
}
