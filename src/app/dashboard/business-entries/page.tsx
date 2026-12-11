import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ExportButton } from "@/components/export/ExportButton";
import Link from "next/link";
import { redirect } from "next/navigation";
import { and, desc, eq, gte, ilike, inArray, lte, or, sql } from "drizzle-orm";
import { Plus, Briefcase, LayoutDashboard, Droplets } from "lucide-react";
import { withTenant } from "@/db/client";
import { businessEntries, users, investors } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { can } from "@/lib/auth/rbac";
import { visibleClientOrOwnSql } from "@/lib/transactions/client-scope";
import { formatINR } from "@/lib/utils";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { CustomViews } from "@/components/common/CustomViews";
import { BusinessEntriesTable } from "@/components/business-entries/BusinessEntriesTable";
import { PRODUCT_TYPES, BUSINESS_ENTRY_STATUSES, RTA_LINE_STATUSES } from "@/db/schema/business_entries";
import { RTA_STATUS_LABEL } from "@/lib/business/rta-status";
import { AdvancedFilterButton } from "@/components/filter/AdvancedFilterButton";
import { ADVANCED_FILTER_PARAM, decodeAdvancedFilter } from "@/lib/filter/url-ast";
import { astExistsCondition } from "@/lib/filter/embed";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";

export const dynamic = "force-dynamic";

const MANAGE_ROLES = ["owner", "branch_head", "rm", "back_office", "ops"];

const PRODUCT_LABEL: Record<string, string> = {
  mutual_fund: "Mutual Fund", pms: "PMS", aif: "AIF", sif: "SIF", bond: "Bond", ncd: "NCD", other: "Other",
};
function fyStartISO(now = new Date()): string {
  const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1; // FY = Apr–Mar
  return `${y}-04-01`;
}

