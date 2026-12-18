/**
 * GET /api/review-meetings/[id]/history — the meeting's Timeline: when it was
 * scheduled, every edit (from → to) with who made it and when. Newest first.
 *
 * Seen by whoever can open the meeting itself: the same rule as GET
 * /api/review-meetings/[id] (own or attended meetings; with manage.all, those whose
 * client / lead is in the viewer's scope).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { canSeeMeeting } from "@/lib/review-meetings/scope";
import { loadMeetingTimeline } from "@/lib/review-meetings/history";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["review_meeting.manage.all", "review_meeting.manage.assigned"], session.permissions);
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const timeline = await withTenant(session.tenantId, async (tx) => {
      if (!(await canSeeMeeting(tx, session, id))) return null;
      return loadMeetingTimeline(tx, session.tenantId, id);
    }, { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles });
    if (!timeline) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(timeline);
  } catch (err) {
    return handleApiError(err);
  }
}
