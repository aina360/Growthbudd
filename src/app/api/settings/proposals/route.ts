/**
 * GET /api/settings/proposals   the firm's proposal rules (anyone who writes proposals reads them —
 *                               the builder applies the caps and offers the model portfolios)
 * PUT /api/settings/proposals   { settings } — `settings.dashboard`, like the other firm rules in the row
 *
 * lib/proposals/settings.ts.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can, require as requireCap } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit } from "@/lib/audit";
import { ProposalSettingsSchema, loadProposalSettings, saveProposalSettings } from "@/lib/proposals/settings";

export const dynamic = "force-dynamic";

const Body = z.object({ settings: ProposalSettingsSchema });

export async function GET() {
  try {
    const session = await requireSession();
    if (!can(session.roles, "proposal.write", session.permissions) && !can(session.roles, "settings.dashboard", session.permissions)) {
      requireCap(session.roles, "proposal.view", session.permissions);
    }
    const settings = await withTenant(session.tenantId, (tx) => loadProposalSettings(tx, session.tenantId));
    return NextResponse.json({ settings });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "settings.dashboard", session.permissions);
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) {
      return NextResponse.json({ error: parse.error.issues[0]?.message ?? "Check the values and try again." }, { status: 400 });
    }
    const settings = await withTenant(session.tenantId, async (tx) => {
      const before = await loadProposalSettings(tx, session.tenantId);
      const saved = await saveProposalSettings(tx, session.tenantId, session.userId, parse.data.settings);
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "settings.proposals",
        entityType: "tenant", entityId: session.tenantId, before, after: saved,
      });
      return saved;
    });
    return NextResponse.json({ ok: true, settings });
  } catch (err) {
    return handleApiError(err);
  }
}
