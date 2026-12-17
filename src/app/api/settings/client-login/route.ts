/**
 * PATCH /api/settings/client-login
 *   { enabled }                              switch the client login on or off for the firm
 *   { nseOrders: { enabled, kinds, maxAmount } }  whether clients may place NSE orders themself
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit } from "@/lib/audit";
import { setClientLoginEnabled } from "@/lib/client-portal/firm";
import { saveClientNseSettings } from "@/lib/client-portal/nse";
import { CLIENT_NSE_KINDS } from "@/lib/client-portal/nse-core";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "settings.users", session.permissions);
    const raw = await req.json().catch(() => ({}));
    const nse = z
      .object({ nseOrders: z.object({ enabled: z.boolean(), kinds: z.array(z.enum(CLIENT_NSE_KINDS)).max(3), maxAmount: z.coerce.number().min(1000).max(1e8) }) })
      .safeParse(raw);
    if (nse.success) {
      const s = { ...nse.data.nseOrders, kinds: [...new Set(nse.data.nseOrders.kinds)] };
      await withTenant(session.tenantId, async (tx) => {
        await saveClientNseSettings(tx, session.tenantId, s, session.userId);
        await recordAudit(tx, {
          tenantId: session.tenantId, actorUserId: session.userId, action: "client_login.nse_orders_settings",
          entityType: "tenant", entityId: session.tenantId, after: s,
        });
      });
      return NextResponse.json({ ok: true });
    }
    const parsed = z.object({ enabled: z.boolean() }).safeParse(raw);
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
