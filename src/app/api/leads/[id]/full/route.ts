/**
 * GET /api/leads/[id]/full — the complete lead-detail payload for the mobile
 * detail screen. Replicates the web /dashboard/leads/[id] RSC fetch: the lead +
 * owner + related tasks + communications + latest risk profile + latest proposal
 * + the lead's meetings, the call script(s) of its current stage (sop_links, as
 * StageScript shows them) + computed stats (days as lead, messages, open tasks).
 * Scope-checked.
 */

import { handleApiError } from "@/lib/api/error-handler";
import { NextResponse } from "next/server";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { assertModuleEnabled } from "@/lib/auth/license";
import { loadViewableLead } from "@/lib/leads/access";
import { users, tasks, communications, riskProfileResponses, proposals, reviewMeetings, leadBlueprintInstances } from "@/db/schema";
import { attendeeIs } from "@/lib/review-meetings/attendees";
import { blueprintStageKey, linkedSopsFor } from "@/lib/practice/sop-links";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!id || !UUID_RE.test(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const session = await requireSession();
    await assertModuleEnabled(session.tenantId, "lead_management", session.roles);

    const data = await withTenant(
      session.tenantId,
      async (tx) => {
        const lead = await loadViewableLead(tx, session, id);
        if (!lead) return null;

        const [owner, relatedTasks, relatedComms, latestRiskList, latestProposalList, meetings, stageRow] = await Promise.all([
          lead.ownerId
            ? tx.select({ id: users.id, name: users.name, email: users.email }).from(users).where(eq(users.id, lead.ownerId)).limit(1).then((r) => r[0] ?? null)
            : Promise.resolve(null),
          tx.select().from(tasks).where(and(eq(tasks.subjectType, "lead"), eq(tasks.subjectId, id), isNull(tasks.deletedAt))).orderBy(desc(tasks.createdAt)).limit(50),
          tx.select().from(communications).where(eq(communications.leadId, id)).orderBy(desc(communications.createdAt)).limit(50),
          tx.select().from(riskProfileResponses).where(eq(riskProfileResponses.investorId, id)).orderBy(desc(riskProfileResponses.signedAt)).limit(1),
          tx.select().from(proposals).where(eq(proposals.leadId, id)).orderBy(desc(proposals.createdAt)).limit(1),
          // Meetings about this lead, and meetings they attended.
          tx.select({
            id: reviewMeetings.id, subject: reviewMeetings.subject, meetingType: reviewMeetings.meetingType, status: reviewMeetings.status,
            meetingDate: reviewMeetings.meetingDate, meetingMode: reviewMeetings.meetingMode, durationMinutes: reviewMeetings.durationMinutes,
          }).from(reviewMeetings)
            .where(or(eq(reviewMeetings.leadId, id), attendeeIs("lead", id, sql`${reviewMeetings.attendees}`)))
            .orderBy(desc(reviewMeetings.meetingDate)).limit(50),
          tx.select({ key: leadBlueprintInstances.currentStageKey }).from(leadBlueprintInstances)
            .where(and(eq(leadBlueprintInstances.tenantId, session.tenantId), eq(leadBlueprintInstances.leadId, id))).limit(1),
        ]);

        const stageKey = stageRow[0]?.key ?? lead.stage ?? null;
        const sops = stageKey ? await linkedSopsFor(tx, session.tenantId, [{ kind: "blueprint_stage", key: blueprintStageKey("lead", stageKey) }]) : [];
        const scripts = sops
          .filter((s) => s.markdown.trim())
          .sort((a, b) => Number(b.category === "Scripts") - Number(a.category === "Scripts"))
          .map((s) => ({ id: s.sopId, title: s.title, markdown: s.markdown }));

        const daysAsLead = lead.createdAt ? Math.max(0, Math.floor((Date.now() - new Date(lead.createdAt).getTime()) / 86_400_000)) : 0;
        const openTasks = relatedTasks.filter((t: any) => t.status !== "completed").length;

        return {
          lead: { ...lead, ownerName: owner?.name ?? null },
          owner,
          tasks: relatedTasks,
          communications: relatedComms,
          latestRisk: latestRiskList[0] ?? null,
          latestProposal: latestProposalList[0] ?? null,
          meetings,
          scripts,
          stats: { daysAsLead, messages: relatedComms.length, openTasks },
        };
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );

    if (!data) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
