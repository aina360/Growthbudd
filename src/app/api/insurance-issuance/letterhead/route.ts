/** PUT /api/insurance-issuance/letterhead — what stands on the insurance PDFs (flag "insuranceRfq"). Owner only. */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { assertActiveLicense } from "@/lib/auth/license";
import { requireSession } from "@/lib/auth/session";
import { LetterheadBody, saveLetterhead } from "@/lib/insurance/pdf/letterhead-server";
import { rfqEnabled, scope } from "@/lib/insurance/rfq/service";

export const dynamic = "force-dynamic";

export async function PUT(req: NextRequest) {
  try {
    const s = await requireSession();
    if (!(await rfqEnabled(s))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!s.roles.includes("owner")) return NextResponse.json({ error: "Only the owner can change this." }, { status: 403 });
    await assertActiveLicense(s.tenantId, s.roles);
    const body = LetterheadBody.safeParse(await req.json().catch(() => ({})));
    if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? "Check what you entered." }, { status: 400 });
    await withTenant(s.tenantId, (tx) => saveLetterhead(tx, s, body.data), scope(s));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
