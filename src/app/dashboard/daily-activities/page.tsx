/** Daily Activities — what each team member did, day by day, with search and filters. */

import Link from "next/link";
import { ClipboardList, Plus } from "lucide-react";
import { withTenant } from "@/db/client";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { EmptyState, InlineEmpty } from "@/components/common/EmptyState";
import { Pager } from "@/components/common/Pager";
import { rowsPerPage } from "@/lib/list-rows/server";
import { Card } from "@/components/ui/Card";
import { buttonClass } from "@/components/ui/button-class";
import { DailyActivitiesTable } from "@/components/daily-activities/DailyActivitiesTable";
import {
  ACTIVITY_LABELS, ACTIVITY_PAGE_SIZE, ACTIVITY_STATUSES, ACTIVITY_STATUS_LABELS, parseActivityFilter,
} from "@/lib/daily-activities/entry";
import { requireDailyActivityPage } from "@/lib/daily-activities/page";
import { listActivities, listActivityFilterMembers } from "@/lib/daily-activities/service";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;

export default async function DailyActivitiesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { session, viewer, canEdit, context } = await requireDailyActivityPage();
  const size = await rowsPerPage("daily-activities", ACTIVITY_PAGE_SIZE);
  const filter = parseActivityFilter(await searchParams);
  const { rows, total, page, totalPages, hasAny, members } = await withTenant(session.tenantId, async (tx) => ({
    ...(await listActivities(tx, viewer, filter, size)),
    members: await listActivityFilterMembers(tx, viewer),
  }), context);

  return (
    <div className="space-y-4">
      <PageHeaderCard
        title="Daily Activities"
        actions={canEdit && (
          <Link href="/dashboard/daily-activities/new" className={buttonClass("primary")}>
            <Plus className="size-4" aria-hidden /> Add activities
          </Link>
        )}
      />

      {!hasAny ? (
        <EmptyState
          icon={ClipboardList}
          title="No activities recorded yet"
          description="Record the tasks done on a day, and where each one stands."
          primary={canEdit ? { label: "Add activities", href: "/dashboard/daily-activities/new" } : undefined}
        />
      ) : (
        <>
          <CompactFilterBar
            totalCount={total}
            filters={[
              { type: "search", key: "q", placeholder: "Task or team member…" },
              { type: "date_range", key: "activity", label: ACTIVITY_LABELS.activityDate },
              // Someone who sees only their own days has nobody to choose between.
              ...(viewer.seesAll
                ? [{ type: "multi" as const, key: "member", label: ACTIVITY_LABELS.userId, options: members.map((m) => ({ value: m.id, label: m.name })) }]
                : []),
              { type: "multi", key: "status", label: ACTIVITY_LABELS.status, options: ACTIVITY_STATUSES.map((s) => ({ value: s, label: ACTIVITY_STATUS_LABELS[s] })) },
            ]}
          />
          <Card className="space-y-4 p-4 sm:p-5">
            <DailyActivitiesTable rows={rows} canEdit={canEdit} empty={<InlineEmpty message="No entry matches these filters." />} />
            <Pager page={page} totalPages={totalPages} total={total} pageSize={size} rows={{ list: "daily-activities", fallback: ACTIVITY_PAGE_SIZE }} />
          </Card>
        </>
      )}
    </div>
  );
}
