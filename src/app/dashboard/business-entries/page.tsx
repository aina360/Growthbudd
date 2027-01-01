import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ExportButton } from "@/components/export/ExportButton";
import Link from "next/link";
import { bookedEntryIdsSql, listClientScope } from "@/lib/metrics";
import { formatDate } from "@/lib/format";
import { redirect } from "next/navigation";
import { and, desc, eq, gte, ilike, inArray, lte, or, sql } from "drizzle-orm";
import { Plus, Briefcase, LayoutDashboard, Droplets, List, Sheet, Users } from "lucide-react";
import { withTenant } from "@/db/client";
import { businessEntries, users, investors } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { can } from "@/lib/auth/rbac";
import { visibleClientOrOwnSql, visibleClientSql } from "@/lib/transactions/client-scope";
import { formatINR } from "@/lib/utils";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { ColumnManager } from "@/components/common/ColumnManager";
import { Pager } from "@/components/common/Pager";
import { SheetGrid } from "@/components/sheet/SheetGrid";
import { SheetFill, SheetPage } from "@/components/sheet/SheetPage";
import { ENTRY_SHEET_FLAG } from "@/lib/sheet/entries";
import { SHEET_PAGE_SIZE, canUseSheet, entrySheet, sheetPageKey } from "@/lib/sheet/page-data";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import { businessEntryExtraOptions, loadBusinessEntryExtra } from "@/lib/list-columns/business-entry-fields";
import { EXTRA_PREFIX, orderKeys } from "@/lib/list-columns/prefs";
import { readColumnPrefs } from "@/lib/list-columns/server";
import { CustomViews } from "@/components/common/CustomViews";
import { BusinessEntriesTable } from "@/components/business-entries/BusinessEntriesTable";
import { BUSINESS_ENTRY_STATUSES, RTA_LINE_STATUSES } from "@/db/schema/business_entries";
import { loadProductLabels } from "@/lib/business/dropdowns-server";
import { ENTRY_STATUS_FLAG, ENTRY_STATUS_LABEL, offeredStatuses } from "@/lib/business/entry-options";
import { RTA_STATUS_LABEL } from "@/lib/business/rta-status";
import { AdvancedFilterButton } from "@/components/filter/AdvancedFilterButton";
import { ADVANCED_FILTER_PARAM, decodeAdvancedFilter } from "@/lib/filter/url-ast";
import { astExistsCondition } from "@/lib/filter/embed";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";
import { dateRangeFilter } from "@/lib/filters/date-range";
import { CLIENTWISE_FLAG, datePresets } from "@/lib/business/clientwise";
import { indiaToday } from "@/lib/sips/next-due";

export const dynamic = "force-dynamic";

