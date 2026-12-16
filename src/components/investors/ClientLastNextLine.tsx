/**
 * One line under the client's name (We Care, flag clientPageTidy): the last
 * real touch, what is next, and how many tasks are late — so where the
 * relationship stands is read without scrolling. Server component, in its
 * own Suspense; loads through lib/investors/last-next.
 */
import Link from "next/link";
import { withTenant } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { lastKindLabel, loadLastNext } from "@/lib/investors/last-next";
import { formatDate } from "@/lib/format";

/** "13 Dec" this year, "13 Dec 2025" otherwise; with the time for a meeting. */
function when(iso: string, withTime: boolean): string {
  const d = new Date(iso);
  const thisYear = formatDate(d).slice(-4) === formatDate(new Date()).slice(-4); // India years
  const day = thisYear ? formatDate(d, "dayMonth") : formatDate(d);
  return withTime ? `${day}, ${formatDate(d, "time")}` : day;
}

function daysAgo(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

export async function ClientLastNextLine({
  session, investorId,
}: {
  session: Pick<SessionUser, "tenantId" | "userId" | "branchId" | "roles">;
  investorId: string;
}) {
  const s = await withTenant(session.tenantId, (tx) => loadLastNext(tx, session.tenantId, investorId), {
    userId: session.userId,
    branchId: session.branchId ?? undefined,
    roles: session.roles,
  });
  const oldContact = s.last ? Date.now() - new Date(s.last.at).getTime() > 90 * 86_400_000 : false;

  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <span className="text-muted-foreground">Last contact:</span>
      {s.last ? (
        <span className={oldContact ? "font-medium text-warning-foreground" : "font-medium"}>
          {lastKindLabel(s.last.kind)}, {when(s.last.at, false)}{" "}
          <span className="font-normal text-muted-foreground">({daysAgo(s.last.at)})</span>
        </span>
      ) : (
        <span className="font-medium text-warning-foreground">none recorded</span>
      )}
      <span aria-hidden className="text-muted-foreground/50">·</span>
      <span className="text-muted-foreground">Next:</span>
      {s.next ? (
        <Link href={s.next.href} className="font-medium hover:text-primary hover:underline">
          {s.next.title}, {when(s.next.at, s.next.kind === "meeting")}
        </Link>
      ) : (
        <span className="text-muted-foreground">nothing planned</span>
      )}
      {s.lateTasks > 0 && (
        <>
          <span aria-hidden className="text-muted-foreground/50">·</span>
          <a href="#rp-open_tasks" className="rounded-full bg-destructive/10 px-2 py-px text-xs font-semibold text-destructive hover:underline">
            {s.lateTasks} {s.lateTasks === 1 ? "task" : "tasks"} late
          </a>
        </>
      )}
    </p>
  );
}
