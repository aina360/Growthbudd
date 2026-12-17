import { redirect } from "next/navigation";
import { withTenant } from "@/db/client";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { DailyActivityForm } from "@/components/daily-activities/DailyActivityForm";
import { indiaToday } from "@/lib/fixed-deposits/terms";
import { requireDailyActivityPage } from "@/lib/daily-activities/page";
import { listActivityMembers } from "@/lib/daily-activities/service";

export const dynamic = "force-dynamic";

export default async function NewDailyActivityPage() {
  const { session, viewer, canEdit, context } = await requireDailyActivityPage();
  if (!canEdit) redirect("/dashboard/daily-activities");
  const members = await withTenant(session.tenantId, (tx) => listActivityMembers(tx, viewer), context);

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeaderCard
        title="Add activities"
        breadcrumb={[{ label: "Daily Activities", href: "/dashboard/daily-activities" }, { label: "Add activities" }]}
      />
      <DailyActivityForm
        members={members}
        cancelHref="/dashboard/daily-activities"
        initial={{ userId: members.some((m) => m.id === session.userId) ? session.userId : "", activityDate: indiaToday(), tasks: [] }}
      />
    </div>
  );
}
