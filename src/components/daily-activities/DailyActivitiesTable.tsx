"use client";

/** The Daily Activities list. A row opens the entry; its end holds Edit and Delete. */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { RowActions } from "@/components/common/RowActions";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { formatDate } from "@/lib/format";
import { ACTIVITY_LABELS } from "@/lib/daily-activities/entry";
import type { ActivityRow } from "@/lib/daily-activities/service";
import { ActivityStatusBadge } from "./StatusBadge";

/** Lines shown in a row before "+N more"; the entry's own page shows them all. */
const SHOWN = 2;

export function DailyActivitiesTable({ rows, canEdit = false, empty }: { rows: ActivityRow[]; canEdit?: boolean; empty?: React.ReactNode }) {
  const router = useRouter();
  const columns: Column<ActivityRow>[] = [
    {
      key: "date", header: ACTIVITY_LABELS.activityDate,
      cell: (r) => (
        <Link href={`/dashboard/daily-activities/${r.id}`} className="whitespace-nowrap font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
          {formatDate(r.activityDate)}
        </Link>
      ),
    },
    { key: "member", header: ACTIVITY_LABELS.userId, cell: (r) => r.userName },
    {
      key: "tasks", header: ACTIVITY_LABELS.tasks,
      cell: (r) => (
        <ul className="space-y-1">
          {r.tasks.slice(0, SHOWN).map((t, i) => (
            <li key={i} className="flex items-start gap-2">
              <ActivityStatusBadge status={t.status} />
              <span className="line-clamp-1 max-w-md">{t.task}</span>
            </li>
          ))}
          {r.tasks.length > SHOWN && (
            <li>
              <Link href={`/dashboard/daily-activities/${r.id}`} className="text-xs font-medium text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
                +{r.tasks.length - SHOWN} more
              </Link>
            </li>
          )}
        </ul>
      ),
    },
    ...(canEdit ? [{
      key: "actions", header: <span className="sr-only">Actions</span>, align: "right" as const, className: "relative",
      cell: (r: ActivityRow) => (
        // A click on a button, or in its confirm box, must not also open the entry.
        <div onClick={(e) => e.stopPropagation()}>
          <RowActions
            inline
            editHref={`/dashboard/daily-activities/${r.id}/edit`}
            deleteUrl={`/api/daily-activities/${r.id}`}
            itemLabel="entry"
            itemName={`${r.userName ?? "Team member"}, ${formatDate(r.activityDate)}`}
            confirmNote="It is removed from Daily Activities."
          />
        </div>
      ),
    }] : []),
  ];
  return (
    <DataTable
      rows={rows}
      columns={columns}
      rowKey={(r) => r.id}
      onRowClick={(r) => router.push(`/dashboard/daily-activities/${r.id}`)}
      caption="Daily activities"
      empty={empty}
    />
  );
}
