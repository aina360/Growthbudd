import { NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { platformOptions } from "@/lib/business/dropdowns";
import { loadBusinessDropdowns } from "@/lib/business/dropdowns-server";

export const dynamic = "force-dynamic";

/** GET /api/tasks/platforms — the firm's Platform list (Settings → Dropdown options), for the task request table. */
export async function GET() {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.view.all", "task.view.assigned"], session.permissions);
    const { platforms } = await withTenant(session.tenantId, (tx) => loadBusinessDropdowns(tx));
    return NextResponse.json({ platforms: platformOptions(platforms) });
  } catch (err) {
    return handleApiError(err);
  }
}
