/**
 * GET  /api/product-companies — Settings → Company master, every section
 * POST /api/product-companies — add a company to one section
 */
import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can, require as requireCap } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { CompanyBody } from "@/lib/product-companies/entry";
import { addCompany, listCompanies } from "@/lib/product-companies/service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.view", session.permissions);
    const companies = await withTenant(session.tenantId, (tx) => listCompanies(tx, session.tenantId));
    return NextResponse.json({ companies, canAdd: can(session.roles, "insurance.write", session.permissions) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = CompanyBody.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid body" }, { status: 400 });
    }
    const { name, section } = parsed.data;
    const company = await withTenant(session.tenantId, (tx) => addCompany(tx, session, name, section), { userId: session.userId });
    return NextResponse.json({ company }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
