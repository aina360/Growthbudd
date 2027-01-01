/**
 * Task MIS (flag taskMis, Investment Options 2026-12-26): tasks received,
 * completed, open and overdue — by type (Financial, Non-financial, Insurance,
 * General), request, team member, branch, platform and month.
 * Loader lib/reports/task-mis.ts; tables lib/reports/task-mis-core.ts.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, ListChecks } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense, loadTenantLicense } from "@/lib/auth/license";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { buttonClass } from "@/components/ui/button-class";
import { formatMoney } from "@/lib/format";
import { parseReportFilters } from "@/lib/reports/access";
import { reportBranchLock } from "@/lib/reports/scope";
import type { ReportPeriodKey } from "@/lib/reports/period";
import { StandardReportFilterBar } from "@/components/reports/StandardReportFilterBar";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import { ReportKpi, ReportSection } from "@/components/reports/period-pages/ui";
import { peopleOptions } from "@/components/reports/period-pages/people";
import { filterBarPeriod, filterParams, periodInstants } from "@/components/reports/period-pages/period";
import { canViewAllTasks } from "@/lib/tasks/scope";
import { TASK_CATEGORIES, TASK_CATEGORY_NAME } from "@/lib/tasks/category-sql";
import { loadTaskMis, loadTaskMisMonths } from "@/lib/reports/task-mis";
import { TASK_MIS_FLAG, misColumns, misLines, misTables, monthName, monthRows, parseCategory } from "@/lib/reports/task-mis-core";
import { EQUITY_TASKS_FLAG, INSURANCE_TASKS_FLAG, type TaskCategory } from "@/lib/tasks/request-types";
import { ADVANCED_FILTER_PARAM, encodeAdvancedFilter } from "@/lib/filter/url-ast";
import { indiaDay } from "@/lib/tasks/daily-report/core";

export const dynamic = "force-dynamic";

const BASE = "/dashboard/reports/task-mis";
const DEFAULT_PERIOD: ReportPeriodKey = "month";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const MONTH_COLS: ReportColumn[] = [
  { key: "name", label: "Month" },
  { key: "received", label: "Received", format: "number" },
  { key: "completed", label: "Completed", format: "number" },
  { key: "amount", label: "Amount completed", format: "inr" },
];

export default async function TaskMisPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const session = await requireSession();
  await assertActiveLicense(session.tenantId, session.roles);
  const flags = (await loadTenantLicense(session.tenantId)).featureFlags ?? {};
  if (flags[TASK_MIS_FLAG] !== true) notFound();

  const filters = parseReportFilters(sp, DEFAULT_PERIOD);
  const category = parseCategory(one(sp.cat));
  // Someone who sees only their own tasks has nobody to narrow to.
  const offerPeople = canViewAllTasks(session);
  const { from, to } = periodInstants(filters.period);
  const f = { from, to, category, rmId: offerPeople ? filters.rmId : null, branchId: offerPeople ? filters.branchId : null };
  const { rows, months, options } = await withTenant(session.tenantId, async (tx) => ({
    rows: await loadTaskMis(tx, session, f),
    months: await loadTaskMisMonths(tx, session, f),
    options: offerPeople ? await peopleOptions(tx, { branchId: reportBranchLock(session) }) : { people: [], branches: [] },
  }));

  const href = (cat: TaskCategory | null) => {
    const q = filterParams(sp);
    if (cat) q.set("cat", cat);
    return q.size ? `${BASE}?${q}` : BASE;
  };
  /** The Tasks list on the same tasks: open now, narrowed as this page is. */
  const listQuery = (extra: Record<string, string> = {}) => {
    const q = new URLSearchParams({ view: "all", ...(f.rmId ? { assignee: f.rmId } : {}), ...(f.branchId ? { branch: f.branchId } : {}), ...extra });
    if (category) {
      q.set(ADVANCED_FILTER_PARAM, encodeAdvancedFilter({
        type: "group", op: "AND", children: [{ type: "predicate", field: { kind: "attr", path: "task_category" }, op: "in", value: [TASK_CATEGORY_NAME[category]] }],
      }));
    }
    return `/dashboard/tasks?${q}`;
  };
  const excel = (() => {
    const q = filterParams(sp);
    if (category) q.set("cat", category);
    return `/api/reports/task-mis?${q}`;
  })();
  const total = misLines(rows, "total")[0];
  const monthly = monthRows(months, indiaDay().slice(0, 7)).map((m) => ({ ...m, name: monthName(m.month), amount: m.amount || null }));
  const tabs = TASK_CATEGORIES.filter((c) => (c !== "insurance" || flags[INSURANCE_TASKS_FLAG] === true) && (c !== "equity" || flags[EQUITY_TASKS_FLAG] === true));

  return (
    <div className="space-y-6 max-w-7xl">
      <PageHeaderCard
        title={<><ListChecks className="size-6 text-muted-foreground" /> Task MIS</>}
        breadcrumb={[{ label: "Reports", href: "/dashboard/reports" }, { label: "Task MIS" }]}
        actions={
          <DownloadButton url={excel} filename="task-mis.xlsx" className={buttonClass("secondary", "sm", "gap-1.5")}>
            <Download className="size-4" /> Excel
          </DownloadButton>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <nav className="dash-seg" aria-label="Type of task">
          <Link href={href(null)} aria-current={category ? undefined : "page"}>All</Link>
          {tabs.map((c) => (
            <Link key={c} href={href(c)} aria-current={c === category ? "page" : undefined}>{TASK_CATEGORY_NAME[c]}</Link>
          ))}
        </nav>
        <StandardReportFilterBar
          reportKey="task_mis"
          reportTitle="Task MIS"
          savable={false}
          period={filterBarPeriod(filters.period, DEFAULT_PERIOD)}
          rm={offerPeople ? filters.rmId : undefined}
          branch={offerPeople && options.branches.length ? filters.branchId : undefined}
          people={options.people}
          branches={options.branches}
        />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <ReportKpi label="Received" value={String(total?.received ?? 0)} />
        <ReportKpi label="Completed" value={String(total?.completed ?? 0)} />
        <ReportKpi label="Open now" value={String(total?.open ?? 0)} href={listQuery()} />
        <ReportKpi label="Overdue now" value={String(total?.overdue ?? 0)} tone={total?.overdue ? "bad" : undefined} href={listQuery({ tab: "overdue" })} />
        <ReportKpi label="Done on time" value={total?.onTime == null ? "—" : `${total.onTime}%`} sub={total?.days == null ? undefined : `Typically ${total.days} days`} />
        <ReportKpi label="Amount completed" value={total?.amount ? formatMoney(total.amount) : "—"} />
      </div>

      {misTables(rows).filter((t) => !(t.key === "type" && category)).map((t) => (
        <ReportSection key={t.key} title={t.title}>
          <ReportTable
            columns={misColumns(t.label, t.key === "person" ? { base: "/dashboard/tasks?view=all&assignee=", idKey: "id" } : undefined)}
            rows={t.lines}
            emptyTitle="No tasks in this period"
            emptyDescription=""
          />
        </ReportSection>
      ))}

      <ReportSection title="Month on month">
        <div className="space-y-4">
          <ReportRowsChart rows={monthly} x="name" series={[{ key: "received", label: "Received" }, { key: "completed", label: "Completed" }]} />
          <ReportTable columns={MONTH_COLS} rows={[...monthly].reverse()} />
        </div>
      </ReportSection>
    </div>
  );
}
