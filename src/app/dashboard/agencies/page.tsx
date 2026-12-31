/**
 * Settings → Agency Master: the insurance agencies the firm places business
 * through, with search, filters, the Advanced filter, New agency, Excel import
 * and export. The policy form picks from this list.
 */
import Link from "next/link";
import { redirect } from "next/navigation";
import { and, asc, sql } from "drizzle-orm";
import { Briefcase, CheckCircle2, HeartPulse, Landmark, ShieldCheck, Upload } from "lucide-react";
import { withTenant } from "@/db/client";
import { insuranceAgencies } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { CustomViews } from "@/components/common/CustomViews";
import { Pager } from "@/components/common/Pager";
import { rowsPerPage } from "@/lib/list-rows/server";
import { InlineEmpty } from "@/components/common/EmptyState";
import { ExportButton } from "@/components/export/ExportButton";
import { AdvancedFilterButton } from "@/components/filter/AdvancedFilterButton";
import { buttonClass } from "@/components/ui/button-class";
import { AgencyDialog } from "@/components/agencies/AgencyDialog";
import { AgenciesTable } from "@/components/agencies/AgenciesTable";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";
import { canManageAgencies, canViewAgencies } from "@/lib/agencies/access";
import { AGENCY_SEGMENTS, AGENCY_STATUSES } from "@/lib/agencies/entry";
import { agencyConditions } from "@/lib/agencies/list-filter";

export const dynamic = "force-dynamic";

const DEFAULT_ROWS = 100;

export default async function AgenciesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  const PAGE_SIZE = await rowsPerPage("agencies", DEFAULT_ROWS);
  if (!canViewAgencies(session)) redirect("/dashboard/settings");
  const canManage = canManageAgencies(session);
  const sp = await searchParams;
  const params = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => !!e[1]));
  const page = Math.max(1, parseInt(sp.page ?? "1", 10) || 1);

  const data = await withTenant(session.tenantId, async (tx) => {
    const where = and(...agencyConditions(session.tenantId, params));
    const rows = await tx
      .select()
      .from(insuranceAgencies)
      .where(where)
      .orderBy(asc(insuranceAgencies.agencyName), asc(insuranceAgencies.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
    const [filtered] = await tx.select({ c: sql<number>`count(*)::int` }).from(insuranceAgencies).where(where);
    const stats = (await tx.execute(sql`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE is_active)::int AS active,
             count(*) FILTER (WHERE segment IN ('life', 'both'))::int AS life,
             count(*) FILTER (WHERE segment IN ('general', 'both'))::int AS general,
             count(*) FILTER (WHERE segment = 'fixed_deposits')::int AS fd
        FROM insurance_agencies WHERE tenant_id = ${session.tenantId}::uuid
    `)).rows[0] as { total: number; active: number; life: number; general: number; fd: number };
    const insurers = ((await tx.execute(sql`
      SELECT DISTINCT insurer FROM insurance_agencies
       WHERE tenant_id = ${session.tenantId}::uuid AND insurer IS NOT NULL ORDER BY insurer
    `)).rows as Array<{ insurer: string }>).map((r) => r.insurer);
    const advancedOptions = await loadAdvancedFilterOptions(tx, "agency", "a", sql`a.tenant_id = ${session.tenantId}::uuid`);
    return { rows, filteredTotal: filtered?.c ?? 0, stats, insurers, advancedOptions };
  });

  return (
    <div className="space-y-6 max-w-7xl">
      <PageHeaderCard
        title={<><Briefcase className="size-6 text-muted-foreground" /> Agency Master</>}
        breadcrumb={[{ label: "Settings", href: "/dashboard/settings" }, { label: "Agency Master" }]}
        actions={
          <>
            <ExportButton module="agencies" />
            {canManage && (
              <Link href="/dashboard/agencies/import" className={buttonClass("secondary")}>
                <Upload className="size-4" aria-hidden /> Import
              </Link>
            )}
            {canManage && <AgencyDialog />}
          </>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Stat icon={Briefcase} label="Agencies" value={data.stats.total} />
        <Stat icon={CheckCircle2} label="Active" value={data.stats.active} />
        <Stat icon={HeartPulse} label="Life Insurance" value={data.stats.life} />
        <Stat icon={ShieldCheck} label="GIC" value={data.stats.general} />
        <Stat icon={Landmark} label="Fixed Deposits" value={data.stats.fd} />
      </div>

      <CompactFilterBar
        totalCount={data.filteredTotal}
        filters={[
          { type: "search", key: "q", placeholder: "Search by name, code, company, contact or email…" },
          { type: "multi", key: "insurer", label: "Insurance company", options: data.insurers.map((v) => ({ value: v, label: v })) },
          { type: "multi", key: "segment", label: "Type of Company", options: AGENCY_SEGMENTS },
          { type: "select", key: "status", label: "Status", options: AGENCY_STATUSES },
        ]}
        rightSlot={
          <div className="flex items-center gap-2">
            <AdvancedFilterButton subject="agency" fieldOptions={data.advancedOptions} />
            <CustomViews
              viewsKey="views:agencies"
              presets={[
                { id: "active", name: "Active", params: "status=active" },
                { id: "life", name: "Life Insurance", params: "segment=life,both" },
                { id: "general", name: "GIC", params: "segment=general,both" },
                { id: "fd", name: "Fixed Deposits", params: "segment=fixed_deposits" },
              ]}
            />
          </div>
        }
      />

      <AgenciesTable
        key={data.rows.map((r) => r.id).join()}
        rows={data.rows}
        canManage={canManage}
        empty={
          <InlineEmpty
            message={data.stats.total === 0 ? "No agencies yet. Add one, or import your list from Excel." : "No agency matches these filters."}
          />
        }
      />

      <Pager page={page} totalPages={Math.ceil(data.filteredTotal / PAGE_SIZE)} total={data.filteredTotal} pageSize={PAGE_SIZE} rows={{ list: "agencies", fallback: DEFAULT_ROWS }} />
    </div>
  );
}

function Stat({ icon: Icon, label, value }: { icon: typeof Briefcase; label: string; value: number }) {
  return (
    <div className="card-surface p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">{label}</span>
        <Icon className="size-3.5 text-muted-foreground" aria-hidden />
      </div>
      <div className="text-2xl font-bold mt-1 tabular-nums">{value}</div>
    </div>
  );
}
