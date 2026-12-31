import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import Link from "next/link";
import { ChevronLeft, Calendar } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { ScheduleMeetingForm } from "@/components/review-meetings/ScheduleMeetingForm";
import { canSeeMeeting, loadMeetingSubjects } from "@/lib/review-meetings/scope";
import { meetingClone, type MeetingClone } from "@/lib/review-meetings/clone";
import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { reviewMeetings, users } from "@/db/schema";

export const dynamic = "force-dynamic";

export default async function NewReviewMeetingPage({
  searchParams,
}: {
  searchParams: Promise<{ investorId?: string; leadId?: string; familyId?: string; category?: string; date?: string; clone?: string }>;
}) {
  const sp = await searchParams;
  const session = await requireSession();
  // ?familyId= — the family page's "Schedule family review". It used to be
  // sent and never read, so the form opened on an empty Client picker.
  const familyId = sp.familyId && /^[0-9a-f-]{36}$/i.test(sp.familyId) ? sp.familyId : null;

  // Load both subject lists in parallel — the form decides which to show
  // based on the Lead | Client toggle.
  // Only the clients / leads this viewer may see
  // (lib/review-meetings/scope.ts) — the picker used to list 300 of the firm's.
  // ?clone= — "Clone" on a meeting: the form opens filled with it (lib/review-meetings/clone).
  const cloneId = sp.clone && /^[0-9a-f-]{36}$/i.test(sp.clone) ? sp.clone : null;
  const { investors, leads, family, clone } = await withTenant(session.tenantId, async (tx) => {
    const subjects = await loadMeetingSubjects(tx, session, { familyId });
    let clone: MeetingClone | undefined;
    if (cloneId) {
      if (!(await canSeeMeeting(tx, session, cloneId))) notFound();
      const [source] = await tx.select().from(reviewMeetings).where(and(eq(reviewMeetings.id, cloneId), eq(reviewMeetings.tenantId, session.tenantId))).limit(1);
      if (!source) notFound();
      const active = await tx.select({ id: users.id }).from(users).where(and(eq(users.tenantId, session.tenantId), eq(users.status, "active")));
      clone = meetingClone(source, { active: new Set(active.map((u) => u.id)) });
      // Its client / lead must be in the picker, which opens on only some of them. One the
      // viewer may not see is left for them to pick.
      if (clone.investorId && !subjects.investors.some((i: any) => i.id === clone!.investorId)) {
        const found = (await loadMeetingSubjects(tx, session, { only: { investorId: clone.investorId } })).investors[0];
        if (found) subjects.investors.unshift(found);
        else clone.investorId = "";
      }
      if (clone.leadId && !subjects.leads.some((l: any) => l.id === clone!.leadId)) {
        const found = (await loadMeetingSubjects(tx, session, { only: { leadId: clone.leadId } })).leads[0];
        if (found) subjects.leads.unshift(found);
        else clone.leadId = "";
      }
    }
    return { ...subjects, clone };
  });

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <Link
        href="/dashboard/review-meetings"
        className="text-sm text-muted-foreground hover:underline flex items-center gap-1"
      >
        <ChevronLeft className="size-4" /> Back to review meetings
      </Link>

      <div className="card-surface p-6 flex items-start gap-4">
        <div className="size-12 rounded-lg bg-brand-cyan-light grid place-items-center">
          <Calendar className="size-6 text-muted-foreground" />
        </div>
        <PageHeaderCard title={<>{clone ? "Clone meeting" : "Schedule review meeting"}</>} />
      </div>

      <ScheduleMeetingForm
        investors={investors}
        leads={leads}
        preselectedInvestorId={sp.investorId}
        preselectedLeadId={sp.leadId}
        family={family}
        preselectedCategory={sp.category}
        preselectedDate={sp.date}
        clone={clone}
      />
    </div>
  );
}
