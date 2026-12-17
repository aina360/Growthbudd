import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
import { ChevronLeft, PhoneCall } from "lucide-react";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { CallForm } from "@/components/activities/CallForm";
import { withTenant } from "@/db/client";
import { requirePageSession } from "@/lib/auth/session";
import { loadCallSubject, loadCallTeam, nowPickerValue } from "@/lib/activities/call-page";

export const dynamic = "force-dynamic";

/**
 * Log a call — a page of its own, like New task and Schedule meeting
 * (2026-12-16, every firm). ?investorId= or ?leadId= names who the call is
 * with; ?task= logs a call that was scheduled as that task (and completes it).
 */
export default async function NewCallPage({
  searchParams,
}: {
  searchParams: Promise<{ investorId?: string; leadId?: string; task?: string; type?: string }>;
}) {
  const sp = await searchParams;
  const session = await requirePageSession();
  const data = await withTenant(session.tenantId, async (tx) => {
    const subject = await loadCallSubject(tx, session, { investorId: sp.investorId, leadId: sp.leadId });
    if (!subject) return null;
    const team = await loadCallTeam(tx, session.tenantId);
    type ScheduledCall = { id: string; title: string; description: string | null };
    let task: ScheduledCall | null = null;
    if (sp.task && /^[0-9a-f-]{36}$/i.test(sp.task)) {
      const r = await tx.execute(sql`
        SELECT id, title, description FROM tasks
         WHERE tenant_id = ${session.tenantId}::uuid AND id = ${sp.task}::uuid AND deleted_at IS NULL
           AND status NOT IN ('completed', 'cancelled')
           AND (related_investor_id = ${subject.id}::uuid OR related_lead_id = ${subject.id}::uuid OR subject_id = ${subject.id}::uuid)
         LIMIT 1`);
      task = (r.rows?.[0] as unknown as ScheduledCall | undefined) ?? null;
    }
    return { subject, team, task };
  });
  if (!data) notFound();
  const { subject, team, task } = data;
  const backHref = subject.type === "lead" ? `/dashboard/leads/${subject.id}` : `/dashboard/investors/${subject.id}`;
  const ownerId = team.some((u) => u.id === session.userId) ? session.userId : team[0]?.id ?? "";

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link href={backHref} className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground hover:underline">
        <ChevronLeft className="size-4" /> Back to {subject.type === "lead" ? "lead" : "client"}
      </Link>
      <PageHeaderCard title={<><PhoneCall className="size-6 text-muted-foreground" /> {sp.type === "visit" ? "Log a visit" : "Log a call"}</>} />
      <CallForm
        mode="new"
        subject={subject}
        team={team}
        backHref={backHref}
        fromTaskId={task?.id ?? null}
        initial={{
          type: sp.type === "visit" ? "visit" : "outgoing",
          outcome: sp.type === "visit" ? "completed" : "answered",
          at: nowPickerValue(),
          durationMin: "",
          ownerId,
          subject: task ? task.title.replace(/^Call:\s*/i, "") : "",
          purpose: "",
          result: "",
          notes: task?.description ?? "",
        }}
      />
    </div>
  );
}
