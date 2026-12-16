"use client";

/**
 * The Team Usage table (lib/team-usage/load.ts): one row per team member, the
 * people who need a word first at the top. Every count links to the list it
 * counts, filtered to that person.
 */

import Link from "next/link";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { formatDate } from "@/lib/format";
import { GAP_KEYS, GAP_LABELS, type UsageRow } from "@/lib/team-usage/types";

function lastIn(r: UsageRow): { text: string; tone: BadgeTone } {
  if (r.daysSince == null) return { text: "Never", tone: "danger" };
  if (r.daysSince === 0) return { text: "Today", tone: "neutral" };
  if (r.daysSince === 1) return { text: "Yesterday", tone: "neutral" };
  return { text: `${r.daysSince} days ago`, tone: r.daysSince >= 7 ? "danger" : "warning" };
}

/** A count that opens its list; a zero is quiet and links nowhere. */
function CountLink({ n, href, alarm }: { n: number; href: string; alarm?: boolean }) {
  if (n === 0) return <span className="text-muted-foreground/60">0</span>;
  return (
    <Link href={href} className={`font-semibold tabular-nums hover:underline ${alarm ? "text-destructive" : "text-foreground"}`}>
      {n.toLocaleString("en-IN")}
    </Link>
  );
}

export function TeamUsageTable({ rows, period, workingDays }: { rows: UsageRow[]; period: number; workingDays: number }) {
  const columns: Column<UsageRow>[] = [
    {
      key: "person",
      header: "Team member",
      cell: (r) => (
        <div className="min-w-0">
          <div className="font-medium truncate">{r.name}</div>
          <div className="text-2xs text-muted-foreground truncate">
            {r.role}
            {r.branch ? ` · ${r.branch}` : ""}
          </div>
        </div>
      ),
    },
    {
      key: "last",
      header: "Last in",
      cell: (r) => {
        const l = lastIn(r);
        return (
          <span title={r.lastSeen ? formatDate(r.lastSeen, "dateTime") : undefined}>
            <Badge tone={l.tone}>{l.text}</Badge>
          </span>
        );
      },
    },
    {
      key: "days",
      header: `Days used (${period}d)`,
      align: "right",
      cell: (r) => (
        <span className={`tabular-nums ${r.activeDays === 0 ? "text-muted-foreground/60" : ""}`}>
          {r.activeDays} <span className="text-muted-foreground">/ {workingDays}</span>
        </span>
      ),
    },
    {
      key: "changes",
      header: "Records changed",
      align: "right",
      hideOnMobile: true,
      cell: (r) => <span className={`tabular-nums ${r.changes === 0 ? "text-muted-foreground/60" : ""}`}>{r.changes.toLocaleString("en-IN")}</span>,
    },
    {
      key: "logged",
      header: "Calls & notes",
      align: "right",
      hideOnMobile: true,
      cell: (r) => <span className={`tabular-nums ${r.logged === 0 ? "text-muted-foreground/60" : ""}`}>{r.logged.toLocaleString("en-IN")}</span>,
    },
    {
      key: "done",
      header: "Tasks done",
      align: "right",
      hideOnMobile: true,
      cell: (r) => <span className={`tabular-nums ${r.doneTasks === 0 ? "text-muted-foreground/60" : ""}`}>{r.doneTasks.toLocaleString("en-IN")}</span>,
    },
    {
      key: "open",
      header: "Open tasks",
      align: "right",
      cell: (r) => <CountLink n={r.openTasks} href={`/dashboard/tasks?assignee=${r.id}`} />,
    },
    {
      key: "overdue",
      header: "Overdue",
      align: "right",
      cell: (r) =>
        r.overdueTasks === 0 ? (
          <span className="text-muted-foreground/60">0</span>
        ) : (
          <div>
            <CountLink n={r.overdueTasks} href={`/dashboard/tasks?assignee=${r.id}&tab=overdue`} alarm />
            {r.oldestOverdueDays != null && (
              <div className="text-2xs text-muted-foreground">oldest {r.oldestOverdueDays} {r.oldestOverdueDays === 1 ? "day" : "days"}</div>
            )}
          </div>
        ),
    },
    {
      key: "clients",
      header: "Clients",
      align: "right",
      hideWhenEmpty: true,
      cell: (r) => (r.clients === 0 ? null : <CountLink n={r.clients} href={`/dashboard/investors?rm=${r.id}`} />),
    },
    {
      key: "incomplete",
      header: "Incomplete records",
      hideWhenEmpty: true,
      cell: (r) => {
        if (r.clients === 0) return null;
        if (r.incomplete === 0) return <span className="text-muted-foreground/60">All complete</span>;
        return (
          <div className="flex flex-wrap items-center gap-1">
            <span className="font-semibold tabular-nums mr-1">{r.incomplete.toLocaleString("en-IN")}</span>
            {GAP_KEYS.filter((k) => r.gaps[k] > 0).map((k) => (
              <Link key={k} href={`/dashboard/investors?rm=${r.id}&gaps=${k}`} title={`Clients with no ${GAP_LABELS[k].toLowerCase()}`}>
                <Badge tone="neutral">
                  {GAP_LABELS[k]} {r.gaps[k].toLocaleString("en-IN")}
                </Badge>
              </Link>
            ))}
          </div>
        );
      },
    },
  ];

  return (
    <DataTable
      rows={rows}
      columns={columns}
      rowKey={(r) => r.id}
      caption="Team members"
      empty={<div className="py-6 text-center text-sm text-muted-foreground">No active team members.</div>}
    />
  );
}
