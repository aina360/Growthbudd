"use client";

/** The Team Trainings lists. A row opens the training, or a person's trainings. */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { RowActions } from "@/components/common/RowActions";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { formatIstDateTime } from "@/lib/dates/ist-input";
import { formatDate } from "@/lib/format";
import { attendanceLabel, attendanceTone, categoryLabel, durationText, statusLabel, statusTone } from "@/lib/trainings/entry";
import type { PersonSummary, TrainingRow } from "@/lib/trainings/service";

export type ListRow = TrainingRow & {
  canEdit: boolean;
  /** Held, but someone's attendance is not marked. */
  unmarked: boolean;
  /** Due again within the warning window, or already past. */
  repeatDue: boolean;
};

const hours = (h: number | null) => (h === null ? null : Math.round(h * 10) / 10);

export function TrainingsTable({ rows, own, empty }: { rows: ListRow[]; own: boolean; empty?: React.ReactNode }) {
  const router = useRouter();
  const badges = (r: ListRow) => (
    <>
      {!(r.unmarked && r.status === "planned") && <Badge raw tone={statusTone(r.status)}>{statusLabel(r.status)}</Badge>}
      {r.unmarked && (!own || r.status === "planned") && <Badge raw tone={own ? "neutral" : "warning"}>Not marked</Badge>}
      {r.repeatDue && !own && r.nextDue && <Badge raw tone="warning">{`Due ${formatDate(r.nextDue)}`}</Badge>}
    </>
  );
  const columns: Column<ListRow>[] = [
    {
      key: "title", header: "Training",
      cell: (r) => (
        <div className="min-w-0 whitespace-normal">
          <Link href={`/dashboard/trainings/${r.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{r.title}</Link>
          <div className="text-xs text-muted-foreground">
            {[categoryLabel(r.category), r.isMandatory ? "Compulsory" : null].filter(Boolean).join(" · ")}
          </div>
          {/* A phone shows one column: the date and status go under the topic. */}
          <div className="mt-1 flex flex-wrap items-center gap-1 text-xs sm:hidden">{formatIstDateTime(r.startsAt)} {badges(r)}</div>
        </div>
      ),
    },
    {
      key: "when", header: "Date", hideOnMobile: true,
      cell: (r) => (
        <div className="whitespace-nowrap">
          {formatIstDateTime(r.startsAt)}
          {r.durationMinutes && <div className="text-xs text-muted-foreground">{durationText(r.durationMinutes)}</div>}
        </div>
      ),
    },
    { key: "by", header: "Given by", hideOnMobile: true, hideWhenEmpty: true, cell: (r) => {
      const by = [r.trainer, r.organisation].filter(Boolean).join(", ");
      return by && <div className="whitespace-normal">{by}</div>;
    } },
    ...(own
      ? [{ key: "mine", header: "My attendance", cell: (r: ListRow) => (r.mine && r.mine !== "invited" ? <Badge raw tone={attendanceTone(r.mine)}>{attendanceLabel(r.mine)}</Badge> : null), hideWhenEmpty: true }]
      : [{
          key: "people", header: "People", align: "right" as const, hideOnMobile: true,
          cell: (r: ListRow) => (
            <div className="whitespace-nowrap tabular-nums">
              {r.people}
              {(r.attended > 0 || r.absent > 0) && <div className="text-xs text-muted-foreground">{r.attended} attended</div>}
            </div>
          ),
        }]),
    {
      key: "status", header: "Status", hideOnMobile: true,
      cell: (r) => <div className="flex flex-wrap items-center gap-1">{badges(r)}</div>,
    },
    ...(rows.some((r) => r.canEdit) ? [{
      key: "actions", header: <span className="sr-only">Actions</span>, align: "right" as const, className: "relative",
      cell: (r: ListRow) => r.canEdit && (
        <div onClick={(e) => e.stopPropagation()}>
          <RowActions inline editHref={`/dashboard/trainings/${r.id}/edit`} deleteUrl={`/api/trainings/${r.id}`} itemLabel="training" itemName={r.title} />
        </div>
      ),
    }] : []),
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(r) => r.id} onRowClick={(r) => router.push(`/dashboard/trainings/${r.id}`)} caption="Trainings" empty={empty} />;
}

/** Each team member's training this financial year. */
export function PeopleTable({ rows }: { rows: PersonSummary[] }) {
  const router = useRouter();
  const href = (r: PersonSummary) => `/dashboard/trainings?person=${r.userId}`;
  const columns: Column<PersonSummary>[] = [
    {
      key: "name", header: "Name",
      cell: (r) => (
        <div className="min-w-0">
          <Link href={href(r)} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{r.name}</Link>
          {r.branch && <div className="text-xs text-muted-foreground">{r.branch}</div>}
        </div>
      ),
    },
    {
      key: "attended", header: "Attended", align: "right",
      cell: (r) => (r.attended ? <span className="tabular-nums">{r.attended}</span> : <Badge raw tone="warning">None yet</Badge>),
    },
    { key: "hours", header: "Hours", align: "right", hideWhenEmpty: true, cell: (r) => (hours(r.hours) === null ? null : <span className="tabular-nums">{hours(r.hours)}</span>) },
    { key: "missed", header: "Missed", align: "right", hideWhenEmpty: true, cell: (r) => (r.missed ? <span className="tabular-nums text-destructive">{r.missed}</span> : null) },
    { key: "upcoming", header: "Upcoming", align: "right", hideOnMobile: true, hideWhenEmpty: true, cell: (r) => (r.upcoming ? <span className="tabular-nums">{r.upcoming}</span> : null) },
    { key: "last", header: "Last attended", hideOnMobile: true, hideWhenEmpty: true, cell: (r) => (r.lastOn ? <span className="whitespace-nowrap">{formatDate(r.lastOn)}</span> : null) },
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(r) => r.userId} onRowClick={(r) => router.push(href(r))} caption="Training by person" />;
}
