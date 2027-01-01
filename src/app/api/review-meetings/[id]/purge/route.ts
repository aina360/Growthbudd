import { handleApiError } from "@/lib/api/error-handler";
/**
 * DELETE /api/review-meetings/[id]/purge — remove a meeting for good
 * (lib/review-meetings/purge.ts says what goes with it). DELETE
 * /api/review-meetings/[id] only CANCELS: the meeting stays, marked cancelled.
 *
 * Who may: a meeting manager, or the RM who owns it, who may delete records
 * (the middleware asks that of every DELETE).
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can, requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { clientMetaFromHeaders } from "@/lib/audit";
import { purgeMeetings } from "@/lib/review-meetings/purge";
import { dropTeamsLink } from "@/lib/integrations/teams/links";
import { reviewMeetings } from "@/db/schema";
import { canSeeMeeting } from "@/lib/review-meetings/scope";

export const dynamic = "force-dynamic";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireAny(session.roles, ["review_meeting.manage.all", "review_meeting.manage.assigned"], session.permissions);
    const canAll = can(session.roles, "review_meeting.manage.all", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const clientMeta = clientMetaFromHeaders(req.headers);

    const outcome = await withTenant(session.tenantId, async (tx) => {
      const [m] = await tx
        .select()
        .from(reviewMeetings)
        .where(and(eq(reviewMeetings.id, id), eq(reviewMeetings.tenantId, session.tenantId)))
        .limit(1);
      if (!m) return { status: 404, error: "Meeting not found" } as const;
      if (!canAll && m.rmId !== session.userId) return { status: 403, error: "You can only delete your own meetings" } as const;
      if (!(await canSeeMeeting(tx, session, id))) return { status: 404, error: "Meeting not found" } as const;

      const teams = await purgeMeetings(tx, { tenantId: session.tenantId, userId: session.userId, clientMeta }, [m]);
      return { status: 200, teams } as const;
    });

    if (outcome.status !== 200) return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    for (const t of outcome.teams) await dropTeamsLink(session.tenantId, t);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
