/** DELETE /api/equity/brokerage-import/[id] — take a report out again (lib/equity/brokerage-import.ts removeImport). */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { requireAny } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { withTenant } from "@/db/client";
import { assertEquityDesk } from "@/lib/equity/access";
import { removeImport } from "@/lib/equity/brokerage-import";

export const dynamic = "force-dynamic";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["equity.desk", "reports.business", "reports.manage"], session.permissions);
    await assertEquityDesk(session);
    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const ok = await withTenant(session.tenantId, async (tx) => removeImport(tx, session.tenantId, id));
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
  } catch (err) {
    return handleApiError(err);
  }
}
