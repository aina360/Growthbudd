import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ExportButton } from "@/components/export/ExportButton";
import Link from "next/link";
import { and, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { TrendingUp, AlertTriangle, CheckCircle2, Calendar, ShieldAlert, Plus, FileSpreadsheet } from "lucide-react";
import { withTenant } from "@/db/client";
import { sips, investors, mandates, users } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap, can } from "@/lib/auth/rbac";
import { formatINR, formatDate } from "@/lib/utils";
import { summaryHeadline, summaryNotes } from "@/lib/rta/sip-register-summary";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { dateRangeCond, dateRangeFilter } from "@/lib/filters/date-range";
import { CustomViews } from "@/components/common/CustomViews";
import { ColumnManager } from "@/components/common/ColumnManager";
import { Pager } from "@/components/common/Pager";
import { rowsPerPage } from "@/lib/list-rows/server";
import { ModuleTabs, SIP_TABS } from "@/components/common/ModuleTabs";
import { sipNextDue, indiaToday } from "@/lib/sips/next-due";
import { clientWhere, sipMonthlySql, textList, type MetricScope } from "@/lib/metrics";
import { loadSipReconciliation, reconciliationNotes, type SipReconciliation } from "@/lib/metrics/sip-reconcile";
import { loadTenantLicense } from "@/lib/auth/license";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import { readColumnPrefs } from "@/lib/list-columns/server";
import { EXTRA_PREFIX, orderKeys } from "@/lib/list-columns/prefs";
import { allowedSipExtraKeys, loadSipExtra, sipExtraOptions } from "@/lib/list-columns/sip-fields";
import { visibleClientExists, visibleClientSql } from "@/lib/transactions/client-scope";
import { AdvancedFilterButton } from "@/components/filter/AdvancedFilterButton";
import { ADVANCED_FILTER_PARAM, decodeAdvancedFilter } from "@/lib/filter/url-ast";
import { astExistsCondition } from "@/lib/filter/embed";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";
import { SIP_BOOK_REJECTIONS_FLAG, loadBookRejections, type BookRejection } from "@/lib/sip-rejections/book";
import { SipBookRejections } from "@/components/sips/SipBookRejections";

const SIPS_COLUMNS = [
  { key: "investor", label: "Investor", required: true },
  { key: "folio", label: "Folio", defaultHidden: true },
  { key: "scheme", label: "AMC / Scheme" },
  { key: "amount", label: "Amount" },
  { key: "frequency", label: "Frequency" },
  { key: "start", label: "Start date", defaultHidden: true },
  { key: "end", label: "End date", defaultHidden: true },
  { key: "next_due", label: "Next due" },
  { key: "mandate", label: "Mandate", defaultHidden: true },
  { key: "status", label: "Status" },
  { key: "rm", label: "RM" },
  { key: "remarks", label: "Remarks", defaultHidden: true },
];

/** Spec § Module 10 — visual palette */
const STATUS_TONE: Record<string, string> = {
  active: "bg-emerald-50 text-emerald-700",
  paused: "bg-amber-50 text-amber-700",
  stopped: "bg-rose-50 text-rose-700",
  rejected: "bg-rose-50 text-rose-700",
  completed: "bg-blue-50 text-blue-700",
  pending: "bg-amber-50 text-amber-700",
  expired: "bg-brand-cyan-light/50 text-brand-cyan-deep",
};

const STATUS_LABEL: Record<string, string> = {
  active: "Active",
  paused: "Paused",
  stopped: "Stopped",
  rejected: "Rejected",
  completed: "Completed",
  pending: "Pending",
  expired: "Completed", // legacy → display as Completed per spec
};

const FREQ_LABEL: Record<string, string> = {
  monthly: "Monthly",
  quarterly: "Quarterly",
  weekly: "Weekly",
  fortnightly: "Fortnightly",
  yearly: "Yearly",
};

export const dynamic = "force-dynamic";

