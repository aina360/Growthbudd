/** GET /api/insurance/commissions/policies?q= — the policy picker of the commission form: the policies this person sees, by holder, number, insurer or plan. */
import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { searchPolicies } from "@/lib/insurance/commission/list";
import { requireCommissionFlow } from "@/lib/insurance/commission/service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.commission.view", session.permissions);
    await requireCommissionFlow(session);
    const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 80);
    const policies = q.length < 2 ? [] : await withTenant(session.tenantId, (tx) => searchPolicies(tx, session, { q }));
    return NextResponse.json({ policies });
  } catch (err) {
    return handleApiError(err);
  }
}
