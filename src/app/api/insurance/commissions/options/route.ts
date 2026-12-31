/** GET /api/insurance/commissions/options — the names already in use, offered while typing: associates, and products for a rate. */
import { NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { loadNames } from "@/lib/insurance/commission/list";
import { requireCommissionFlow } from "@/lib/insurance/commission/service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.view", session.permissions);
    await requireCommissionFlow(session);
    return NextResponse.json(await withTenant(session.tenantId, (tx) => loadNames(tx, session.tenantId)));
  } catch (err) {
    return handleApiError(err);
  }
}
