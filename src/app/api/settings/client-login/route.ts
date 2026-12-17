/** PATCH /api/settings/client-login { enabled } — switch the client login on or off for the firm. */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit } from "@/lib/audit";
import { setClientLoginEnabled } from "@/lib/client-portal/firm";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "settings.users", session.permissions);
    const parsed = z.object({ enabled: z.boolean() }).safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "invalid input" }, { status: 400 });
    await withTenant(session.tenantId, async (tx) => {
      await setClientLoginEnabled(tx, session.tenantId, parsed.data.enabled, session.userId);
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId,
        action: parsed.data.enabled ? "client_login.firm_enabled" : "client_login.firm_disabled", entityType: "tenant", entityId: session.tenantId,
      });
    });
    return NextResponse.json({ ok: true });
  } catch (e) { return handleApiError(e); }
}
