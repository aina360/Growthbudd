import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET /api/super-admin/plan-fit/meetings — the 200 most recently saved Plan Fit meetings,
 * newest first, each as the page's own document plus `id` and `byName` (who first saved it).
 * Gated by platform.sales.meetings (AINA Super Admin / Admin).
 */

import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { withPlatformAdmin } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requirePlatform } from "@/lib/auth/rbac";
import { planFitMeetings, users } from "@/db/schema";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    requirePlatform(session.roles, "platform.sales.meetings");
    const rows = await withPlatformAdmin(session.userId, async (tx) =>
      tx
        .select({ id: planFitMeetings.id, data: planFitMeetings.data, byName: users.name, savedAt: planFitMeetings.updatedAt })
        .from(planFitMeetings)
        .leftJoin(users, eq(users.id, planFitMeetings.createdBy))
        .orderBy(desc(planFitMeetings.updatedAt))
        .limit(200)
    );
    const meetings = rows.map((r) => ({
      ...(r.data as Record<string, unknown>),
      id: r.id,
      byName: r.byName ?? null,
      savedAt: r.savedAt,
    }));
    return NextResponse.json({ meetings }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return handleApiError(err);
  }
}
