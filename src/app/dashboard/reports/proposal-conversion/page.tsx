import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Proposal Conversion — proposed vs accepted vs actually invested.
 *
 * Answers the question the CRM could not before: of what we propose, how much
 * gets invested? Accepted is the client's own answer on their link (or the
 * RM's record of it); invested is matched from the RTA feed nightly
 * (lib/proposals/execution.ts). Rupees are first-year values: a year of SIPs
 * plus one-time money.
 *
 * Managers see the firm; everyone else the proposals they prepared — the same
 * rule as the proposal pages. The report filters only narrow that: Period is
 * the sent date (India time), RM / Branch follow the person who prepared the
 * proposal (a proposal is their work, scope.staff). An old `?w=90` link is
 * redirected to the matching period.
 */

import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { FileSignature, CheckCircle2, IndianRupee, Clock } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap, can } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { proposalRowValues, summariseConversion, type ConversionRow } from "@/lib/proposals/conversion";
import { LIST_LIMIT, openReport, reportFilterOptions } from "@/lib/reports/access";
import { type ReportPeriodKey } from "@/lib/reports/period";
import { EmptyState } from "@/components/common/EmptyState";
import { StandardReportFilterBar } from "@/components/reports/StandardReportFilterBar";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import { ReportKpi, ReportSection } from "@/components/reports/period-pages/ui";
import { filterBarPeriod, legacyPeriodRedirect } from "@/components/reports/period-pages/period";

export const dynamic = "force-dynamic";

const BASE = "/dashboard/reports/proposal-conversion";
/** The window the page always opened on. */
const DEFAULT_PERIOD: ReportPeriodKey = "last_90";

