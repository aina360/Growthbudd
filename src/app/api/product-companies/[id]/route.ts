/**
 * PATCH  /api/product-companies/[id] — rename a company (agencies follow)
 * DELETE /api/product-companies/[id] — take it off the list
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { CompanyBody } from "@/lib/product-companies/entry";
import { deleteCompany, renameCompany } from "@/lib/product-companies/service";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const isId = (v: string) => z.string().uuid().safeParse(v).success;
const notFound = () => NextResponse.json({ error: "Company not found" }, { status: 404 });

export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const { id } = await params;
    if (!isId(id)) return notFound();
    const parsed = CompanyBody.pick({ name: true }).safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid body" }, { status: 400 });
    }
    const done = await withTenant(session.tenantId, (tx) => renameCompany(tx, session, id, parsed.data.name), { userId: session.userId });
    return NextResponse.json(done);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const { id } = await params;
    if (!isId(id)) return notFound();
    await withTenant(session.tenantId, (tx) => deleteCompany(tx, session, id), { userId: session.userId });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
