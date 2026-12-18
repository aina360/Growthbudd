import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Bottlenecks (CEO review S10, 2026-10-24) — where work waits.
 *
 * Per journey stage: how long a case typically waits there (median and 90th
 * percentile of the stays that finished in the period), how many sit there
 * now and the longest current wait. Pick a stage to split it by branch and
 * by person; the cases stuck longest link to their record. Then tasks: how
 * long each type takes from creation to done, and how often it is late.
 *
 * Loaders in lib/reports/bottlenecks.ts, maths in bottlenecks-core.ts. What
 * the viewer sees follows the dashboards' rule: firm, branch, team or own.
 * The report filters (2026-11-19) only narrow it: Period (India-midnight
 * bounds; a finished stay counts in the period it ended in), RM = the case's
 * owner / the task's assignee, Branch = the scope's own branch column. An
 * old `?w=90` link is redirected to the matching period.
 */

import Link from "next/link";
import { redirect } from "next/navigation";
import { Hourglass } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense } from "@/lib/auth/license";
import { resolveDataAccess } from "@/lib/dashboards/team";
import { accessLabel } from "@/lib/dashboards/system/access";
import { humanise } from "@/lib/format";
import { parseReportFilters } from "@/lib/reports/access";
import { type ReportPeriodKey } from "@/lib/reports/period";
import { JOURNEYS, STAY_LIMIT, loadStays, loadTaskTurnaround, type JourneyKey } from "@/lib/reports/bottlenecks";
import { groupStats, slowestStage, stageStats, stuckLongest, type GroupStat } from "@/lib/reports/bottlenecks-core";
import { StandardReportFilterBar } from "@/components/reports/StandardReportFilterBar";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import { ReportSection } from "@/components/reports/period-pages/ui";
import { peopleOptions } from "@/components/reports/period-pages/people";
import { filterBarPeriod, filterParams, legacyPeriodRedirect, periodInstants } from "@/components/reports/period-pages/period";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

const BASE = "/dashboard/reports/bottlenecks";
/** The window the page always opened on. */
const DEFAULT_PERIOD: ReportPeriodKey = "last_90";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Days as a sortable number: two decimals under a day (hours matter there), one above. */
const days = (d: number | null) => (d == null ? null : d < 1 ? Math.round(d * 100) / 100 : Math.round(d * 10) / 10);

/** This page with the report filters kept, plus journey / stage. */
function href(sp: SP, patch: { j?: string; stage?: string | null }) {
  const q = filterParams(sp);
  const j = patch.j ?? one(sp.j);
  if (j && j !== "leads") q.set("j", j);
  const stage = patch.stage === undefined ? one(sp.stage) : patch.stage;
  if (stage) q.set("stage", stage);
  const s = q.toString();
  return s ? `${BASE}?${s}` : BASE;
}

const STAGE_COLS: ReportColumn[] = [
  { key: "name", label: "Stage", link: { base: BASE, idKey: "__pick" } },
  { key: "done", label: "Passed through", format: "number" },
  { key: "median", label: "Typical wait (days)", format: "number" },
  { key: "p90", label: "Slowest 10% over (days)", format: "number" },
  { key: "sla", label: "SLA (days)", format: "number" },
  { key: "overSla", label: "Over SLA", format: "number" },
  { key: "open", label: "In it now", format: "number" },
  { key: "oldest", label: "Waiting longest (days)", format: "number" },
];
const GROUP_COLS = (label: string): ReportColumn[] => [
  { key: "name", label },
  { key: "done", label: "Passed", format: "number" },
  { key: "median", label: "Typical wait (days)", format: "number" },
  { key: "open", label: "In it now", format: "number" },
  { key: "oldest", label: "Longest (days)", format: "number" },
];
const TASK_COLS: ReportColumn[] = [
  { key: "type", label: "Task type" },
  { key: "done", label: "Finished", format: "number" },
  { key: "median", label: "Typical time (days)", format: "number" },
  { key: "p90", label: "Slowest 10% over (days)", format: "number" },
  { key: "latePct", label: "Finished late", format: "pct" },
  { key: "open", label: "Open now", format: "number" },
  { key: "overdue", label: "Overdue now", format: "number" },
];
const plain = (cols: ReportColumn[]) => cols.map((c) => ({ key: c.key, label: c.label }));