const money = (n: number) =>
  n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1)} L` : `₹${Math.round(n).toLocaleString("en-IN")}`;
const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : "—");
const rate = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);

type SP = Record<string, string | string[] | undefined>;
type Row = ConversionRow & {
  proposal_number: string | null;
  title: string | null;
  recipient_name: string | null;
  /** The viewer may open this proposal's client / lead (the Clients / Leads list rule). */
  recipient_visible: boolean;
  investor_id: string | null;
  lead_id: string | null;
};

const RM_COLS: ReportColumn[] = [
  { key: "rm", label: "RM" },
  { key: "sent", label: "Sent", format: "number" },
  { key: "accepted", label: "Accepted", format: "number" },
  { key: "acceptRate", label: "Accepted %", format: "pct" },
  { key: "proposedValue", label: "Proposed", format: "inr" },
  { key: "acceptedValue", label: "Accepted ₹", format: "inr" },
  { key: "executedValue", label: "Invested", format: "inr" },
  { key: "investRate", label: "Invested / accepted", format: "pct" },
];
const SCHEME_COLS: ReportColumn[] = [
  { key: "scheme", label: "Scheme / product" },
  { key: "proposed", label: "Proposed", format: "number" },
  { key: "accepted", label: "Taken", format: "number" },
  { key: "takeUp", label: "Take-up", format: "pct" },
];
const LIST_COLS: ReportColumn[] = [
  { key: "number", label: "Proposal", link: { base: "/dashboard/proposals/", idKey: "__id" } },
  { key: "recipient", label: "For", link: { base: "/dashboard/", idKey: "__recipient" } },
  { key: "prepared_by", label: "Prepared by" },
  { key: "status", label: "Status" },
  { key: "sent_on", label: "Sent", format: "date" },
  { key: "proposed", label: "Proposed", format: "inr" },
  { key: "accepted", label: "Accepted ₹", format: "inr" },
  { key: "executed", label: "Invested", format: "inr" },
];
const plain = (cols: ReportColumn[]) => cols.map((c) => ({ key: c.key, label: c.label }));
const human = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export default async function ProposalConversionPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const legacy = legacyPeriodRedirect(BASE, sp, "w", DEFAULT_PERIOD);
  if (legacy) redirect(legacy);

  const session = await requireSession();
  requireCap(session.roles, "proposal.view", session.permissions);
  await assertActiveLicense(session.tenantId, session.roles);
  const seesAll = can(session.roles, "investor.view.all", session.permissions) || can(session.roles, "compliance.view", session.permissions);

  const { rows, ctx, options } = await withTenant(session.tenantId, async (tx) => {
    const ctx = await openReport(tx, session, sp, DEFAULT_PERIOD);
    const s = ctx.scope;
    const rows = (
      await tx.execute(sql`
        SELECT p.id, p.status, u.name AS prepared_by, p.products, p.accepted_items,
               p.executed_amount::numeric AS executed_amount, p.sent_at, p.accepted_at, p.executed_at,
               p.proposal_number, p.title, p.recipient_name, p.investor_id, p.lead_id,
               ((p.investor_id IS NULL OR ${s.inv("p.investor_id")}) AND (p.lead_id IS NULL OR ${s.lead("p.lead_id")})) AS recipient_visible
          FROM proposals p
          LEFT JOIN users u ON u.id = p.prepared_by_user_id
         WHERE p.tenant_id = ${session.tenantId}::uuid
           AND p.status <> 'superseded'
           AND p.sent_at IS NOT NULL
           AND ${s.inPeriod("p.sent_at")}
           AND ${s.staff("p.prepared_by_user_id")}
           ${seesAll ? sql`` : sql`AND p.prepared_by_user_id = ${session.userId}::uuid`}
         ORDER BY p.sent_at DESC
      `)
    ).rows as Row[];
    const options = await reportFilterOptions(tx, session, ctx);
    return { rows, ctx, options };
  });

  const { period, rmId, branchId } = ctx.filters;
  // Someone who sees only their own proposals has nobody to narrow to.
  const offerPeople = options.offerPeople && seesAll;
  const c = summariseConversion(rows);
  const t = c.total;

  const rmRows = c.byRm.map((r) => ({ ...r, acceptRate: rate(r.accepted, r.sent), investRate: rate(r.executedValue, r.acceptedValue) }));
  const schemeRows = c.bySchemes.map((s) => ({ ...s, takeUp: rate(s.accepted, s.proposed) }));
  const listRows = rows.slice(0, LIST_LIMIT).map((r) => {
    const v = proposalRowValues(r);
    return {
      __id: r.id,
      // A recipient the viewer could not open from the Clients / Leads list stays unnamed.
      __recipient: !r.recipient_visible ? null : r.investor_id ? `investors/${r.investor_id}` : r.lead_id ? `leads/${r.lead_id}` : null,
      number: r.proposal_number || r.title || "Proposal",
      recipient: r.recipient_visible ? (r.recipient_name ?? "—") : "Not in your book",
      prepared_by: r.prepared_by ?? "—",
      status: human(String(r.status)),
      sent_on: r.sent_at ? new Date(r.sent_at).toISOString() : null,
      proposed: v.proposed,
      accepted: v.won ? v.accepted : null,
      executed: v.executed || null,
    };
  });
  const listCapped = rows.length > LIST_LIMIT;

  return (
    <div className="space-y-6 max-w-6xl">
      <PageHeaderCard title={<><FileSignature className="size-6 text-muted-foreground" /> Proposal Conversion</>} />

      <StandardReportFilterBar
        reportKey="proposal_conversion"
        reportTitle="Proposal Conversion"
        period={filterBarPeriod(period, DEFAULT_PERIOD)}
        rm={offerPeople ? rmId : undefined}
        branch={offerPeople ? branchId : undefined}
        people={options.people}
        branches={options.branches}
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <ReportKpi label="Proposals sent" value={t.sent.toLocaleString("en-IN")} sub={money(t.proposedValue) + " proposed"} icon={FileSignature} />
        <ReportKpi label="Accepted" value={`${t.accepted} · ${pct(t.accepted, t.sent)}`} sub={money(t.acceptedValue) + " accepted"} icon={CheckCircle2} />
        <ReportKpi label="Invested" value={money(t.executedValue)} sub={`${pct(t.executedValue, t.acceptedValue)} of accepted · ${t.executed} proposals`} icon={IndianRupee} tone={t.executedValue > 0 ? "good" : undefined} />
        <ReportKpi
          label="Typical time"
          value={c.daysToAccept == null ? "—" : c.daysToAccept < 1 ? "Same day" : `${Math.round(c.daysToAccept)} days`}
          sub={c.daysToAccept == null ? "nothing accepted yet" : `to accept${c.daysToExecute != null ? `, then ${Math.round(c.daysToExecute)} d to invest` : " · none invested yet"}`}
          icon={Clock}
        />
      </div>

      {t.sent === 0 ? (
        <EmptyState title="No proposals were sent in this period" description="Pick a longer period, or another RM or branch." />
      ) : (
        <>
          <ReportSection
            title="By RM"
            action={<ReportExportButtons rows={rmRows} columns={plain(RM_COLS)} filename="proposal-conversion-by-rm" />}
          >
            <div className="space-y-4">
              <ReportRowsChart
                rows={rmRows}
                x="rm"
                series={[
                  { key: "proposedValue", label: "Proposed" },
                  { key: "acceptedValue", label: "Accepted" },
                  { key: "executedValue", label: "Invested" },
                ]}
                limit={10}
              />
              <ReportTable columns={RM_COLS} rows={rmRows} />
              <p className="text-2xs text-muted-foreground">Rupees are first-year values: a year of SIPs plus one-time money. Invested is matched nightly from the RTA feed.</p>
            </div>
          </ReportSection>

          <ReportSection
            title="Top 15 proposed schemes"
            action={<ReportExportButtons print={false} rows={schemeRows} columns={plain(SCHEME_COLS)} filename="proposal-conversion-schemes" />}
          >
            <ReportTable columns={SCHEME_COLS} rows={schemeRows} />
          </ReportSection>

          <ReportSection
            title={listCapped ? `Proposals sent — latest ${LIST_LIMIT.toLocaleString("en-IN")} of ${rows.length.toLocaleString("en-IN")}` : `Proposals sent (${rows.length})`}
            action={<ReportExportButtons print={false} rows={listRows} columns={plain(LIST_COLS)} filename="proposal-conversion-proposals" />}
          >
            <ReportTable columns={LIST_COLS} rows={listRows} />
          </ReportSection>
        </>
      )}
    </div>
  );
}
