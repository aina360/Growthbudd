import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { withTenant } from "@/db/client";
import { RowActions } from "@/components/common/RowActions";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { Card } from "@/components/ui/Card";
import { buttonClass } from "@/components/ui/button-class";
import { ActivityStatusBadge } from "@/components/daily-activities/StatusBadge";
import { formatDate } from "@/lib/format";
import { ACTIVITY_LABELS } from "@/lib/daily-activities/entry";
import { requireDailyActivityPage } from "@/lib/daily-activities/page";
import { getActivity } from "@/lib/daily-activities/service";

export const dynamic = "force-dynamic";

export default async function DailyActivityPage({ params }: { params: Promise<{ id: string }> }) {
  const { session, viewer, canEdit, context } = await requireDailyActivityPage();
  const { id } = await params;
  const entry = await withTenant(session.tenantId, (tx) => getActivity(tx, viewer, id), context);
  if (!entry) notFound();
  const name = entry.userName ?? "Team member";
  const title = `${name}, ${formatDate(entry.activityDate)}`;

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeaderCard
        title={title}
        breadcrumb={[{ label: "Daily Activities", href: "/dashboard/daily-activities" }, { label: title }]}
        actions={canEdit && (
          <>
            <RowActions
              deleteUrl={`/api/daily-activities/${entry.id}`}
              itemLabel="entry"
              itemName={title}
              confirmNote="It is removed from Daily Activities."
              redirectTo="/dashboard/daily-activities"
              inline
            />
            <Link href={`/dashboard/daily-activities/${entry.id}/edit`} className={buttonClass("primary")}>
              <Pencil className="size-4" aria-hidden /> Edit
            </Link>
          </>
        )}
      />
      <Card className="p-5">
        <h2 className="text-sm font-semibold">{ACTIVITY_LABELS.tasks}</h2>
        <ul className="mt-2 divide-y divide-border">
          {entry.tasks.map((t, i) => (
            <li key={i} className="flex items-start justify-between gap-3 py-2 text-sm">
              <span className="break-words">{t.task}</span>
              <ActivityStatusBadge status={t.status} />
            </li>
          ))}
        </ul>
        <p className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">
          Recorded{entry.createdByName ? ` by ${entry.createdByName}` : ""} on {formatDate(entry.createdAt, "dateTime")}
        </p>
      </Card>
    </div>
  );
}