const MANAGE_ROLES = ["owner", "branch_head", "rm", "back_office", "ops"];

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
  const license = await loadTenantLicense(session.tenantId);
  const flags = license.featureFlags;
  const showLines = flags?.businessEntryPhysical === true;
  // Scheme names in the list, a business-date filter, no RM column or filter,
  // and the client-wise page (IO, 2026-12-11).
  const detail = flags?.[CLIENTWISE_FLAG] === true;
  if (!session.roles.some((r) => MANAGE_ROLES.includes(r))) redirect("/dashboard");
  // RMs see only their own bookings + their own revenue KPIs; managers/ops see
  // the whole firm.
  const seesAll = can(session.roles, "investor.view.all", session.permissions) || can(session.roles, "reports.business", session.permissions);
  const sp = await searchParams;
  // Sheet view (a firm switch) needs its own permission, as on Clients; without it, the list.
  const canSheet = flags?.[ENTRY_SHEET_FLAG] === true && canUseSheet(session, "entries");
  const isSheet = canSheet && sp.view === "sheet";
  const page = isSheet ? Math.max(1, parseInt(sp.page ?? "1", 10) || 1) : 1;
  const limit = isSheet ? SHEET_PAGE_SIZE : detail ? 500 : 150;
  const q = (sp.q ?? "").trim();
  const statusFilter = (sp.status ?? "").split(",").filter(Boolean);
  const productFilter = (sp.productType ?? "").split(",").filter(Boolean);
  const rmFilter = (sp.rm ?? "").split(",").filter(Boolean);
  // RTA outcome of the entry's lines (lib/business/rta-match.ts) — how Operations
  // finds booked business the RTA rejected, never received, or processed differently.
  const rtaFilter = (sp.rta ?? "").split(",").filter((v): v is (typeof RTA_LINE_STATUSES)[number] =>
    (RTA_LINE_STATUSES as readonly string[]).includes(v));
  // A dashboard link sends from / to; the list's own date filter bd_from / bd_to.
  const from = sp.from || (detail ? sp.bd_from : undefined);
  const to = sp.to || (detail ? sp.bd_to : undefined);

  const day = (v: string | undefined) => (/^\d{4}-\d{2}-\d{2}$/.test(v ?? "") ? v! : null);
  const booked = sp.booked === "1" && day(from) && day(to)
    ? {
        period: { from: day(from)!, to: day(to)! },
        scope: { ...listClientScope(session.tenantId, sp), products: (sp.products ?? "").split(",").filter(Boolean) },
      }
    : null;

  // The Zoho-style "Advanced filter" popover (AdvancedFilterButton) — any
  // number of catalog-field conditions, AND/OR'd together.
  const advancedFilter = decodeAdvancedFilter(sp[ADVANCED_FILTER_PARAM]);

  // "Manage columns": what this person shows, adds and in which order.
  const columnDefs = [
    { key: "date", label: "Date" },
    { key: "client", label: "Client", required: true },
    { key: "product", label: "Product" },
    { key: "schemes", label: detail ? "Transaction" : showLines ? "Transactions" : "Schemes" },
    { key: "amount", label: "Amount" },
    ...(detail ? [] : [{ key: "rm", label: "RM" }]),
    { key: "status", label: "Status" },
    { key: "rta", label: "RTA" },
  ];
  const colPrefs = await readColumnPrefs("business-entries");
  const extraOptions = businessEntryExtraOptions((f) => isFieldAllowed(license, "investor", f), (f) => flags?.[f] === true)
    .filter((o) => !(detail && o.key === "client_rm")); // that firm's list carries no RM
  const extraCols = colPrefs.extra.flatMap((k) => extraOptions.find((o) => o.key === k) ?? []);
  const colOrder = orderKeys([...columnDefs.map((c) => c.key), ...extraCols.map((c) => EXTRA_PREFIX + c.key)], colPrefs.order, [], []);

  const { rows, total, sheet, rms, advancedOptions, productLabels, extraValues } = await withTenant(session.tenantId, async (tx) => {
    const conds: any[] = [eq(businessEntries.tenantId, session.tenantId)];
    if (!seesAll) conds.push(eq(businessEntries.rmId, session.userId));
    // Viewer scope: their own bookings, or entries on clients they may see.
    const viewScope = await visibleClientOrOwnSql(tx, session, businessEntries.investorId, businessEntries.rmId);
    conds.push(viewScope);
    if (q) conds.push(or(ilike(businessEntries.clientName, `%${q}%`), ilike(businessEntries.amcName, `%${q}%`))!);
    if (statusFilter.length) conds.push(inArray(businessEntries.status, statusFilter as any));
    if (productFilter.length) conds.push(inArray(businessEntries.productType, productFilter as any));
    // booked=1 — from a dashboard figure: exactly the entries it was counted
    // from (client's RM / branch, client filters, AMC, product; a reversal by
    // its rejection date), not this list's own booking-RM and date filters.
    if (booked) conds.push(sql`${businessEntries.id} IN ${await bookedEntryIdsSql(tx, booked.scope, booked.period)}`);
    if (rmFilter.length && !booked) conds.push(inArray(businessEntries.rmId, rmFilter as any));
    if (rtaFilter.length) {
      // Only counted entries are checked against the RTA; a draft's lines are not "awaiting".
      conds.push(inArray(businessEntries.status, ["confirmed", "emailed"]));
      conds.push(sql`EXISTS (SELECT 1 FROM business_entry_lines l WHERE l.entry_id = ${businessEntries.id}
        AND l.rta_status IN (${sql.join(rtaFilter.map((v) => sql`${v}`), sql`, `)}))`);
    }
    if (from && !booked) conds.push(gte(businessEntries.businessDate, from));
    if (to && !booked) conds.push(lte(businessEntries.businessDate, to));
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
        // Sheet view only.
        rmId: businessEntries.rmId,
        platform: businessEntries.platform,
        transactionType: businessEntries.transactionType,
        businessType: businessEntries.businessType,
        associateName: businessEntries.associateName,
        chequeNo: businessEntries.chequeNo,
        chequeDate: businessEntries.chequeDate,
        notes: businessEntries.notes,
        lineCount: sql<number>`(SELECT count(*)::int FROM business_entry_lines l WHERE l.entry_id = ${businessEntries.id})`,
        // Each line's type and amount, for the Schemes column (businessEntryPhysical).
        // On the per-transaction list an RTA filter shows only the lines that match it.
        lines: sql<{ t: string; a: string; s?: string | null; f?: string | null; r?: string | null; n?: string | null }[] | null>`(SELECT json_agg(json_build_object('t', COALESCE(NULLIF(l.type_label, ''), l.txn_type), 'a', l.amount, 's', l.scheme_name, 'f', l.from_scheme_name, 'r', l.rta_status, 'n', l.rta_note) ORDER BY l.sort_order)
          FROM business_entry_lines l WHERE l.entry_id = ${businessEntries.id}${detail && rtaFilter.length ? sql` AND l.rta_status IN (${sql.join(rtaFilter.map((v) => sql`${v}`), sql`, `)})` : sql``})`,
        rta: sql<Record<string, number> | null>`(SELECT json_object_agg(x.s, x.n) FROM (
          SELECT l.rta_status AS s, count(*)::int AS n FROM business_entry_lines l
           WHERE l.entry_id = ${businessEntries.id} GROUP BY l.rta_status) x)`,
      })
      .from(businessEntries)
      .leftJoin(users, eq(users.id, businessEntries.rmId))
      .leftJoin(investors, eq(investors.id, businessEntries.investorId))
      .where(and(...conds))
      .orderBy(desc(businessEntries.businessDate), desc(businessEntries.createdAt), desc(businessEntries.id))
      .limit(limit)
      .offset((page - 1) * limit);
    const extraValues = await loadBusinessEntryExtra(tx, rows.map((r) => r.id), isSheet ? [] : extraCols.map((c) => c.key), await visibleClientSql(tx, session, "i"));

    const kpiRes = await tx.execute(sql`
      SELECT
        COUNT(*)::int AS entries,
        COALESCE(SUM(total_amount) FILTER (WHERE business_date >= ${fyStartISO()}::date), 0)::numeric AS fy_gross,
        COALESCE(SUM(total_amount) FILTER (WHERE date_trunc('month', business_date) = date_trunc('month', current_date)), 0)::numeric AS mtd_gross
      FROM business_entries
      WHERE tenant_id = ${session.tenantId}::uuid AND status NOT IN ('cancelled','rejected')${seesAll ? sql`` : sql` AND rm_id = ${session.userId}::uuid`}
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
    const productLabels = await loadProductLabels(tx);
    // The firm's own names (and added types) in the Product condition too.
    const withNames = { ...advancedOptions, product_type: Object.entries(productLabels).map(([value, label]) => ({ value, label })) };
    const total = isSheet
      ? (await tx.select({ n: sql<number>`count(*)::int` }).from(businessEntries).where(and(...conds)))[0]?.n ?? 0
      : rows.length;
    const sheet = isSheet ? await entrySheet(tx, session, rows, productLabels, flags ?? {}) : null;
    return { rows, total, sheet, rms: rmRes.rows as any[], advancedOptions: withNames, productLabels, extraValues };
  });

  const rmOptions = rms.map((r) => ({ value: String(r.id), label: r.name ?? "—" }));

  const viewClass = (on: boolean) => `inline-flex size-7 items-center justify-center rounded-md transition-colors ${on ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`;

  return (
    <div className={`space-y-6 ${isSheet ? "" : "max-w-6xl"}`}>
      <PageHeaderCard title={<><Briefcase className="size-6 text-muted-foreground" /> Business Entries</>} actions={<><div className="flex items-center gap-2 flex-wrap">
          <Link href="/dashboard/business-entries/dashboard" className="btn-secondary text-sm inline-flex items-center gap-1.5">
            <LayoutDashboard className="size-4" /> Dashboard
          </Link>
          {detail && (
            <Link href="/dashboard/business-entries/clients" className="btn-secondary text-sm inline-flex items-center gap-1.5">
              <Users className="size-4" /> Client-wise
            </Link>
          )}
          <Link href="/dashboard/business-entries/liquid" className="btn-secondary text-sm inline-flex items-center gap-1.5">
            <Droplets className="size-4" /> Liquid report
          </Link>
          <ExportButton module="business-entries" />
          <Link href="/dashboard/business-entries/new" className="btn-primary text-sm inline-flex items-center gap-1.5">
            <Plus className="size-4" /> New entry
          </Link>
        </div></>} />

      {detail && (
        <div className="dash-seg" role="group" aria-label="Business date">
          <Link href={dateHref(sp, null)} aria-current={!from && !to ? "page" : undefined}>All dates</Link>
          {datePresets(indiaToday()).map((p) => (
            <Link key={p.key} href={dateHref(sp, p)} aria-current={from === p.from && to === p.to ? "page" : undefined}>{p.label}</Link>
          ))}
        </div>
      )}

      {booked && (
        <p className="text-xs text-muted-foreground">
          Entries behind the dashboard figure, {formatDate(booked.period.from)} – {formatDate(booked.period.to)} ·{" "}
          <Link href="/dashboard/business-entries" className="text-primary hover:underline">Clear</Link>
        </p>
      )}

      {/* In Sheet view this covers the whole window, filters and view switch still at hand. */}
      <SheetPage sheet={isSheet}>
      <CompactFilterBar
        totalCount={total}
        rightSlot={
          <div className="flex items-center gap-2">
            {canSheet && (
              <div className="hidden gap-0.5 rounded-lg border border-border bg-secondary/40 p-0.5 md:inline-flex" role="group" aria-label="Layout">
                <Link href={viewHref(sp, false)} aria-current={!isSheet ? "page" : undefined} title="List" className={viewClass(!isSheet)}>
                  <List className="size-4" aria-hidden />
                  <span className="sr-only">List</span>
                </Link>
                <Link href={viewHref(sp, true)} aria-current={isSheet ? "page" : undefined} title="Sheet" className={viewClass(isSheet)}>
                  <Sheet className="size-4" aria-hidden />
                  <span className="sr-only">Sheet</span>
                </Link>
              </div>
            )}
            <AdvancedFilterButton subject="business_entry" fieldOptions={advancedOptions} />
            {!isSheet && <ColumnManager dialog moduleKey="business-entries" columns={columnDefs} extraFields={extraOptions} prefs={colPrefs} />}
            <CustomViews viewsKey="views:business-entries" />
          </div>
        }
        filters={[
          { type: "search", key: "q", placeholder: "Search by client or AMC…" },
          ...(detail ? [dateRangeFilter("bd", "Business date")] : []),
          { type: "multi", key: "status", label: "Status", options: offeredStatuses(BUSINESS_ENTRY_STATUSES, flags?.[ENTRY_STATUS_FLAG] === true).map((s) => ({ value: s, label: ENTRY_STATUS_LABEL[s] })) },
          { type: "multi", key: "productType", label: "Product", options: Object.entries(productLabels).map(([value, label]) => ({ value, label })) },
          ...(rmOptions.length && !detail ? [{ type: "multi" as const, key: "rm", label: "RM", options: rmOptions }] : []),
          { type: "multi", key: "rta", label: "RTA", options: RTA_LINE_STATUSES.map((s) => ({ value: s, label: RTA_STATUS_LABEL[s] })) },
        ]}
      />

      {sheet && (rows.length > 0 || page > 1) ? (
        <SheetFill>
          <SheetGrid module="entries" {...sheet} pageKey={sheetPageKey(sp)} today={indiaToday()} viewer={session.userId} below={total > SHEET_PAGE_SIZE ? 56 : 0} />
          <Pager page={page} totalPages={Math.ceil(total / SHEET_PAGE_SIZE)} total={total} pageSize={SHEET_PAGE_SIZE} />
        </SheetFill>
      ) : rows.length === 0 ? (
        <div className="card-surface p-12 text-center text-sm text-muted-foreground">
          <Briefcase className="size-8 mx-auto text-muted-foreground/40" />
          <div className="mt-2 font-medium">No business entries yet.</div>
          <Link href="/dashboard/business-entries/new" className="text-brand-cyan hover:underline mt-2 inline-block">
            Log your first closing →
          </Link>
        </div>
      ) : (
        <div className="card-surface">
          <BusinessEntriesTable rows={rows.map((r) => ({ ...r, extra: extraValues[r.id] })) as any} colOrder={colOrder} extraCols={extraCols} productLabels={productLabels} rmOptions={rmOptions} showLines={showLines} showSchemes={detail} hideRm={detail} />
        </div>
      )}
      </SheetPage>
    </div>
  );
}

/** The same filters as a list or as a sheet. */
function viewHref(sp: Record<string, string | undefined>, sheet: boolean): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (v && k !== "view" && k !== "page") q.set(k, v);
  if (sheet) q.set("view", "sheet");
  return `/dashboard/business-entries${q.size ? `?${q}` : ""}`;
}

/** The list's other filters, with this business-date range (null = all dates). */
function dateHref(sp: Record<string, string | undefined>, p: { from: string; to: string } | null): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (v && !["from", "to", "bd_from", "bd_to", "page"].includes(k)) q.set(k, v);
  if (p) { q.set("bd_from", p.from); q.set("bd_to", p.to); }
  return `/dashboard/business-entries${q.size ? `?${q}` : ""}`;
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "cyan" }) {
  return (
    <div className={`card-surface p-4 ${tone === "cyan" ? "bg-brand-cyan-light/30" : ""}`}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-bold mt-1 tabular-nums">{value}</div>
    </div>
  );
}
