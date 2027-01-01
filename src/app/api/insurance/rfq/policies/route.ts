/**
 * GET /api/insurance/rfq/policies — what a request can start from.
 *   ?investorId=   the client's policies, and who the request may be given to
 *   ?q=            policies by policy or registration number
 *   ?policyId=&nature=   what that policy already answers
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { assigneesFor, findPolicies, startFromPolicy } from "@/lib/insurance/rfq/create";
import { mayRaiseRfq, scope } from "@/lib/insurance/rfq/service";
import { loadViewableInvestor } from "@/lib/investors/access";

export const dynamic = "force-dynamic";
const uuid = z.string().uuid();

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession(), sp = new URL(req.url).searchParams;
    if (!(await mayRaiseRfq(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const investorId = sp.get("investorId"), policyId = sp.get("policyId"), q = sp.get("q");
    const out = await withTenant(session.tenantId, async (tx) => {
      if (policyId && uuid.safeParse(policyId).success) return startFromPolicy(tx, session, policyId, sp.get("nature") ?? "renewal");
      if (investorId && uuid.safeParse(investorId).success) {
        const client = await loadViewableInvestor(tx, session, investorId);
        return { policies: await findPolicies(tx, session, { investorId }), assignees: await assigneesFor(tx, session, investorId), gstin: (client as { typeDetails?: { gstin?: string } | null } | null)?.typeDetails?.gstin ?? null };
      }
      return { policies: await findPolicies(tx, session, { q: q?.slice(0, 60) ?? "" }) };
    }, scope(session));
    return NextResponse.json(out);
  } catch (err) {
    return handleApiError(err);
  }
}
