/**
 * Notional (unrealised) Capital Gain — what each client would book if they
 * redeemed today, priced at the latest AMFI NAV, split long/short-term by lot
 * age. The LTCG headroom column is the actionable bit: long-term equity gain
 * that still fits inside this year's ₹1.25 L exemption (see Tax-harvesting).
 *
 * Who it covers: period-pages/tax-access.ts (firm or own book, then RM /
 * Branch narrowing).
 */

import { Users, Wallet, TrendingUp, Sprout } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { formatINR } from "@/lib/utils";
import { loadFirmTxGroups, loadPrices, notionalByClient, fyChoices, parseFy, fyLabel } from "@/lib/tax/firm-gains";
import { TaxReportShell, Stat, signedINR } from "@/components/reports/TaxReportShell";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { openTaxReport } from "@/components/reports/period-pages/tax-access";

export const dynamic = "force-dynamic";

const COLS: ReportColumn[] = [
  { key: "client", label: "Client", link: { base: "/dashboard/investors/", idKey: "__id" } },
  { key: "pan", label: "PAN" },
  { key: "lots", label: "Open lots", format: "number" },
  { key: "unpriced_lots", label: "Unpriced lots", format: "number" },
  { key: "invested", label: "Cost of open lots", format: "inr" },
  { key: "current_value", label: "Current value", format: "inr" },
  { key: "unrealised_lt", label: "Unrealised LT", format: "inr" },
  { key: "unrealised_st", label: "Unrealised ST", format: "inr" },
  { key: "unrealised_total", label: "Unrealised total", format: "inr" },
  { key: "ltcg_headroom", label: "LTCG headroom", format: "inr" },
];
const EXPORT_COLS = COLS.map((c) => ({ key: c.key, label: c.label }));

export default async function NotionalCapitalGainsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  requireAny(session.roles, ["reports.business", "reports.team", "investor.view.all", "investor.view.assigned"], session.permissions);
  const sp = await searchParams;
  const fy = parseFy(sp.fy);
  const fys = fyChoices();

  const { rows, navCount, access } = await withTenant(session.tenantId, async (tx) => {
    const access = await openTaxReport(tx, session, sp);
    const groups = await loadFirmTxGroups(tx, { tenantId: session.tenantId, ...access.load });
    const amfi = await loadPrices(tx, groups, session.tenantId);
    return { rows: notionalByClient(groups, amfi, fy), navCount: amfi.nav.size, access };
  });
  const seesAll = access.seesAll;

  const t = rows.reduce(
    (a, r) => ({ invested: a.invested + r.invested, current: a.current + r.current, lt: a.lt + r.unrealisedLt, st: a.st + r.unrealisedSt, head: a.head + r.ltcgHeadroom, unpriced: a.unpriced + r.unpriced }),
    { invested: 0, current: 0, lt: 0, st: 0, head: 0, unpriced: 0 }
  );

  const tableRows = rows.map((r) => ({
    __id: r.investorId,
    client: r.name, pan: r.pan ?? "", lots: r.lots, unpriced_lots: r.unpriced, invested: r.invested, current_value: r.current,
    unrealised_lt: r.unrealisedLt, unrealised_st: r.unrealisedSt, unrealised_total: r.unrealised, ltcg_headroom: r.ltcgHeadroom,
  }));

  return (
    <TaxReportShell
      active="notional"
      fy={fy}
      fys={fys}
      access={access}
      title="Notional capital gains — as of today"
      subtitle={`Open FIFO lots priced at the latest NAV. Headroom uses LTCG already realised in ${fyLabel(fy)}.`}
      right={<ReportExportButtons rows={tableRows} columns={EXPORT_COLS} filename={`notional-capital-gains-${fy}`} />}
    >
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat icon={Users} label="Clients with open lots" value={String(rows.length)} />
        <Stat icon={Wallet} label="Current value (priced)" value={formatINR(t.current)} />
        <Stat icon={TrendingUp} label="Unrealised gain (LT + ST)" value={signedINR(t.lt + t.st, formatINR)} tone={t.lt + t.st >= 0 ? "good" : "bad"} />
        <Stat icon={Sprout} label="LTCG headroom this FY" value={formatINR(t.head)} tone="good" />
      </div>

      {(t.unpriced > 0 || navCount === 0) && (
        <div className="rounded-lg border border-warning/50 bg-warning/5 px-4 py-2.5 text-xs text-warning">
          {navCount === 0
            ? "No NAVs are loaded yet — values show cost only until the AMFI NAV feed runs."
            : `${t.unpriced} lot${t.unpriced === 1 ? "" : "s"} could not be priced (no NAV found by scheme code or name) and are excluded from current value and gain.`}
        </div>
      )}

      <div className="card-surface">
        <ReportTable columns={COLS} rows={tableRows} emptyTitle={`No open holdings found${seesAll ? "" : " in your book"}`} emptyDescription="" />
      </div>
    </TaxReportShell>
  );
}
