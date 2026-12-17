import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, PhoneCall } from "lucide-react";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { CallForm } from "@/components/activities/CallForm";
import { withTenant } from "@/db/client";
import { requirePageSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { loadCall, loadCallTeam, pickerValue } from "@/lib/activities/call-page";
import { callTypeOf } from "@/lib/activities/call-fields";

export const dynamic = "force-dynamic";

/** Edit a logged call or visit — the same form as Log a call. */
export default async function EditCallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePageSession();
  const data = await withTenant(session.tenantId, async (tx) => {
    const call = await loadCall(tx, session, id);
    if (!call) return null;
    return { call, team: await loadCallTeam(tx, session.tenantId, call.owner_user_id) };
  });
  if (!data) notFound();
  const { call, team } = data;
  const canEdit = call.owner_user_id === session.userId || can(session.roles, "dashboard.view.owner", session.permissions);
  if (!canEdit || (call.subject_type !== "investor" && call.subject_type !== "lead")) notFound();
  const type = callTypeOf(call);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link href={`/dashboard/calls/${call.id}`} className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground hover:underline">
        <ChevronLeft className="size-4" /> Back to {type === "visit" ? "visit" : "call"}
      </Link>
      <PageHeaderCard title={<><PhoneCall className="size-6 text-muted-foreground" /> Edit {type === "visit" ? "visit" : "call"}</>} />
      <CallForm
        mode="edit"
        callId={call.id}
        subject={{ type: call.subject_type as "investor" | "lead", id: call.subject_id, name: call.subject_name || "—", phone: call.subject_phone }}
        team={team}
        backHref={`/dashboard/calls/${call.id}`}
        initial={{
          type,
          outcome: call.status ?? (type === "visit" ? "completed" : "answered"),
          at: pickerValue(call.occurred_at),
          durationMin: call.duration_sec ? String(Math.round(Number(call.duration_sec) / 6) / 10) : "",
          ownerId: call.owner_user_id ?? session.userId,
          subject: call.subject ?? "",
          purpose: call.purpose ?? "",
          result: call.result ?? "",
          notes: call.notes ?? "",
        }}
      />
    </div>
  );
}
