/**
 * PATCH  /api/companies/[id] — edit a company
 * DELETE /api/companies/[id] — remove one that has no employees
 * Company Master (Akshar Invest, 2026-12-25) — 404 for a firm without it.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { assertCompanyMaster, COMPANY_WRITE_CAPS } from "@/lib/company-master/access";
import { CompanyBody } from "@/lib/company-master/entry";
import { deleteCompany, updateCompany } from "@/lib/company-master/service";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    await assertCompanyMaster(session);
    requireAny(session.roles, COMPANY_WRITE_CAPS, session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const { id } = await params;
    const parsed = CompanyBody.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid body", issues: parsed.error.issues }, { status: 400 });
    }
    const data = await withTenant(session.tenantId, (tx) => updateCompany(tx, session, id, parsed.data).then((company) => ({ company })),
      { userId: session.userId, branchId: session.branchId, roles: session.roles });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    await assertCompanyMaster(session);
    requireAny(session.roles, COMPANY_WRITE_CAPS, session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const { id } = await params;
    await withTenant(session.tenantId, (tx) => deleteCompany(tx, session, id),
      { userId: session.userId, branchId: session.branchId, roles: session.roles });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
