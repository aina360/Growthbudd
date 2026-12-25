/**
 * POST /api/company-contacts/[id]/notes — a note about an employee
 * Company Master (Akshar Invest, 2026-12-25) — 404 for a firm without it.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { assertCompanyMaster, COMPANY_WRITE_CAPS } from "@/lib/company-master/access";
import { NoteBody } from "@/lib/company-master/entry";
import { addNote } from "@/lib/company-master/service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    await assertCompanyMaster(session);
    requireAny(session.roles, COMPANY_WRITE_CAPS, session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const { id } = await params;
    const parsed = NoteBody.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid body", issues: parsed.error.issues }, { status: 400 });
    }
    await withTenant(session.tenantId, (tx) => addNote(tx, session, id, parsed.data.body),
      { userId: session.userId, branchId: session.branchId, roles: session.roles });
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