export default async function BusinessEntriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireSession();
  const showLines = (await loadTenantLicense(session.tenantId)).featureFlags?.businessEntryPhysical === true;
  if (!session.roles.some((r) => MANAGE_ROLES.includes(r))) redirect("/dashboard");
  // RMs see only their own bookings + their own revenue KPIs; managers/ops see
  // the whole firm.
  const seesAll = can(session.roles, "investor.view.all", session.permissions) || can(session.roles, "reports.business", session.permissions);
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const statusFilter = (sp.status ?? "").split(",").filter(Boolean);
  const productFilter = (sp.productType ?? "").split(",").filter(Boolean);
  const rmFilter = (sp.rm ?? "").split(",").filter(Boolean);
  // RTA outcome of the entry's lines (lib/business/rta-match.ts) — how Operations
  // finds booked business the RTA rejected, never received, or processed differently.
  const rtaFilter = (sp.rta ?? "").split(",").filter((v): v is (typeof RTA_LINE_STATUSES)[number] =>
    (RTA_LINE_STATUSES as readonly string[]).includes(v));
  const from = sp.from;
  const to = sp.to;

  // The Zoho-style "Advanced filter" popover (AdvancedFilterButton) — any
  // number of catalog-field conditions, AND/OR'd together.
  const advancedFilter = decodeAdvancedFilter(sp[ADVANCED_FILTER_PARAM]);

  const { rows, kpi, rms, advancedOptions } = await withTenant(session.tenantId, async (tx) => {
    const conds: any[] = [eq(businessEntries.tenantId, session.tenantId)];
    if (!seesAll) conds.push(eq(businessEntries.rmId, session.userId));
    // Viewer scope: their own bookings, or entries on clients they may see.
    const viewScope = await visibleClientOrOwnSql(tx, session, businessEntries.investorId, businessEntries.rmId);
    conds.push(viewScope);
    if (q) conds.push(or(ilike(businessEntries.clientName, `%${q}%`), ilike(businessEntries.amcName, `%${q}%`))!);
    if (statusFilter.length) conds.push(inArray(businessEntries.status, statusFilter as any));
    if (productFilter.length) conds.push(inArray(businessEntries.productType, productFilter as any));
    if (rmFilter.length) conds.push(inArray(businessEntries.rmId, rmFilter as any));
    if (rtaFilter.length) {
      // Only counted entries are checked against the RTA; a draft's lines are not "awaiting".
      conds.push(inArray(businessEntries.status, ["confirmed", "emailed"]));
      conds.push(sql`EXISTS (SELECT 1 FROM business_entry_lines l WHERE l.entry_id = ${businessEntries.id}
        AND l.rta_status IN (${sql.join(rtaFilter.map((v) => sql`${v}`), sql`, `)}))`);
    }
    if (from) conds.push(gte(businessEntries.businessDate, from));
    if (to) conds.push(lte(businessEntries.businessDate, to));
    if (advancedFilter) conds.push(astExistsCondition(advancedFilter, "business_entry", businessEntries.id));

    const rows = await tx
      .select({
        id: businessEntries.id,
        clientName: businessEntries.clientName,
        investorId: businessEntries.investorId,
        avatarUrl: investors.avatarUrl,
        productType: businessEntries.productType,
        businessDate: businessEntries.businessDate,
        status: businessEntries.status,
        totalAmount: businessEntries.totalAmount,
        rmName: users.name,
        lineCount: sql<number>`(SELECT count(*)::int FROM business_entry_lines l WHERE l.entry_id = ${businessEntries.id})`,
        // Each line's type and amount, for the Schemes column (businessEntryPhysical).
        lines: sql<{ t: string; a: string }[] | null>`(SELECT json_agg(json_build_object('t', COALESCE(NULLIF(l.type_label, ''), l.txn_type), 'a', l.amount) ORDER BY l.sort_order)
          FROM business_entry_lines l WHERE l.entry_id = ${businessEntries.id})`,
        rta: sql<Record<string, number> | null>`(SELECT json_object_agg(x.s, x.n) FROM (
          SELECT l.rta_status AS s, count(*)::int AS n FROM business_entry_lines l
           WHERE l.entry_id = ${businessEntries.id} GROUP BY l.rta_status) x)`,
      })
      .from(businessEntries)
      .leftJoin(users, eq(users.id, businessEntries.rmId))
      .leftJoin(investors, eq(investors.id, businessEntries.investorId))
      .where(and(...conds))
      .orderBy(desc(businessEntries.businessDate), desc(businessEntries.createdAt))
      .limit(150);

    const kpiRes = await tx.execute(sql`
      SELECT
        COUNT(*)::int AS entries,
        COALESCE(SUM(total_amount) FILTER (WHERE business_date >= ${fyStartISO()}::date), 0)::numeric AS fy_gross,
        COALESCE(SUM(total_amount) FILTER (WHERE date_trunc('month', business_date) = date_trunc('month', current_date)), 0)::numeric AS mtd_gross
      FROM business_entries
      WHERE tenant_id = ${session.tenantId}::uuid AND status <> 'cancelled'${seesAll ? sql`` : sql` AND rm_id = ${session.userId}::uuid`}
        AND ${viewScope}
    `);
    const kpi = (kpiRes.rows[0] as any) ?? { entries: 0, fy_gross: 0, mtd_gross: 0 };

    const rmRes = await tx.execute(sql`SELECT id, name FROM users WHERE tenant_id = ${session.tenantId}::uuid AND status = 'active' ORDER BY name ASC`);
    // Advanced filter pick-lists over the entries this viewer may see, not
    // narrowed by the filters applied.
    const advancedOptions = await loadAdvancedFilterOptions(
      tx, "business_entry", "business_entries",
      sql`business_entries.tenant_id = ${session.tenantId}::uuid${seesAll ? sql`` : sql` AND business_entries.rm_id = ${session.userId}::uuid`} AND ${viewScope}`,
    );
    return { rows, kpi, rms: rmRes.rows as any[], advancedOptions };
  });

  const rmOptions = rms.map((r) => ({ value: String(r.id), label: r.name ?? "—" }));

  return (
    <div className="space-y-6 max-w-6xl">
      <PageHeaderCard title={<><Briefcase className="size-6 text-muted-foreground" /> Business Entries</>} actions={<><div className="flex items-center gap-2">
          <Link href="/dashboard/business-entries/dashboard" className="btn-secondary text-sm inline-flex items-center gap-1.5">
            <LayoutDashboard className="size-4" /> Dashboard
          </Link>
          <Link href="/dashboard/business-entries/liquid" className="btn-secondary text-sm inline-flex items-center gap-1.5">
            <Droplets className="size-4" /> Liquid report
          </Link>
          <ExportButton module="business-entries" />
          <Link href="/dashboard/business-entries/new" className="btn-primary text-sm inline-flex items-center gap-1.5">
            <Plus className="size-4" /> New entry
          </Link>
        </div></>} />

      <CompactFilterBar
        totalCount={rows.length}
        rightSlot={
          <div className="flex items-center gap-2">
            <AdvancedFilterButton subject="business_entry" fieldOptions={advancedOptions} />
            <CustomViews viewsKey="views:business-entries" />
          </div>
        }
        filters={[
          { type: "search", key: "q", placeholder: "Search by client or AMC…" },
          { type: "multi", key: "status", label: "Status", options: BUSINESS_ENTRY_STATUSES.map((s) => ({ value: s, label: s })) },
          { type: "multi", key: "productType", label: "Product", options: PRODUCT_TYPES.map((p) => ({ value: p, label: PRODUCT_LABEL[p] ?? p })) },
          ...(rmOptions.length ? [{ type: "multi" as const, key: "rm", label: "RM", options: rmOptions }] : []),
          { type: "multi", key: "rta", label: "RTA", options: RTA_LINE_STATUSES.map((s) => ({ value: s, label: RTA_STATUS_LABEL[s] })) },
        ]}
      />

      {rows.length === 0 ? (
        <div className="card-surface p-12 text-center text-sm text-muted-foreground">
          <Briefcase className="size-8 mx-auto text-muted-foreground/40" />
          <div className="mt-2 font-medium">No business entries yet.</div>
          <Link href="/dashboard/business-entries/new" className="text-brand-cyan hover:underline mt-2 inline-block">
            Log your first closing →
          </Link>
        </div>
      ) : (
        <div className="card-surface">
          <BusinessEntriesTable rows={rows as any} rmOptions={rmOptions} showLines={showLines} />
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "cyan" }) {
  return (
    <div className={`card-surface p-4 ${tone === "cyan" ? "bg-brand-cyan-light/30" : ""}`}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-bold mt-1 tabular-nums">{value}</div>
    </div>
  );
}
