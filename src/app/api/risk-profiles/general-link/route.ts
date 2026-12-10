/**
 * PATCH /api/risk-profiles/general-link — manage the firm's general
 * risk-profile link.
 *
 *   { action: "disable" }  the link answers "not taking risk profiles right now"
 *   { action: "enable" }   it works again
 *   { action: "replace" }  a new link; the old one stops working at once
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit } from "@/lib/audit";
import { ensureRiskFormLink, replaceRiskFormToken, setRiskFormEnabled } from "@/lib/risk-profile/general-link";

export const dynamic = "force-dynamic";

const Body = z.object({ action: z.enum(["enable", "disable", "replace"]) });

export async function PATCH(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "risk_profile.manage", session.permissions);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
    const { action } = parsed.data;

    const link = await withTenant(session.tenantId, async (tx) => {
      const before = await ensureRiskFormLink(tx, session.tenantId);
      if (action === "replace") await replaceRiskFormToken(tx, session.tenantId);
      else await setRiskFormEnabled(tx, session.tenantId, action === "enable");
      const after = await ensureRiskFormLink(tx, session.tenantId);
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "risk_profile_link.update",
        entityType: "tenant",
        entityId: session.tenantId,
        // Never the token itself.
        before: { enabled: before.enabled },
        after: { enabled: after.enabled, replaced: action === "replace" },
      });
      return after;
    });

    return NextResponse.json(link);
  } catch (err) {
    return handleApiError(err);
  }
}
