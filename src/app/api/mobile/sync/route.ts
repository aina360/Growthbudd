import { NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { firmSyncCached, loadFirmSync, loadPersonStamp, settingsStamp, WINDOW_MINUTES } from "@/lib/mobile/sync";

/**
 * GET /api/mobile/sync — what changed in this firm's CRM just now
 * (lib/mobile/sync.ts). The app asks while it is open and fetches again only
 * what moved, so a change made on the web shows in the app within seconds.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    const ctx = { userId: session.userId, branchId: session.branchId, roles: session.roles };
    const [firm, person] = await Promise.all([
      firmSyncCached(session.tenantId, () => withTenant(session.tenantId, (tx) => loadFirmSync(tx, session.tenantId), ctx)),
      withTenant(session.tenantId, (tx) => loadPersonStamp(tx, session.tenantId, session.userId), ctx),
    ]);
    return NextResponse.json(
      { windowMinutes: WINDOW_MINUTES, settings: settingsStamp(firm.settings, person), marks: firm.marks },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (e) {
    return handleApiError(e);
  }
}
