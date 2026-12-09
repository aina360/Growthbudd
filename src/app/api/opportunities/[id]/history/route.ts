/**
 * GET /api/opportunities/[id]/history — the opportunity's Timeline: when it was
 * opened, every edit (from → to), every journey step and what happened to its
 * tasks, with who did it and when. Newest first.
 *
 * Seen by whoever can open the opportunity itself: access follows the client.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { requireInvestorView } from "@/lib/investors/access";
import { loadViewableOpportunity } from "@/lib/opportunities/access";
import { loadOpportunityTimeline } from "@/lib/opportunities/history";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    requireInvestorView(session);
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const timeline = await withTenant(session.tenantId, async (tx) => {
      await loadViewableOpportunity(tx, session, id);
      return loadOpportunityTimeline(tx, session.tenantId, id);
    }, { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles });
    if (!timeline) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(timeline);
  } catch (err) {
    return handleApiError(err);
  }
}
