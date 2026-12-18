import { NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { refreshWhatsappStatus } from "@/lib/data-cleanup/whatsapp";

export const dynamic = "force-dynamic";

/** POST /api/data-cleanup/whatsapp — re-reads every WhatsApp message outcome now ("Check now"). */
export async function POST() {
  try {
    const session = await requireSession();
    requireCap(session.roles, "dashboard.view.owner", session.permissions);
    const updated = await withTenant(session.tenantId, (tx) => refreshWhatsappStatus(tx, session.tenantId), {
      userId: session.userId,
      branchId: session.branchId,
      roles: session.roles,
    });
    return NextResponse.json({ updated });
  } catch (err) {
    return handleApiError(err);
  }
}
