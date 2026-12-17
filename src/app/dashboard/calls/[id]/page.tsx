import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, PhoneCall, MapPin, Pencil } from "lucide-react";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/button-class";
import { RowActions } from "@/components/common/RowActions";
import { withTenant } from "@/db/client";
import { requirePageSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { formatDate } from "@/lib/format";
import { durationText } from "@/lib/activities/detail";
import { loadCall } from "@/lib/activities/call-page";
import { callTypeLabel, callTypeOf, outcomeLabel, purposeLabel, resultLabel } from "@/lib/activities/call-fields";

export const dynamic = "force-dynamic";

/** One call or visit, like a task's or a meeting's own page (2026-12-16, every firm). */
export default async function CallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePageSession();
  const call = await withTenant(session.tenantId, (tx) => loadCall(tx, session, id));
  if (!call) notFound();

  const type = callTypeOf(call);
  const isVisit = type === "visit";
  const reached = !["no_answer", "busy", "failed", "left_voicemail", "no_show"].includes(String(call.status ?? ""));
  const canEdit = call.owner_user_id === session.userId || can(session.roles, "dashboard.view.owner", session.permissions);
  const backHref = call.subject_type === "lead" ? `/dashboard/leads/${call.subject_id}` : call.subject_type === "investor" ? `/dashboard/investors/${call.subject_id}` : "/dashboard/activities";
  const backLabel = call.subject_type === "lead" ? "Back to lead" : call.subject_type === "investor" ? "Back to client" : "Back to activity log";

  const rows: [string, React.ReactNode][] = [
    [call.subject_type === "lead" ? "Lead" : "Client", <Link key="s" href={backHref} className="font-medium text-primary hover:underline">{call.subject_name || "—"}</Link>],
    ["Type", callTypeLabel(type)],
    ["When", formatDate(call.occurred_at, "dateTime")],
  ];
  if (call.duration_sec) rows.push(["Duration", durationText(Number(call.duration_sec))]);
  if (type !== "missed" && call.status) {
    rows.push([isVisit ? "Outcome" : "Call outcome", <Badge key="o" tone={reached ? "success" : "warning"} raw>{outcomeLabel(call.status) ?? call.status}</Badge>]);
  }
  rows.push(["Purpose", purposeLabel(call.purpose) ?? <span key="p" className="text-muted-foreground">Not set</span>]);
  if (reached) rows.push(["Client's response", resultLabel(call.result) ?? <span key="r" className="text-muted-foreground">Not set</span>]);
  rows.push([isVisit ? "Visit owner" : "Call owner", call.owner_name || "—"]);
  if (call.next_followup_at) rows.push(["Next follow-up", formatDate(call.next_followup_at, "dateTime")]);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link href={backHref} className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground hover:underline">
        <ChevronLeft className="size-4" /> {backLabel}
      </Link>
      <PageHeaderCard
        title={<>{isVisit ? <MapPin className="size-6 text-muted-foreground" /> : <PhoneCall className="size-6 text-muted-foreground" />} {call.subject || callTypeLabel(type)}</>}
        actions={
          canEdit ? (
            <div className="flex items-center gap-2">
              <Link href={`/dashboard/calls/${call.id}/edit`} className={buttonClass("secondary", "sm")}>
                <Pencil className="size-4" aria-hidden /> Edit
              </Link>
              <RowActions deleteUrl={`/api/activities/${call.id}`} itemLabel={isVisit ? "visit" : "call"} itemName={call.subject || callTypeLabel(type)} redirectTo={backHref} />
            </div>
          ) : undefined
        }
      />
      <div className="card-surface p-5">
        <dl className="divide-y divide-border text-sm">
          {rows.map(([k, val]) => (
            <div key={k} className="grid grid-cols-3 gap-3 py-2.5">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="col-span-2 min-w-0">{val}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="card-surface p-5">
        <h2 className="section-title">{isVisit ? "What happened" : "What was discussed"}</h2>
        {call.notes?.trim() ? (
          <p className="mt-2 whitespace-pre-wrap text-sm">{call.notes}</p>
        ) : (
          <p className="dash-empty mt-2">Nothing written down.</p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Logged {formatDate(call.created_at, "dateTime")}
        {call.updated_at && new Date(call.updated_at).getTime() - new Date(call.created_at).getTime() > 60_000 ? ` · edited ${formatDate(call.updated_at, "dateTime")}` : ""}
      </p>
    </div>
  );
}