export default async function BottlenecksPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const legacy = legacyPeriodRedirect(BASE, sp, "w", DEFAULT_PERIOD);
  if (legacy) redirect(legacy);

  const session = await requireSession();
  await assertActiveLicense(session.tenantId, session.roles);

  const journey: JourneyKey = one(sp.j) === "opportunities" ? "opportunities" : "leads";
  const filters = parseReportFilters(sp, DEFAULT_PERIOD);
  const { period } = filters;
  const bounds = periodInstants(period);
  const now = new Date();
  const from = bounds.from;
  // The stage maths counts a stay that ended in [from, to); "now" for open stays.
  const to = bounds.to && bounds.to < now ? bounds.to : null;

  const data = await withTenant(session.tenantId, async (tx) => {
    const access = await resolveDataAccess(tx, session);
    const branchName = access.kind === "branch"
      ? ((await tx.execute(sql`SELECT name FROM branches WHERE id = ${access.branchId}::uuid AND tenant_id = ${session.tenantId}::uuid`)).rows[0] as { name: string } | undefined)?.name
      : null;
    // Someone who sees only their own work has nobody to narrow to.
    const offerPeople = access.kind !== "self";
    const narrow = offerPeople ? { to, rmId: filters.rmId, branchId: filters.branchId } : { to };
    const stays = await loadStays(tx, session.tenantId, access, journey, from, narrow);
    const tasks = await loadTaskTurnaround(tx, session.tenantId, access, from, narrow);
    const options = offerPeople
      ? await peopleOptions(tx, access.kind === "branch" ? { branchId: access.branchId } : access.kind === "team" ? { userIds: access.memberIds } : {})
      : { people: [], branches: [] };
    return { access, branchName, stays, tasks, offerPeople, options };
  });

  const stages = stageStats(data.stays, from, now);
  const stageKey = one(sp.stage);
  const picked = stages.find((s) => s.key === stageKey) ?? slowestStage(stages);
  const inStage = picked ? data.stays.filter((s) => s.stageKey === picked.key) : [];
  const byBranch = groupStats(inStage, "branch", from, now);
  const byPerson = groupStats(inStage, "person", from, now);
  const stuck = stuckLongest(data.stays, now);
  const slowest = slowestStage(stages);
  const capped = data.stays.length >= STAY_LIMIT;

  const stageRows = stages.map((s) => ({
    __pick: href(sp, { stage: s.key }).slice(BASE.length) || "",
    name: `${s.name}${slowest?.key === s.key ? " · slowest" : ""}${picked?.key === s.key ? " · shown below" : ""}`,
    done: s.done || null,
    median: days(s.medianDays),
    p90: days(s.p90Days),
    sla: s.slaDays,
    overSla: s.slaDays == null ? null : s.overSla,
    open: s.open || null,
    oldest: days(s.oldestOpenDays),
  }));
  const groupRows = (rows: GroupStat[]) =>
    rows.map((g) => ({ name: g.name, done: g.done || null, median: days(g.medianDays), open: g.open || null, oldest: days(g.oldestOpenDays) }));
  const journeyBase = JOURNEYS[journey].href("");
  const stuckCols: ReportColumn[] = [
    { key: "case", label: "Case", link: { base: journeyBase, idKey: "__id" } },
    { key: "stage", label: "Stage" },
    { key: "owner", label: "Owner" },
    { key: "branch", label: "Branch" },
    { key: "sla", label: "SLA (days)", format: "number" },
    { key: "waiting", label: "Waiting (days)", format: "number" },
  ];
  const stuckRows = stuck.map((s) => ({
    __id: s.subjectId,
    case: s.subjectName ?? "—",
    stage: s.stageName,
    owner: s.personName ?? "Unassigned",
    branch: s.branchName ?? "—",
    sla: s.slaDays,
    waiting: days(s.waitingDays),
  }));
  const taskRows = data.tasks.map((t) => ({
    type: humanise(t.type),
    done: t.done || null,
    median: days(t.medianDays),
    p90: days(t.p90Days),
    latePct: t.withDue ? Math.round((t.late / t.withDue) * 100) : null,
    open: t.open || null,
    overdue: t.overdue || null,
  }));
  const pickedName = picked?.name ?? "";

  return (
    <div className="space-y-6 max-w-6xl">
      <PageHeaderCard
        title={<><Hourglass className="size-6 text-muted-foreground" /> Bottlenecks</>}
        breadcrumb={[{ label: "Reports", href: "/dashboard/reports" }, { label: "Bottlenecks" }]}
        actions={
          <nav className="dash-seg" aria-label="Journey">
            {(Object.keys(JOURNEYS) as JourneyKey[]).map((k) => (
              <Link key={k} href={href(sp, { j: k, stage: null })} aria-current={k === journey ? "page" : undefined}>
                {JOURNEYS[k].label}
              </Link>
            ))}
          </nav>
        }
      />

      <StandardReportFilterBar
        reportKey="bottlenecks"
        reportTitle="Bottlenecks"
        savable={false}
        period={filterBarPeriod(period, DEFAULT_PERIOD)}
        rm={data.offerPeople ? filters.rmId : undefined}
        branch={data.offerPeople ? filters.branchId : undefined}
        people={data.options.people}
        branches={data.options.branches}
      />
      <p className="text-sm text-muted-foreground">
        Showing: {accessLabel(data.access, data.branchName)}
        {capped && ` · the first ${STAY_LIMIT.toLocaleString("en-IN")} stage stays only — narrow the period to see all`}
      </p>

      <ReportSection
        title={`${JOURNEYS[journey].label} — time in each stage`}
        action={stageRows.length > 0 && <ReportExportButtons rows={stageRows} columns={plain(STAGE_COLS)} filename={`bottlenecks-${journey}-stages`} />}
      >
        <div className="space-y-4">
          <ReportRowsChart
            rows={stageRows}
            x="name"
            series={[
              { key: "median", label: "Typical wait (days)" },
              { key: "p90", label: "Slowest 10% (days)" },
            ]}
          />
          <ReportTable columns={STAGE_COLS} rows={stageRows} emptyTitle="No stage history in this period" />
        </div>
      </ReportSection>

      {picked && (
        <div className="grid gap-6 lg:grid-cols-2">
          {byBranch.length > 1 && (
            <ReportSection
              title={`${pickedName} — by branch`}
              action={<ReportExportButtons print={false} rows={groupRows(byBranch)} columns={plain(GROUP_COLS("Branch"))} filename={`bottlenecks-${picked.key}-by-branch`} />}
            >
              <ReportTable columns={GROUP_COLS("Branch")} rows={groupRows(byBranch)} emptyTitle="Nothing in this stage in this period" />
            </ReportSection>
          )}
          <ReportSection
            title={`${pickedName} — by person`}
            action={byPerson.length > 0 && <ReportExportButtons print={false} rows={groupRows(byPerson)} columns={plain(GROUP_COLS("Person"))} filename={`bottlenecks-${picked.key}-by-person`} />}
          >
            <ReportTable columns={GROUP_COLS("Person")} rows={groupRows(byPerson)} emptyTitle="Nothing in this stage in this period" />
          </ReportSection>
        </div>
      )}

      <ReportSection
        title="Top 15 stuck longest"
        action={stuckRows.length > 0 && <ReportExportButtons print={false} rows={stuckRows} columns={plain(stuckCols)} filename={`bottlenecks-${journey}-stuck`} />}
      >
        <ReportTable columns={stuckCols} rows={stuckRows} emptyTitle="Nothing is waiting in a stage right now" emptyDescription="" />
      </ReportSection>

      <ReportSection
        title="Tasks — time to finish by type"
        action={taskRows.length > 0 && <ReportExportButtons print={false} rows={taskRows} columns={plain(TASK_COLS)} filename="bottlenecks-tasks" />}
      >
        <ReportTable columns={TASK_COLS} rows={taskRows} emptyTitle="No tasks in this period" />
      </ReportSection>
    </div>
  );
}
