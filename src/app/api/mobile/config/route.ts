import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { loadMobileConfig } from "@/lib/mobile/config";

/**
 * GET /api/mobile/config — the app's per-firm, per-person settings feed
 * (lib/mobile/config.ts). The app reads it at launch and whenever it comes
 * back to the foreground; `If-None-Match` with the last version answers 304.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const config = await withTenant(session.tenantId, (tx) => loadMobileConfig(tx, session),
      { userId: session.userId, branchId: session.branchId, roles: session.roles });
    const etag = `"${config.version}"`;
    const headers = { ETag: etag, "Cache-Control": "private, no-cache" };
    if (req.headers.get("if-none-match") === etag) return new NextResponse(null, { status: 304, headers });
    return NextResponse.json(config, { headers });
  } catch (e) {
    return handleApiError(e);
  }
}
