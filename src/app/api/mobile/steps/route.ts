import { NextResponse, type NextRequest } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { loadPendingSteps } from "@/lib/mobile/steps";

/**
 * GET /api/mobile/steps — the app's "Pending steps" (lib/mobile/steps.ts).
 *   all=1    everyone in this person's lists, not only their own
 *   later=1  what waits for a day still to come
 *   step=…   one step only
 *   count=1  the counts, without the rows (Home)
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["lead.view.all", "lead.view.assigned", "investor.view.all", "investor.view.assigned"], session.permissions);
    const p = req.nextUrl.searchParams;
    const step = p.get("step");
    const data = await withTenant(
      session.tenantId,
      (tx) => loadPendingSteps(tx, session, {
        mine: p.get("all") !== "1",
        later: p.get("later") === "1",
        step: step && /^[a-z0-9_]{1,60}$/i.test(step) ? step : null,
        countOnly: p.get("count") === "1",
      }),
      { userId: session.userId, branchId: session.branchId, roles: session.roles },
    );
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    return handleApiError(e);
  }
}
