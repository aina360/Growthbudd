/** POST /api/insurance/[id]/rfq — raise the renewal RFQ of one policy (flag "insuranceRfq"; lib/insurance/rfq/renewal.ts). */

import { NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { raiseRenewalRfq } from "@/lib/insurance/rfq/renewal";
import { rfqEnabled } from "@/lib/insurance/rfq/service";
import { loadViewablePolicy } from "@/lib/insurance/register-access";
import { requireWorkOpportunities } from "@/lib/opportunities/access";

export const dynamic = "force-dynamic";
const NOT_FOUND = () => NextResponse.json({ error: "Not found" }, { status: 404 });

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession(), { id } = await params;
    if (!z.string().uuid().safeParse(id).success || !(await rfqEnabled(session))) return NOT_FOUND();
    requireCap(session.roles, "insurance.quotes.write", session.permissions);
    requireWorkOpportunities(session);
    await assertActiveLicense(session.tenantId, session.roles);
    const out = await withTenant(session.tenantId, async (tx) =>
      (await loadViewablePolicy(tx, session, id)) ? raiseRenewalRfq(tx, session.tenantId, id, session.userId) : null,
    { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles });
    return out ? NextResponse.json(out) : NOT_FOUND();
  } catch (err) {
    return handleApiError(err);
  }
}
