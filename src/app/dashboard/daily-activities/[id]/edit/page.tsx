import { notFound, redirect } from "next/navigation";
import { withTenant } from "@/db/client";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { DailyActivityForm } from "@/components/daily-activities/DailyActivityForm";
import { formatDate } from "@/lib/format";
import { requireDailyActivityPage } from "@/lib/daily-activities/page";
import { getActivity, listActivityMembers } from "@/lib/daily-activities/service";

export const dynamic = "force-dynamic";

export default async function EditDailyActivityPage({ params }: { params: Promise<{ id: string }> }) {
  const { session, viewer, canEdit, context } = await requireDailyActivityPage();
  const { id } = await params;
  if (!canEdit) redirect("/dashboard/daily-activities");
  const data = await withTenant(session.tenantId, async (tx) => {
    const entry = await getActivity(tx, viewer, id);
    return entry ? { entry, members: await listActivityMembers(tx, viewer) } : null;
  }, context);
  if (!data) notFound();
  const { entry } = data;
  // A colleague who has since left stays selectable on the entry that names them.
  const members = data.members.some((m) => m.id === entry.userId)
    ? data.members
    : [...data.members, { id: entry.userId, name: `${entry.userName ?? "Former team member"} (no longer active)` }];
  const back = `/dashboard/daily-activities/${entry.id}`;

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeaderCard
        title="Edit activities"
        breadcrumb={[
          { label: "Daily Activities", href: "/dashboard/daily-activities" },
          { label: `${entry.userName ?? "Team member"}, ${formatDate(entry.activityDate)}`, href: back },
          { label: "Edit" },
        ]}
      />
      <DailyActivityForm
        id={entry.id}
        members={members}
        cancelHref={back}
        initial={{ userId: entry.userId, activityDate: entry.activityDate, tasks: entry.tasks }}
      />
    </div>
  );
}
