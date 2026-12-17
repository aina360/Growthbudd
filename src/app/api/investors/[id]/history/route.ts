/**
 * GET /api/investors/[id]/history — the client's Timeline: when the record was
 * added, every change to the profile (from → to), documents added or removed,
 * onboarding steps and merged records, with who did it and when. Newest first.
 *
 * Seen by whoever can open the client, less the fields their licence hides.
 */

import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import { loadTenantLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { blueprintVisible } from "@/lib/blueprints/visibility";
import { WCFW_STAGE_NAMES } from "@/lib/blueprints/wcfw-flow";
import { leadFlowOf } from "@/lib/blueprints/wcfw-flow-server";
import { humanise } from "@/lib/format";
import { loadViewableInvestor, requireInvestorView } from "@/lib/investors/access";
import { loadClientTimeline } from "@/lib/investors/history";
import { hiddenClientColumns } from "@/lib/investors/history-format";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    requireInvestorView(session);
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const license = await loadTenantLicense(session.tenantId, session.roles);
    const hidden = hiddenClientColumns((field) => isFieldAllowed(license, "investor", field));
    const journey = await blueprintVisible(session);

    const timeline = await withTenant(session.tenantId, async (tx) => {
      if (!(await loadViewableInvestor(tx, session, id))) return null;
      let stageName: ((key: string) => string) | null = null;
      if (journey) {
        const rows = (await tx.execute(sql`
          SELECT bs.stage_key, bs.stage_name FROM blueprint_stages bs
           WHERE bs.blueprint_id IN (SELECT id FROM blueprint_definitions WHERE module_name = 'leads' AND is_active = true LIMIT 1)
        `)).rows as Array<{ stage_key: string; stage_name: string }>;
        const names = new Map(rows.map((r) => [r.stage_key, r.stage_name]));
        const own = (await leadFlowOf(tx, session.tenantId)) === "wcfw";
        stageName = (key) => (own ? WCFW_STAGE_NAMES[key] : undefined) ?? names.get(key) ?? humanise(key);
      }
      return loadClientTimeline(tx, session.tenantId, id, { hidden, stageName });
    }, { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles });

    if (!timeline) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(timeline);
  } catch (err) {
    return handleApiError(err);
  }
}
