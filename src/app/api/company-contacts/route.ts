/**
 * POST /api/company-contacts — add one or several employees of a company
 * Company Master (Akshar Invest, 2026-12-25) — 404 for a firm without it.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { assertCompanyMaster, COMPANY_WRITE_CAPS } from "@/lib/company-master/access";
import { firstProblem, PeopleBody } from "@/lib/company-master/entry";
import { createPeople } from "@/lib/company-master/service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    await assertCompanyMaster(session);
    requireAny(session.roles, COMPANY_WRITE_CAPS, session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = PeopleBody.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: firstProblem(parsed.error), issues: parsed.error.issues }, { status: 400 });
    }
    const data = await withTenant(session.tenantId, (tx) => createPeople(tx, session, parsed.data.companyId, parsed.data.people).then((added) => ({ added })),
      { userId: session.userId, branchId: session.branchId, roles: session.roles });
    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
