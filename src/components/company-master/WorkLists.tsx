/** A person's meetings, tasks or follow-ups, and their notes — each row opens the record. */

import Link from "next/link";
import { InlineEmpty } from "@/components/common/EmptyState";
import { RowActions } from "@/components/common/RowActions";
import { Badge } from "@/components/ui/Badge";
import { formatDate, humanise } from "@/lib/format";
import { dueLabel } from "@/lib/tasks/due-label";
import { isPastDue } from "@/lib/tasks/due";
import { MEETING_STATUS_LABEL } from "@/lib/review-meetings/status-choices";
import type { NoteRow, WorkMeeting, WorkTask } from "@/lib/company-master/service";

const closed = (status: string) => status === "completed" || status === "cancelled";

export function TaskRows({ rows, empty }: { rows: WorkTask[]; empty: string }) {
  if (!rows.length) return <InlineEmpty message={empty} />;
  return (
    <ul className="divide-y">
      {rows.map((t) => {
        const overdue = !closed(t.status) && !!t.dueAt && isPastDue(new Date(t.dueAt));
        return (
          <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <div className="min-w-0">
              <Link href={`/dashboard/tasks/${t.id}`} className="text-sm font-medium hover:underline">{t.title}</Link>
              <div className={`text-xs ${overdue ? "text-destructive" : "text-muted-foreground"}`}>
                {t.dueAt ? `${overdue ? "Overdue · " : "Due "}${dueLabel(t.dueAt)}` : "No due date"}
                {t.assignee ? ` · ${t.assignee}` : ""}
              </div>
            </div>
            <Badge raw tone={t.status === "completed" ? "success" : "neutral"}>{humanise(t.status)}</Badge>
          </li>
        );
      })}
    </ul>
  );
}

export function MeetingRows({ rows }: { rows: WorkMeeting[] }) {
  if (!rows.length) return <InlineEmpty message="No meetings recorded." />;
  return (
    <ul className="divide-y">
      {rows.map((m) => (
        <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <div className="min-w-0">
            <Link href={`/dashboard/review-meetings/${m.id}`} className="text-sm font-medium hover:underline">
              {m.subject || (m.meetingType === "other" ? "Meeting" : humanise(m.meetingType))}
            </Link>
            <div className="text-xs text-muted-foreground">
              {formatDate(m.meetingDate)}, {formatDate(m.meetingDate, "time")}
              {m.rmName ? ` · ${m.rmName}` : ""}
            </div>
          </div>
          <Badge raw tone={m.status === "completed" ? "success" : "neutral"}>{MEETING_STATUS_LABEL[m.status] ?? humanise(m.status)}</Badge>
        </li>
      ))}
    </ul>
  );
}

export function NoteRows({ personId, rows, canEdit }: { personId: string; rows: NoteRow[]; canEdit: boolean }) {
  if (!rows.length) return <InlineEmpty message="No notes yet." />;
  return (
    <ul className="divide-y">
      {rows.map((n) => (
        <li key={n.id} className="flex items-start justify-between gap-3 py-2.5">
          <div className="min-w-0">
            <p className="whitespace-pre-line break-words text-sm">{n.body}</p>
            <div className="text-xs text-muted-foreground">
              {n.createdByName ?? "System"} · {formatDate(n.createdAt)}, {formatDate(n.createdAt, "time")}
            </div>
          </div>
          {canEdit && <RowActions inline deleteUrl={`/api/company-contacts/${personId}/notes/${n.id}`} itemLabel="note" />}
        </li>
      ))}
    </ul>
  );
}
