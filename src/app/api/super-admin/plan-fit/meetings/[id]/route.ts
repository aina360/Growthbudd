import { handleApiError } from "@/lib/api/error-handler";
/**
 * PUT /api/super-admin/plan-fit/meetings/[id] — save a Plan Fit meeting (create, or update
 * the same meeting when it is saved again). The body is the page's meeting document,
 * validated by lib/plan-fit/meeting.ts; who saved it comes from the session, never the body.
 * Gated by platform.sales.meetings (AINA Super Admin / Admin).
 */

import { NextRequest, NextResponse } from "next/server";
import { withPlatformAdmin } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requirePlatform } from "@/lib/auth/rbac";
import { planFitMeetings } from "@/db/schema";
import { MEETING_ID, parseMeeting } from "@/lib/plan-fit/meeting";

export const dynamic = "force-dynamic";

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await requireSession();
    requirePlatform(session.roles, "platform.sales.meetings");
    if (!MEETING_ID.test(id)) return NextResponse.json({ error: "Not a meeting id." }, { status: 400 });
    const parsed = parseMeeting(await req.json().catch(() => null));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const { doc } = parsed;
    await withPlatformAdmin(session.userId, async (tx) =>
      tx
        .insert(planFitMeetings)
        .values({ id, firm: doc.firm, data: doc, createdBy: session.userId, updatedBy: session.userId })
        .onConflictDoUpdate({
          target: planFitMeetings.id,
          set: { firm: doc.firm, data: doc, updatedBy: session.userId, updatedAt: new Date() },
        })
    );
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return handleApiError(err);
  }
}
