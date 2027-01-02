import Link from "next/link";
import { Activity } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { EmptyState } from "@/components/common/EmptyState";
import { Stat, StatGrid } from "@/components/dashboards/my/Shared";
import { buttonClass } from "@/components/ui/button-class";
import { loadTeamUsage, teamUsageScope, USAGE_PERIODS, type UsagePeriod } from "@/lib/team-usage/load";
import { TeamUsageTable } from "@/components/team-usage/TeamUsageTable";

export const dynamic = "force-dynamic";

/**
 * Team Usage (lib/team-usage/load.ts): who is using the CRM, the work waiting
 * on each person, and how complete their client records are. The owner sees
 * the firm; a branch head their own branch.
 */
export default async function TeamUsagePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  const scope = teamUsageScope(session);
  if (!scope) {
    return (
      <div className="mt-6">
        <EmptyState
          icon={Activity}
          title="Team Usage is for the owner and branch heads"
          description={session.roles.includes("branch_head") ? "Your profile has no branch yet. Ask the owner to set one." : "Ask the firm owner if you need it."}
          primary={{ href: "/dashboard", label: "Back to dashboard" }}
        />
      </div>
    );
  }
  const sp = await searchParams;
  const period: UsagePeriod = (USAGE_PERIODS as readonly number[]).includes(Number(sp.days)) ? (Number(sp.days) as UsagePeriod) : 30;
  const data = await withTenant(session.tenantId, (tx) => loadTeamUsage(tx, session.tenantId, scope, period));
  const t = data.totals;
  const pct = t.clients > 0 ? Math.round((t.incomplete / t.clients) * 100) : null;

  return (
    <div className="space-y-5">
      <PageHeaderCard
        title={<><Activity className="size-6 text-muted-foreground" /> Team Usage</>}
        actions={
          <div className="flex gap-1" role="group" aria-label="Period">
            {USAGE_PERIODS.map((d) => (
              <Link
                key={d}
                href={`/dashboard/team-usage?days=${d}`}
                aria-current={d === period ? "page" : undefined}
                className={buttonClass(d === period ? "primary" : "secondary", "sm")}
              >
                {d} days
              </Link>
            ))}
          </div>
        }
      />

      <StatGrid cols={5}>
        <Stat label="Team members" value={t.people} />
        <Stat label="Used the CRM today" value={t.usedToday} hint={t.people ? `of ${t.people}` : undefined} />
        <Stat label="Not in for 7+ days" value={t.idle7} tone={t.idle7 > 0 ? "bad" : "neutral"} />
        <Stat label="Overdue tasks" value={t.overdue} tone={t.overdue > 0 ? "bad" : "neutral"} href="/dashboard/tasks?view=all&tab=overdue" />
        <Stat
          label="Client records incomplete"
          value={t.incomplete}
          tone={t.incomplete > 0 ? "warn" : "neutral"}
          hint={pct != null ? `${pct}% of ${t.clients.toLocaleString("en-IN")} clients` : undefined}
        />
      </StatGrid>

      <TeamUsageTable rows={data.rows} period={data.period} workingDays={data.workingDays} />
    </div>
  );
}
