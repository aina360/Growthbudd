import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { Scale } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { formatINR } from "@/lib/utils";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { CustomViews } from "@/components/common/CustomViews";
import { RunReconButton } from "@/components/reconciliation/ReconActions";
import { ReconTable } from "@/components/reconciliation/ReconTable";
import { syncableWhere } from "@/lib/reconciliation/syncable";
import { AdvancedFilterButton } from "@/components/filter/AdvancedFilterButton";
import { ADVANCED_FILTER_PARAM, decodeAdvancedFilter, filterMentions } from "@/lib/filter/url-ast";
import { astExistsCondition } from "@/lib/filter/embed";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";
import { rowsPerPage } from "@/lib/list-rows/server";
import { RowsPerPage } from "@/components/common/RowsPerPage";
import { ROW_CHOICES } from "@/lib/list-rows/core";

export const dynamic = "force-dynamic";

const DEFAULT_ROWS = 50;

export default async function ReconciliationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireSession();
  const PAGE_SIZE = await rowsPerPage("reconciliation", DEFAULT_ROWS);
  const sp = await searchParams;
  const statusFilter = (sp.status ?? (filterMentions(decodeAdvancedFilter(sp[ADVANCED_FILTER_PARAM]), "status") ? "" : "open,investigating")).split(",").filter(Boolean);
  const sevFilter = (sp.severity ?? "").split(",").filter(Boolean);
  const typeFilter = (sp.type ?? "").split(",").filter(Boolean);
  const page = Math.max(1, Number(sp.page ?? "1") || 1);
  // The Zoho-style "Advanced filter" popover (AdvancedFilterButton). The raw
  // param also rides in the "Sync all" filter, so the bulk sync and its count
  // cover exactly the breaks this list shows (lib/reconciliation/syncable).
  const advancedRaw = sp[ADVANCED_FILTER_PARAM];
  const advancedFilter = decodeAdvancedFilter(advancedRaw);
  const reconFilter = {
    status: statusFilter,
    severity: sevFilter,
    type: typeFilter,
    ...(advancedFilter ? { af: advancedRaw } : {}),
  };

  const data = await withTenant(session.tenantId, async (tx) => {
    const conds: any[] = [sql`e.tenant_id = ${session.tenantId}::uuid`];
    if (statusFilter.length)
      conds.push(sql`e.status IN (${sql.join(statusFilter.map((v) => sql`${v}`), sql`, `)})`);
    if (sevFilter.length)
      conds.push(sql`e.severity IN (${sql.join(sevFilter.map((v) => sql`${v}`), sql`, `)})`);
    if (typeFilter.length)
      conds.push(sql`e.exception_type IN (${sql.join(typeFilter.map((v) => sql`${v}`), sql`, `)})`);
    if (advancedFilter) conds.push(astExistsCondition(advancedFilter, "reconciliation_exception", sql`e.id`));
    const whereSql = sql.join(conds, sql` AND `);

    const totalRes = await tx.execute(sql`
      SELECT COUNT(*)::int AS c FROM reconciliation_exceptions e WHERE ${whereSql}
    `);
    const total = Number((totalRes.rows[0] as any)?.c ?? 0);

    const rows = await tx.execute(sql`
      SELECT e.id, e.investor_id, i.name AS investor_name, e.scheme_code, e.scheme_name, e.folio_number,
             e.exception_type, e.severity, e.status,
             e.crm_units, e.feed_units, e.delta_units, e.delta_value, e.detected_at
      FROM reconciliation_exceptions e
      LEFT JOIN investors i ON i.id = e.investor_id
      WHERE ${whereSql}
      ORDER BY (e.severity = 'high') DESC, ABS(COALESCE(e.delta_value,0)) DESC, e.detected_at DESC
      LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}
    `);

    // What "Sync all to CRM" would fix in this filter (lib/reconciliation/syncable).
    const syncableRes = await tx.execute(sql`
      SELECT COUNT(*)::int AS c FROM reconciliation_exceptions e
       WHERE ${syncableWhere(session.tenantId, reconFilter)}
    `);
    const syncable = Number((syncableRes.rows[0] as any)?.c ?? 0);

    const stats = await tx.execute(sql`
      SELECT
        COUNT(*) FILTER (WHERE status IN ('open','investigating'))::int AS open,
        COUNT(*) FILTER (WHERE status IN ('open','investigating') AND severity = 'high')::int AS high,
        COALESCE(SUM(ABS(delta_value)) FILTER (WHERE status IN ('open','investigating')), 0)::numeric AS exposure,
        COUNT(*) FILTER (WHERE status = 'resolved')::int AS resolved
      FROM reconciliation_exceptions WHERE tenant_id = ${session.tenantId}::uuid
    `);
    const lastRun = await tx.execute(sql`
      SELECT run_at, exceptions_found FROM reconciliation_runs
      WHERE tenant_id = ${session.tenantId}::uuid ORDER BY run_at DESC LIMIT 1
    `);

    const advancedOptions = await loadAdvancedFilterOptions(
      tx, "reconciliation_exception", "e", sql`e.tenant_id = ${session.tenantId}::uuid`,
    );

    return { rows: rows.rows as any[], total, syncable, stats: stats.rows[0] as any, lastRun: lastRun.rows[0] as any, advancedOptions };
  });

  const totalPages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  const pageHref = (p: number) => {
    const params = new URLSearchParams(
      Object.entries(sp).filter(([k, v]) => typeof v === "string" && v && k !== "page") as [string, string][]
    );
    params.set("page", String(p));
    return `?${params.toString()}`;
  };

  return (
    <div className="space-y-5 max-w-6xl">
      <PageHeaderCard title={<><Scale className="size-6 text-muted-foreground" /> Holdings Reconciliation</>} subtitle={<>{data.lastRun?.run_at && (
              <> Last run {new Date(data.lastRun.run_at).toLocaleString("en-IN")}.</>
            )}</>} actions={<><RunReconButton /></>} />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Kpi label="Open breaks" value={data.stats?.open ?? 0} />
        <Kpi label="High severity" value={data.stats?.high ?? 0} tone="rose" />
        <Kpi label="Exposure (₹ |Δ value|)" value={formatINR(Number(data.stats?.exposure ?? 0))} />
        <Kpi label="Resolved" value={data.stats?.resolved ?? 0} tone="emerald" />
      </div>

      <CompactFilterBar
        totalCount={data.total}
        rightSlot={
          <div className="flex items-center gap-2">
            <AdvancedFilterButton subject="reconciliation_exception" fieldOptions={data.advancedOptions} />
            <CustomViews viewsKey="views:reconciliation" />
          </div>
        }
        filters={[
          {
            type: "multi",
            key: "status",
            label: "Status",
            options: [
              { value: "open", label: "Open" },
              { value: "investigating", label: "Investigating" },
              { value: "resolved", label: "Resolved" },
              { value: "ignored", label: "Ignored" },
            ],
          },
          {
            type: "multi",
            key: "severity",
            label: "Severity",
            options: [
              { value: "high", label: "High" },
              { value: "medium", label: "Medium" },
              { value: "low", label: "Low" },
            ],
          },
          {
            type: "multi",
            key: "type",
            label: "Type",
            options: [
              { value: "unit_mismatch", label: "Unit mismatch" },
              { value: "missing_in_crm", label: "Missing in CRM" },
              { value: "missing_in_feed", label: "Missing in feed" },
            ],
          },
        ]}
      />

      <ReconTable
        rows={data.rows}
        syncable={data.syncable}
        filter={reconFilter}
      />

      {data.total > ROW_CHOICES[0] && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
          <RowsPerPage list="reconciliation" value={PAGE_SIZE} fallback={DEFAULT_ROWS} />
          <span>
            Page {page} of {totalPages} · {data.total} break{data.total === 1 ? "" : "s"}
          </span>
          <div className="flex items-center gap-2">
            {page > 1 && (
              <Link href={pageHref(page - 1)} className="rounded-md border bg-background px-3 py-1.5 font-medium hover:bg-accent">
                ← Prev
              </Link>
            )}
            {page < totalPages && (
              <Link href={pageHref(page + 1)} className="rounded-md border bg-background px-3 py-1.5 font-medium hover:bg-accent">
                Next →
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Kpi({ label, value, tone }: { label: string; value: string | number; tone?: "rose" | "emerald" }) {
  const color = tone === "rose" ? "text-rose-600" : tone === "emerald" ? "text-emerald-600" : "";
  return (
    <div className="card-surface p-3">
      <div className="text-2xs uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={`text-xl font-bold ${color}`}>{value}</div>
    </div>
  );
}
