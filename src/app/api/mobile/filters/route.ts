/**
 * GET /api/mobile/filters?list=leads|clients — the web page's "every field"
 * filters for the app's list (lib/mobile/list-filters). The chosen values go
 * back on GET /api/leads and GET /api/investors under the same keys.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { listFilterDefs } from "@/lib/mobile/list-filters";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const list = req.nextUrl.searchParams.get("list");
    if (list !== "leads" && list !== "clients") return NextResponse.json({ error: "Unknown list" }, { status: 400 });
    const license = await loadTenantLicense(session.tenantId, session.roles);
    const filters = await withTenant(session.tenantId, (tx) => listFilterDefs(tx, session, list, license),
      { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles });
    return NextResponse.json({ filters });
  } catch (err) {
    return handleApiError(err);
  }
}
