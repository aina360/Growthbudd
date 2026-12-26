/** Team Trainings by person: this financial year's trainings, hours and misses for each team member. */

import type { CSSProperties } from "react";
import { redirect } from "next/navigation";
import { withTenant } from "@/db/client";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { InlineEmpty } from "@/components/common/EmptyState";
import { Card, CardHeader } from "@/components/ui/Card";
import { PeopleTable } from "@/components/trainings/tables";
import { TrainingTabs } from "@/components/trainings/TrainingTabs";
import { fyToDate } from "@/lib/trainings/list-filter";
import { requireTrainingPage } from "@/lib/trainings/page";
import { peopleSummary } from "@/lib/trainings/service";

export const dynamic = "force-dynamic";

export default async function TrainingPeoplePage() {
  const { session, scope, canManage, context } = await requireTrainingPage();
  if (!canManage) redirect("/dashboard/trainings");
  const rows = await withTenant(session.tenantId, (tx) => peopleSummary(tx, session.tenantId, scope), context);
  const year = Number(fyToDate().from.slice(0, 4));

  return (
    <div className="space-y-4">
      <PageHeaderCard title="Team Trainings" />
      <TrainingTabs />
      <Card>
        <CardHeader title={`This year (${year}-${String(year + 1).slice(2)})`} />
        <div className="px-4 pb-4 sm:px-5">
          {rows.length ? <div style={{ "--table-scroll-h": "none" } as CSSProperties}><PeopleTable rows={rows} /></div> : <InlineEmpty message="No active team members." />}
        </div>
      </Card>
    </div>
  );
}