export default async function SipsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireSession();
  // SIPs are transaction data — require the view cap (the page had no gate) and
  // scope non-managers to their own book.
  requireCap(session.roles, "transactions.view", session.permissions);
  const seesAll = can(session.roles, "investor.view.all", session.permissions) || can(session.roles, "reports.business", session.permissions);
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const statusFilterRaw = (sp.status ?? "").split(",").filter(Boolean);
  const freqFilter = (sp.frequency ?? "").split(",").filter(Boolean);
  const PAGE_SIZE = await rowsPerPage("sips", 50);
  const page = Math.max(1, parseInt(sp.page ?? "1", 10) || 1);

  // Map status to cover both completed and expired (defense against mismatch)
  const statusFilter: string[] = [];
  for (const s of statusFilterRaw) {
    if (s === "completed" || s === "expired") {
      statusFilter.push("completed", "expired");
    } else {
      statusFilter.push(s);
    }
  }

  const today = indiaToday();

  // The dashboard's SIP book card sends its filters (components/dashboards/
  // system/links.ts sipsHref): the client spine — rm, branch, segment,
  // category, fam, tag, src — applied through the SIP's client exactly as
  // lib/metrics clientWhere counts the book, and amc (sips.amc_name). They
  // narrow the totals AND the rows, so "Monthly SIP book" is the card's figure
  // and the row count is its SIP count. The own-book slice still applies.
  const csvParam = (k: string) => (sp[k] ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  const bookScope: MetricScope = {
    tenantId: session.tenantId,
    rmIds: csvParam("rm"),
    branchIds: csvParam("branch"),
    segments: csvParam("segment"),
    categories: csvParam("category"),
    familyIds: csvParam("fam"),
    tags: csvParam("tag"),
    leadSources: csvParam("src"),
    amcs: csvParam("amc"),
  };
  const amcs = bookScope.amcs ?? [];

  // Column choices: the saved order and the fields this person added. Personal
  // data (PAN, email, mobile) is offered only when the licence allows it.
  const colPrefs = await readColumnPrefs("sips");
  const license = await loadTenantLicense(session.tenantId, session.roles);
  const systematicSheet = license.featureFlags?.systematicSheet === true;
  const systematicRecon = license.featureFlags?.systematicRecon === true;
  const showRejections = license.featureFlags?.[SIP_BOOK_REJECTIONS_FLAG] === true;
  const extraOptions = sipExtraOptions((f) => isFieldAllowed(license, "investor", f));
  const extraAllowed = allowedSipExtraKeys(extraOptions);
  const extraKeys = colPrefs.extra.filter((k) => extraAllowed.has(k));

  const data = await withTenant(session.tenantId, async (tx) => {
    // Own-book slice for non-managers: SIPs they own OR for a client they manage.
    const statsScope = seesAll
      ? sql``
      : sql` AND (s.rm_id = ${session.userId}::uuid OR i.rm_id = ${session.userId}::uuid)`;
    // The SIP book is defined once (lib/metrics/sip.ts): active SIPs of live
    // clients, converted to a monthly figure — the same number as the
    // dashboard's SIP book card and the sum of the clients' "Monthly SIP".
    const stats = await tx.execute(sql`
      SELECT
        COUNT(*) FILTER (WHERE s.status = 'active')::int AS active_sips,
        COALESCE(SUM(${sipMonthlySql("s")}) FILTER (WHERE s.status = 'active'), 0) AS active_amount,
        COUNT(*) FILTER (WHERE s.status = 'active' AND s.created_at >= date_trunc('month', now()))::int AS added_mtd,
        COUNT(*) FILTER (WHERE s.status IN ('stopped', 'rejected', 'completed', 'expired'))::int AS stopped_all,
        COUNT(*) FILTER (WHERE s.status IN ('stopped', 'rejected') AND s.updated_at >= date_trunc('month', now()))::int AS lost_mtd,
        COUNT(*) FILTER (WHERE s.status = 'active' AND s.end_date IS NOT NULL
          AND s.end_date >= current_date
          AND s.end_date <= current_date + interval '90 days')::int AS expiring_soon
      FROM sips s JOIN investors i ON i.id = s.investor_id
      WHERE s.tenant_id = ${session.tenantId}::uuid
        AND ${clientWhere(bookScope, "i")}${amcs.length ? sql` AND s.amc_name IN (${textList(amcs)})` : sql``}${statsScope}
        AND ${await visibleClientSql(tx, session, "i")}
    `);
    const s = stats.rows[0] as any;

    const conds: any[] = [eq(sips.tenantId, session.tenantId)];
    // Live clients only — the same clients the SIP book total is taken over
    // (not deleted, not merged away, not closed), so the rows add up to it —
    // narrowed by the dashboard's client filters (bookScope above).
    conds.push(sql`(${clientWhere(bookScope, "investors")})`);
    // amc — the dashboard's AMC filter, on the SIP itself.
    if (amcs.length) conds.push(inArray(sips.amcName, amcs));
    if (!seesAll) conds.push(or(eq(sips.rmId, session.userId), eq(investors.rmId, session.userId))!);
    // Viewer scope: a SIP is visible only when its client is (only narrows).
    conds.push(await visibleClientSql(tx, session, "investors"));
    if (q) {
      conds.push(
        or(
          ilike(sips.schemeName, `%${q}%`),
          ilike(sips.amcName, `%${q}%`),
          ilike(sips.folioNumber, `%${q}%`),
          ilike(investors.name, `%${q}%`)
        )!
      );
    }
    if (statusFilter.length) conds.push(inArray(sips.status, statusFilter as any));
    // reg=ended — SIPs whose registrar register says they ended (a label the
    // import records; lib/rta/sip-registrar-status), whatever their status here.
    if (sp.reg === "ended") conds.push(sql`${sips.remarks} ~ '^(CAMS|KFintech|Registrar): '`);
    if (freqFilter.length) conds.push(inArray(sips.frequency, freqFilter as any));
    const dr = dateRangeCond(sp, "created", "sips.created_at");
    if (dr) conds.push(dr);
    // end_from / end_to — the dashboard's Expiries card: SIPs whose end date
    // falls in a 30-day bucket (lib/metrics/compliance.ts getExpiryPipeline).
    const endDr = dateRangeCond(sp, "end", "sips.end_date");
    if (endDr) conds.push(endDr);
    // The Zoho-style "Advanced filter" popover (AdvancedFilterButton) — any
    // number of catalog-field conditions, AND/OR'd together.
    const advancedFilter = decodeAdvancedFilter(sp[ADVANCED_FILTER_PARAM]);
    if (advancedFilter) conds.push(astExistsCondition(advancedFilter, "sip", sips.id));
    const where = conds.length ? and(...conds) : undefined;

    // Advanced filter pick-lists over the SIPs this viewer may see (own-book
    // slice + client visibility), not narrowed by the filters applied.
    const advancedOptions = await loadAdvancedFilterOptions(
      tx, "sip", "sips",
      sql`sips.tenant_id = ${session.tenantId}::uuid${seesAll ? sql`` : sql` AND (sips.rm_id = ${session.userId}::uuid OR sips.investor_id IN (SELECT investors.id FROM investors WHERE investors.rm_id = ${session.userId}::uuid))`} AND ${await visibleClientExists(tx, session, sql.raw("sips.investor_id"))}`,
    );

    const rowsQuery = tx
      .select({
        s: sips,
        investorName: investors.name,
        investorRmId: investors.rmId,
        mandateRef: mandates.mandateRefNo,
        mandateStatus: mandates.status,
        rmName: users.name,
      })
      .from(sips)
      .leftJoin(investors, eq(investors.id, sips.investorId))
      .leftJoin(mandates, eq(mandates.id, sips.mandateId))
      .leftJoin(users, eq(users.id, sips.rmId));
    const rows = await rowsQuery
      .where(where as any)
      .orderBy(desc(sips.updatedAt))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);

    // True count of the filtered set (drives the pager + accurate header count).
    const cnt = await tx
      .select({ c: sql<number>`count(*)::int` })
      .from(sips)
      .leftJoin(investors, eq(investors.id, sips.investorId))
      .where(where as any);

    // Values of the fields added as columns, for the rows on this page only.
    const extraValues = await loadSipExtra(tx, rows.map((r) => r.s.id), extraKeys, extraAllowed);

    // The book against the registrar's own SIP debits — firm-wide viewers only, and never fatal.
    let recon: SipReconciliation | null = null;
    if (seesAll) {
      await tx.execute(sql`SAVEPOINT sip_recon`);
      try {
        recon = await loadSipReconciliation(tx, session.tenantId);
        await tx.execute(sql`RELEASE SAVEPOINT sip_recon`);
      } catch (err) {
        await tx.execute(sql`ROLLBACK TO SAVEPOINT sip_recon`);
        console.error("[sips] reconciliation failed", session.tenantId, err);
      }
    }

    // Bounced instalments beside the book (flag sipBookRejections), for the clients this viewer sees.
    const rejections: BookRejection[] = showRejections
      ? await loadBookRejections(tx, session.tenantId, sql`${await visibleClientSql(tx, session, "i")}${seesAll ? sql`` : sql` AND i.rm_id = ${session.userId}::uuid`}`)
      : [];

    return {
      recon,
      rejections,
      extraValues,
      activeSips: Number(s.active_sips),
      activeAmount: Number(s.active_amount),
      addedMtd: Number(s.added_mtd),
      lostMtd: Number(s.lost_mtd),
      stoppedAll: Number(s.stopped_all),
      expiringSoon: Number(s.expiring_soon),
      rows,
      filteredTotal: Number(cnt[0]?.c ?? 0),
      advancedOptions,
    };
  });

  // Columns in this person's order: the built-in ones, then the fields they
  // added; their saved sequence decides and the investor stays first.
  const colOrder = orderKeys(
    [...SIPS_COLUMNS.map((c) => c.key), ...extraKeys.map((k) => EXTRA_PREFIX + k)],
    colPrefs.order,
    ["investor"],
    [],
  );
  // The latest bounce of each SIP in the list.
  const rejectionOf = new Map<string, BookRejection>();
  for (const r of data.rejections) if (r.sipId && !rejectionOf.has(r.sipId)) rejectionOf.set(r.sipId, r);
  const extraLabel = (k: string) => extraOptions.find((o) => o.key === k.slice(EXTRA_PREFIX.length))?.label ?? k.slice(EXTRA_PREFIX.length);
  const lastKey = colOrder[colOrder.length - 1];
  // The first column keeps the table's left gutter, the last its right one.
  const edge = (k: string) => (k === colOrder[0] && k !== "investor" ? " pl-4" : "") + (k === lastKey ? " pr-4" : "");

  return (
    <div className="space-y-6 max-w-7xl">
      <PageHeaderCard title={<><TrendingUp className="size-6 text-muted-foreground" /> SIP Book</>} actions={<><div className="flex items-center gap-2 flex-wrap">
          {can(session.roles, "transactions.execute", session.permissions) && (
            <Link href="/dashboard/sips/new" className="btn-primary text-sm inline-flex items-center gap-1.5">
              <Plus className="size-4" /> Add SIP
            </Link>
          )}
          <Link href="/dashboard/sips/new-watch" className="btn-secondary text-sm inline-flex items-center gap-1.5">
            <ShieldAlert className="size-4" /> SIP payment watch
          </Link>
          {systematicSheet && (
            <Link href="/dashboard/reports/systematic-sheet" className="btn-secondary text-sm inline-flex items-center gap-1.5">
              <FileSpreadsheet className="size-4" /> Monthly SIP / STP / SWP sheet
            </Link>
          )}
          {systematicRecon && (
            <Link href="/dashboard/reports/systematic-recon" className="btn-secondary text-sm inline-flex items-center gap-1.5">
              <FileSpreadsheet className="size-4" /> SIP / STP / SWP reconciliation
            </Link>
          )}
          <ExportButton module="sips" />
        </div></>} />

      <ModuleTabs tabs={SIP_TABS} />

      {/* Neutral ink throughout: these are counts, not statuses. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat icon={CheckCircle2} label="Active SIPs" value={data.activeSips.toLocaleString("en-IN")} />
        <Stat
          icon={TrendingUp}
          label="Monthly SIP book"
          value={formatINR(data.activeAmount)}
          hint="What the active SIPs bring in each month. Weekly, fortnightly, quarterly and yearly SIPs are converted to a monthly amount."
        />
        <Stat icon={Plus} label="Added this month" value={data.addedMtd.toLocaleString("en-IN")} hint="Active SIPs added since the 1st of this month." />
        <Stat icon={AlertTriangle} label="Stopped this month" value={data.lostMtd.toLocaleString("en-IN")} hint="SIPs stopped or rejected since the 1st of this month." />
        <Stat icon={AlertTriangle} label="Stopped SIPs" value={data.stoppedAll.toLocaleString("en-IN")} hint="Every SIP the registrar shows as stopped, terminated, rejected or ended. They are not in the Active SIPs count or the Monthly SIP book." />
        <Stat icon={Calendar} label="Expiring (90 days)" value={data.expiringSoon.toLocaleString("en-IN")} hint="Active SIPs whose end date falls in the next 90 days." />
      </div>

      {showRejections && <SipBookRejections rows={data.rejections} />}

      {data.recon && <SipReconCard recon={data.recon} book={data.activeAmount} today={today} />}

      <CompactFilterBar
        totalCount={data.filteredTotal}
        filters={[
          { type: "search", key: "q", placeholder: "Search by scheme, AMC, folio, investor…" },
          {
            type: "multi",
            key: "status",
            label: "Status",
            options: [
              { value: "active", label: "Active" },
              { value: "paused", label: "Paused" },
              { value: "stopped", label: "Stopped" },
              { value: "rejected", label: "Rejected" },
              { value: "completed", label: "Completed" },
              { value: "pending", label: "Pending" },
              { value: "expired", label: "Expired" },
            ],
          },
          {
            type: "multi",
            key: "frequency",
            label: "Frequency",
            options: [
              { value: "monthly", label: "Monthly" },
              { value: "quarterly", label: "Quarterly" },
              { value: "weekly", label: "Weekly" },
              { value: "fortnightly", label: "Fortnightly" },
              { value: "yearly", label: "Yearly" },
            ],
          },
          dateRangeFilter("created", "Started"),
        ]}
        rightSlot={
          <div className="flex items-center gap-2">
            <AdvancedFilterButton subject="sip" fieldOptions={data.advancedOptions} />
            <ColumnManager moduleKey="sips" columns={SIPS_COLUMNS} extraFields={extraOptions} prefs={colPrefs} pinFirst={["investor"]} />
            <CustomViews
              viewsKey="views:sips"
              presets={[
                { id: "active", name: "Active SIPs", params: "status=active" },
                { id: "stopped", name: "Stopped / Rejected", params: "status=stopped,rejected" },
                { id: "ended", name: "Ended (with reason)", params: "status=stopped,rejected,completed" },
                { id: "registrar-ended", name: "Registrar says ended", params: "reg=ended" },
                { id: "monthly", name: "Monthly SIPs", params: "frequency=monthly&status=active" },
                { id: "paused", name: "Paused", params: "status=paused" },
              ]}
            />
          </div>
        }
      />

      <div className="card-surface">
        {data.rows.length === 0 ? (
          <div className="p-12 text-center text-sm text-muted-foreground">
            <TrendingUp className="size-8 mx-auto text-muted-foreground/50" />
            <div className="mt-2 font-medium">No SIPs yet.</div>
            <p className="mt-2 text-xs max-w-md mx-auto">
              SIPs flow in from AMC feeds (CAMS / KFintech) once registered. Imports populate from Excel too.
            </p>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="w-full text-sm" data-table="sips">
              <thead className="text-xs text-muted-foreground border-b sticky top-0 z-10 bg-card">
                <tr>
                  {colOrder.map((k) => {
                    switch (k) {
                      case "investor": return <th key={k} data-col="investor" className="text-left px-4 py-2 font-medium">Investor</th>;
                      case "folio": return <th key={k} data-col="folio" className={`text-left py-2 font-medium${edge(k)}`}>Folio</th>;
                      case "scheme": return <th key={k} data-col="scheme" className={`text-left py-2 font-medium${edge(k)}`}>AMC / Scheme</th>;
                      case "amount": return <th key={k} data-col="amount" className={`text-right py-2 font-medium${edge(k)}`}>Amount</th>;
                      case "frequency": return <th key={k} data-col="frequency" className={`text-left py-2 font-medium${edge(k)}`}>Frequency</th>;
                      case "start": return <th key={k} data-col="start" className={`text-left py-2 font-medium${edge(k)}`}>Start</th>;
                      case "end": return <th key={k} data-col="end" className={`text-left py-2 font-medium${edge(k)}`}>End</th>;
                      case "next_due": return <th key={k} data-col="next_due" className={`text-left py-2 font-medium${edge(k)}`}>Next due</th>;
                      case "mandate": return <th key={k} data-col="mandate" className={`text-left py-2 font-medium${edge(k)}`}>Mandate</th>;
                      case "status": return <th key={k} data-col="status" className={`text-left py-2 font-medium${edge(k)}`}>Status</th>;
                      case "rm": return <th key={k} data-col="rm" className={`text-left py-2 font-medium${edge(k)}`}>RM</th>;
                      case "remarks": return <th key={k} data-col="remarks" className={`text-left py-2 font-medium${edge(k)}`}>Remarks</th>;
                      default:
                        return k.startsWith(EXTRA_PREFIX) ? (
                          <th key={k} data-col={k} className={`text-left py-2 font-medium whitespace-nowrap pr-4${edge(k)}`}>{extraLabel(k)}</th>
                        ) : null;
                    }
                  })}
                </tr>
              </thead>
              <tbody>
                {data.rows.map(({ s: sip, investorName, mandateRef, mandateStatus, rmName }) => {
                  // Never a past date for an active SIP: the stored next date is
                  // not rolled forward, so derive the next debit (lib/sips/next-due).
                  const due = sipNextDue(sip, today);
                  const cellFor = (k: string) => {
                    switch (k) {
                      case "investor":
                        return (
                    <td key={k} data-col="investor" className="px-4 py-3 whitespace-nowrap">
                      {investorName ? (
                        <Link href={`/dashboard/investors/${sip.investorId}`} className="hover:underline">
                          {investorName}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                        );
                      case "folio":
                        return (
                    <td key={k} data-col="folio" className={`py-3 text-xs font-mono text-muted-foreground whitespace-nowrap${edge(k)}`}>
                      {sip.folioNumber ?? "—"}
                    </td>
                        );
                      case "scheme":
                        return (
                    <td key={k} data-col="scheme" className={`py-3 max-w-[220px]${edge(k)}`}>
                      <div className="text-sm truncate">{sip.schemeName ?? sip.schemeCode ?? "—"}</div>
                      <div className="text-xs text-muted-foreground truncate">{sip.amcName ?? sip.amcCode ?? "—"}</div>
                    </td>
                        );
                      case "amount":
                        return <td key={k} data-col="amount" className={`py-3 text-right tabular-nums${edge(k)}`}>{formatINR(Number(sip.amount))}</td>;
                      case "frequency":
                        return (
                    <td key={k} data-col="frequency" className={`py-3 text-xs${edge(k)}`}>
                      {FREQ_LABEL[sip.frequency] ?? sip.frequency}
                      {sip.sipDate && <span className="text-muted-foreground"> · day {sip.sipDate}</span>}
                    </td>
                        );
                      case "start":
                        return (
                    <td key={k} data-col="start" className={`py-3 text-xs text-muted-foreground tabular-nums${edge(k)}`}>
                      {sip.startDate ? formatDate(sip.startDate) : "—"}
                    </td>
                        );
                      case "end":
                        return (
                    <td key={k} data-col="end" className={`py-3 text-xs text-muted-foreground tabular-nums${edge(k)}`}>
                      {sip.endDate ? formatDate(sip.endDate) : "—"}
                    </td>
                        );
                      case "next_due":
                        return (
                    <td key={k} data-col="next_due" className={`py-3 text-xs tabular-nums${edge(k)}`}>
                      {due.date ? (
                        formatDate(due.date)
                      ) : due.ended ? (
                        <span className="text-muted-foreground" title={sip.endDate ? `End date ${formatDate(sip.endDate)}` : undefined}>
                          Past end date
                        </span>
                      ) : (
                        <span className="text-muted-foreground" title="No SIP day or debit date on record">—</span>
                      )}
                    </td>
                        );
                      case "mandate":
                        return (
                    <td key={k} data-col="mandate" className={`py-3 text-xs${edge(k)}`}>
                      {mandateRef ? (
                        <div>
                          <div className="font-mono text-muted-foreground truncate max-w-[100px]">{mandateRef}</div>
                          <span
                            className={`text-2xs ${mandateStatus === "active" ? "text-emerald-600" : "text-rose-600"
                              }`}
                          >
                            {mandateStatus ?? "—"}
                          </span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                        );
                      case "status":
                        return (
                    <td key={k} data-col="status" className={`py-3 max-w-[220px]${edge(k)}`}>
                      <span className={`chip ${STATUS_TONE[sip.status] ?? ""}`}>
                        {STATUS_LABEL[sip.status] ?? sip.status}
                      </span>
                      {/* What the registrar's register says ("KFintech: Terminated by
                          Investor") — a label, shown even on a SIP still active here
                          (amber then: the registrar disagrees). lib/rta/sip-registrar-status. */}
                      {sip.remarks && (sip.status !== "active" || /^(CAMS|KFintech|Registrar): /.test(sip.remarks)) && (
                        <div
                          className={`text-2xs mt-1 truncate ${sip.status === "active" ? "text-amber-700" : "text-muted-foreground"}`}
                          title={sip.remarks}
                        >
                          {sip.remarks.split(" · ").slice(0, 2).join(" · ")}
                        </div>
                      )}
                      {rejectionOf.has(sip.id) && (
                        <div className="text-2xs mt-1 truncate text-rose-700" title={rejectionOf.get(sip.id)!.reason ?? undefined}>
                          Rejected {formatDate(new Date(`${rejectionOf.get(sip.id)!.date}T00:00:00`))}
                        </div>
                      )}
                    </td>
                        );
                      case "rm":
                        return <td key={k} data-col="rm" className={`py-3 text-xs${edge(k)}`}>{rmName ?? "—"}</td>;
                      case "remarks":
                        return (
                    <td key={k} data-col="remarks" className={`py-3 text-xs text-muted-foreground max-w-[160px] truncate${edge(k)}`}>
                      {sip.remarks ?? "—"}
                    </td>
                        );
                      default: {
                        if (!k.startsWith(EXTRA_PREFIX)) return null;
                        const v = data.extraValues[sip.id]?.[k.slice(EXTRA_PREFIX.length)];
                        return (
                          <td key={k} data-col={k} className={`py-3 pr-4 text-xs whitespace-nowrap${v ? "" : " text-muted-foreground"}${edge(k)}`}>
                            {v ?? "—"}
                          </td>
                        );
                      }
                    }
                  };
                  return (
                  <tr key={sip.id} className="border-b last:border-0 hover:bg-secondary/40">
                    {colOrder.map(cellFor)}
                  </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="px-4 pb-3">
              <Pager
                page={page}
                totalPages={Math.ceil(data.filteredTotal / PAGE_SIZE)}
                total={data.filteredTotal}
                pageSize={PAGE_SIZE}
                rows={{ list: "sips", fallback: 50 }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  icon: Icon,
}: {
  label: string;
  value: string;
  /** What the number counts, on hover. */
  hint?: string;
  icon?: any;
}) {
  return (
    <div className="card-surface p-4" title={hint}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        {Icon && <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
      </div>
      <div className="text-2xl font-bold mt-1 tabular-nums text-foreground">{value}</div>
    </div>
  );
}

/** How the book compares with what the registrar actually debited, and why they can differ. */
function SipReconCard({ recon, book, today }: { recon: SipReconciliation; book: number; today: string }) {
  const notes = reconciliationNotes(recon, today);
  const regLine = recon.registers
    .map((g) => `${g.source === "cams" ? "CAMS" : "KFintech"}: ${g.lastImportedAt ? `last SIP register imported ${formatDate(g.lastImportedAt)}` : "no SIP register imported yet"}`)
    .join(" · ");
  return (
    <div className="card-surface p-4 space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">Check against the registrar</h2>
        <span className="text-xs text-muted-foreground">{regLine}</span>
      </div>
      <p className="text-sm text-muted-foreground">
        The SIP book comes only from the registrar&apos;s SIP registration report (CAMS WBR49, KFintech MFSD243) — not from the
        folio or transaction files that build AUM. In the last 45 days the registrar debited{" "}
        <span className="text-foreground font-medium">{recon.debited.sips.toLocaleString("en-IN")} monthly SIPs</span> worth{" "}
        <span className="text-foreground font-medium">{formatINR(recon.debited.amount)}</span>; the book holds{" "}
        <span className="text-foreground font-medium">{formatINR(book)}</span> a month.
      </p>
      {recon.registers.filter((g) => g.summary).map((g) => (
        <div key={g.source} className="rounded-md bg-secondary/70 p-3 space-y-1">
          <p className="text-sm font-medium">
            {g.source === "cams" ? "CAMS" : "KFintech"} register{g.fileName ? ` · ${g.fileName}` : ""}
          </p>
          <p className="text-sm">{summaryHeadline(g.summary!)}</p>
          {summaryNotes(g.summary!).length > 0 && (
            <ul className="text-sm list-disc pl-5 space-y-1 text-muted-foreground">
              {summaryNotes(g.summary!).map((n) => <li key={n}>{n}</li>)}
            </ul>
          )}
        </div>
      ))}
      {notes.length > 0 ? (
        <ul className="text-sm list-disc pl-5 space-y-1">
          {notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">The book and the registrar&apos;s debits agree.</p>
      )}
    </div>
  );
}
