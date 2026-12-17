import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { Plus, CalendarOff, Clock, CheckCircle2, CalendarDays, SlidersHorizontal } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { CustomViews } from "@/components/common/CustomViews";
import { LeaveTable } from "@/components/leave/LeaveTable";
import { LeaveTimeline } from "@/components/leave/LeaveTimeline";
import { LEAVE_TYPE_LABELS } from "@/lib/leave/policy";
import { ExportButton } from "@/components/export/ExportButton";
import { indiaToday } from "@/lib/dashboards/system/period";
import { AdvancedFilterButton } from "@/components/filter/AdvancedFilterButton";
import { ADVANCED_FILTER_PARAM, decodeAdvancedFilter, filterMentions } from "@/lib/filter/url-ast";
import { astExistsCondition } from "@/lib/filter/embed";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";

export const dynamic = "force-dynamic";

export default async function LeaveApplicationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireSession();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  // The list opens on Pending: what needs a decision. A status filter (or
  // another tab) replaces it.
  // An Advanced filter on Status replaces the default.
  const statusAsked = filterMentions(decodeAdvancedFilter(sp[ADVANCED_FILTER_PARAM]), "status");
  const statusFilter = (sp.status ?? (statusAsked ? "" : "requested")).split(",").filter(Boolean);
  const typeFilter = (sp.type ?? "").split(",").filter(Boolean);
  const mine = sp.mine === "1";
  const view = sp.view ?? "list";
  // The Zoho-style "Advanced filter" popover (AdvancedFilterButton) — the
  // list view only, like the other filters.
  const advancedRaw = sp[ADVANCED_FILTER_PARAM];
  const advancedFilter = decodeAdvancedFilter(advancedRaw);

  const now = new Date();
  const year = sp.year ? parseInt(sp.year) : now.getFullYear();
  const month = sp.month ? parseInt(sp.month) : (now.getMonth() + 1);

  const canApprove = session.roles.some((r) => ["owner", "branch_head"].includes(r));

  const data = await withTenant(session.tenantId, async (tx) => {
    // NB: the `custom_leave_entitlements` column is part of the users schema
    // (created at migration time). Do NOT run DDL here — the app connects as a
    // non-superuser role that can't ALTER tables, which would crash the page.

    // Always load stats
    const stats = await tx.execute(sql`
      SELECT
        COUNT(*) FILTER (WHERE status = 'requested')::int AS pending,
        COUNT(*) FILTER (WHERE status = 'approved' AND current_date BETWEEN from_date AND to_date)::int AS on_leave_today,
        COUNT(*) FILTER (WHERE status = 'approved' AND from_date > current_date)::int AS upcoming,
        COUNT(*) FILTER (WHERE status = 'approved' AND decided_at >= date_trunc('month', now()))::int AS approved_mtd
      FROM leave_applications
      WHERE tenant_id = ${session.tenantId}::uuid
    `);

    if (view === "timeline") {
      const startDate = `${year}-${String(month).padStart(2, "0")}-01`;
      const endDate = `${year}-${String(month).padStart(2, "0")}-${new Date(year, month, 0).getDate()}`;

      const usersRows = await tx.execute(sql`
        SELECT id, name, department, status, email
        FROM users
        WHERE tenant_id = ${session.tenantId}::uuid
          AND status <> 'offboarded'
        ORDER BY department ASC, name ASC
      `);

      const leavesRows = await tx.execute(sql`
        SELECT la.id, la.employee_user_id, la.leave_type, la.duration, la.from_date, la.to_date,
               la.no_of_days, la.status, la.reason
        FROM leave_applications la
        WHERE la.tenant_id = ${session.tenantId}::uuid
          AND la.status IN ('requested', 'approved')
          AND la.from_date <= ${endDate}::date
          AND la.to_date >= ${startDate}::date
      `);

      return {
        stats: stats.rows[0] as any,
        users: usersRows.rows as any[],
        leaves: leavesRows.rows as any[],
      };
    } else {
      const conds: any[] = [sql`la.tenant_id = ${session.tenantId}::uuid`];
      if (q) conds.push(sql`u.name ILIKE ${`%${q}%`}`);
      if (statusFilter.length) conds.push(sql`la.status IN (${sql.join(statusFilter.map((v) => sql`${v}`), sql`, `)})`);
      if (typeFilter.length) conds.push(sql`la.leave_type IN (${sql.join(typeFilter.map((v) => sql`${v}`), sql`, `)})`);
      if (mine) conds.push(sql`la.employee_user_id = ${session.userId}::uuid`);
      if (advancedFilter) conds.push(astExistsCondition(advancedFilter, "leave_application", sql`la.id`));
      const whereSql = sql`WHERE ${sql.join(conds, sql` AND `)}`;

      const rows = await tx.execute(sql`
        SELECT la.id, la.employee_user_id, la.leave_type, la.duration, la.from_date, la.to_date,
               la.no_of_days, la.status, la.reason, la.created_at,
               u.name AS employee_name, a.name AS approver_name
        FROM leave_applications la
        LEFT JOIN users u ON u.id = la.employee_user_id
        LEFT JOIN users a ON a.id = la.approver_user_id
        ${whereSql}
        ORDER BY (la.status = 'requested') DESC, la.from_date DESC
        LIMIT 300
      `);

      const advancedOptions = await loadAdvancedFilterOptions(
        tx, "leave_application", "la", sql`la.tenant_id = ${session.tenantId}::uuid`,
      );

      return {
        stats: stats.rows[0] as any,
        rows: rows.rows as any[],
        advancedOptions,
      };
    }
  });

  const s = data.stats;

  // Pending (n) · Approved · Rejected · Cancelled — each tab is one status;
  // other filters (search, type, mine) carry across.
  const TABS = [
    { status: "requested", label: "Pending", count: Number(s?.pending ?? 0) },
    { status: "approved", label: "Approved" },
    { status: "rejected", label: "Rejected" },
    { status: "cancelled", label: "Cancelled" },
  ] as const;
  const activeTab = statusFilter.length === 1 ? statusFilter[0] : null;
  const tabHref = (status: string) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (typeFilter.length) params.set("type", typeFilter.join(","));
    if (mine) params.set("mine", "1");
    if (advancedFilter && advancedRaw) params.set(ADVANCED_FILTER_PARAM, advancedRaw);
    if (status !== "requested" || statusAsked) params.set("status", status);
    const qs = params.toString();
    return `/dashboard/leave-applications${qs ? `?${qs}` : ""}`;
  };
  const EMPTY: Record<string, [string, string]> = {
    requested: ["Nothing waiting for a decision.", ""],
    approved: ["No approved leave yet.", ""],
    rejected: ["No rejected requests.", ""],
    cancelled: ["No cancelled leave.", ""],
  };

  const getToggleUrl = (targetView: string) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (statusFilter.length) params.set("status", statusFilter.join(","));
    if (typeFilter.length) params.set("type", typeFilter.join(","));
    if (mine) params.set("mine", "1");
    if (advancedFilter && advancedRaw) params.set(ADVANCED_FILTER_PARAM, advancedRaw);
    if (sp.year) params.set("year", sp.year);
    if (sp.month) params.set("month", sp.month);
    params.set("view", targetView);
    return `?${params.toString()}`;
  };

  return (
    <div className="space-y-6 max-w-7xl">
      <PageHeaderCard title={<><CalendarOff className="size-6 text-muted-foreground" /> Leave</>} actions={<><div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1 bg-secondary/30 border border-border p-0.5 rounded-lg text-xs">
            <Link
              href={getToggleUrl("list")}
              className={`px-3 py-1.5 rounded-md font-medium transition-all ${view === "list"
                  ? "bg-background text-foreground shadow-sm font-semibold"
                  : "text-muted-foreground hover:text-foreground"
                }`}
            >
              List View
            </Link>
            <Link
              href={getToggleUrl("timeline")}
              className={`px-3 py-1.5 rounded-md font-medium transition-all ${view === "timeline"
                  ? "bg-background text-foreground shadow-sm font-semibold"
                  : "text-muted-foreground hover:text-foreground"
                }`}
            >
              Team Timeline
            </Link>
          </div>
          {canApprove && (
            <Link href="/dashboard/leave-applications/settings" className="btn-secondary">
              <SlidersHorizontal className="size-4" /> Leave policy
            </Link>
          )}
          <ExportButton module="leave" />
          <Link href="/dashboard/leave-applications/new" className="btn-primary">
            <Plus className="size-4" /> New request
          </Link>
        </div></>} />

      {view === "timeline" ? (
        <LeaveTimeline
          users={data.users || []}
          leaves={data.leaves || []}
          currentYear={year}
          currentMonth={month}
        />
      ) : (
        <>
          <nav aria-label="Leave requests by status" className="border-b border-border">
            <ul className="-mb-px flex gap-1 overflow-x-auto">
              {TABS.map((t) => {
                const active = activeTab === t.status;
                return (
                  <li key={t.status}>
                    <Link
                      href={tabHref(t.status)}
                      aria-current={active ? "page" : undefined}
                      className={`inline-flex h-10 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors ${
                        active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {t.label}
                      {"count" in t && <span className="tabular-nums text-xs text-muted-foreground">({t.count})</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          <CompactFilterBar
            totalCount={data.rows ? data.rows.length : 0}
            filters={[
              { type: "search", key: "q", placeholder: "Search by employee name…" },
              {
                type: "multi",
                key: "status",
                label: "Status",
                options: [
                  { value: "requested", label: "Requested" },
                  { value: "approved", label: "Approved" },
                  { value: "rejected", label: "Rejected" },
                  { value: "cancelled", label: "Cancelled" },
                ],
              },
              {
                type: "multi",
                key: "type",
                label: "Leave type",
                options: Object.entries(LEAVE_TYPE_LABELS).map(([value, label]) => ({ value, label })),
              },
              { type: "select", key: "mine", label: "Mine", options: [{ value: "1", label: "My requests" }] },
            ]}
            rightSlot={
              <div className="flex items-center gap-2">
                <AdvancedFilterButton subject="leave_application" fieldOptions={"advancedOptions" in data ? data.advancedOptions : undefined} />
                <CustomViews
                  viewsKey="views:leave-applications"
                  presets={[
                    { id: "pending", name: "Pending approval", params: "status=requested" },
                    { id: "mine", name: "My requests", params: "mine=1" },
                    { id: "approved", name: "Approved", params: "status=approved" },
                  ]}
                />
              </div>
            }
          />

          <LeaveTable
            rows={data.rows || []}
            canApprove={canApprove}
            currentUserId={session.userId}
            today={indiaToday()}
            emptyTitle={!advancedFilter && activeTab && EMPTY[activeTab] ? EMPTY[activeTab][0] : undefined}
            emptyHint={advancedFilter ? "" : activeTab && EMPTY[activeTab] ? EMPTY[activeTab][1] : undefined}
          />
        </>
      )}
    </div>
  );
}

function Stat({ icon: Icon, label, value, tone }: { icon: any; label: string; value: number; tone?: "rose" | "amber" | "emerald" | "muted" }) {
  const color = tone === "rose" ? "text-rose-600" : tone === "amber" ? "text-amber-600" : tone === "emerald" ? "text-emerald-600" : "text-foreground";
  return (
    <div className="card-surface p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">{label}</span>
        <Icon className="size-3.5 text-muted-foreground" />
      </div>
      <div className={`text-2xl font-bold mt-1 tabular-nums ${color}`}>{value}</div>
    </div>
  );
}
