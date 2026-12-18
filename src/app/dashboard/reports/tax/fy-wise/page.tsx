/**
 * Financial Year Wise Report — per client, the last four FYs side by side:
 * fresh money in, money out, net, and the realised gain the FIFO engine
 * attributes to that year. The FY chip picks which year leads the columns;
 * the three before it follow. A chart above sums the four years.
 *
 * Who it covers: period-pages/tax-access.ts (firm or own book, then RM /
 * Branch narrowing).
 */

import { Users, ArrowDownToLine, ArrowUpFromLine, TrendingUp } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { formatINR } from "@/lib/utils";
import { loadFirmTxGroups, fyWiseByClient, fyChoices, parseFy, fyLabel } from "@/lib/tax/firm-gains";
import { TaxReportShell, Stat, signedINR } from "@/components/reports/TaxReportShell";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import { openTaxReport } from "@/components/reports/period-pages/tax-access";

export const dynamic = "force-dynamic";

export default async function FyWisePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  requireAny(session.roles, ["reports.business", "reports.team", "investor.view.all", "investor.view.assigned"], session.permissions);
  const sp = await searchParams;
  const fy = parseFy(sp.fy);
  const fys = fyChoices();
  const cols = [fy, fy - 1, fy - 2, fy - 3];

  const { rows, access } = await withTenant(session.tenantId, async (tx) => {
    const access = await openTaxReport(tx, session, sp);
    const groups = await loadFirmTxGroups(tx, { tenantId: session.tenantId, ...access.load });
    return { rows: fyWiseByClient(groups, cols), access };
  });
  const seesAll = access.seesAll;

  const lead = rows.reduce(
    (a, r) => { const c = r.byFy[fy]; return { inflow: a.inflow + (c?.inflow ?? 0), outflow: a.outflow + (c?.outflow ?? 0), gain: a.gain + (c?.gain ?? 0) }; },
    { inflow: 0, outflow: 0, gain: 0 }
  );

  // The four years summed, oldest first — the trend chart.
  const trend = [...cols].reverse().map((y) =>
    rows.reduce(
      (a, r) => {
        const c = r.byFy[y];
        return { fy: fyLabel(y), inflow: a.inflow + (c?.inflow ?? 0), outflow: a.outflow + (c?.outflow ?? 0), net: a.net + (c?.net ?? 0), gain: a.gain + (c?.gain ?? 0) };
      },
      { fy: fyLabel(y), inflow: 0, outflow: 0, net: 0, gain: 0 }
    )
  );

  // Sortable: one Net and one Gain column per FY (in / out stay in the export).
  const tableCols: ReportColumn[] = [
    { key: "client", label: "Client", link: { base: "/dashboard/investors/", idKey: "__id" } },
    { key: "pan", label: "PAN" },
    ...cols.flatMap((y): ReportColumn[] => [
      { key: `${y}_net`, label: `${fyLabel(y)} net`, format: "inr" },
      { key: `${y}_gain`, label: `${fyLabel(y)} gain`, format: "inr" },
    ]),
  ];
  const tableRows = rows.map((r) => {
    const o: Record<string, string | number | null> = { __id: r.investorId, client: r.name, pan: r.pan ?? "" };
    for (const y of cols) {
      const c = r.byFy[y];
      o[`${y}_in`] = c?.inflow ?? 0;
      o[`${y}_out`] = c?.outflow ?? 0;
      o[`${y}_net`] = c && (c.inflow || c.outflow) ? c.net : null;
      o[`${y}_gain`] = c && c.gain ? c.gain : null;
    }
    return o;
  });
  const exportCols = [
    { key: "client", label: "Client" },
    { key: "pan", label: "PAN" },
    ...cols.flatMap((y) => [
      { key: `${y}_in`, label: `${fyLabel(y)} in` },
      { key: `${y}_out`, label: `${fyLabel(y)} out` },
      { key: `${y}_net`, label: `${fyLabel(y)} net` },
      { key: `${y}_gain`, label: `${fyLabel(y)} gain` },
    ]),
  ];

  return (
    <TaxReportShell
      active="fywise"
      fy={fy}
      fys={fys}
      access={access}
      title={`Financial year wise — ${fyLabel(cols[3])} to ${fyLabel(cols[0])}`}
      subtitle="Net = fresh money in minus money out (reinvested IDCW excluded). Gain = realised STCG + LTCG in that year."
      right={<ReportExportButtons rows={tableRows} columns={exportCols} filename={`fy-wise-${fy}`} />}
    >
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat icon={Users} label="Active clients (4 FYs)" value={String(rows.length)} />
        <Stat icon={ArrowDownToLine} label={`Inflows · ${fyLabel(fy)}`} value={formatINR(lead.inflow)} />
        <Stat icon={ArrowUpFromLine} label={`Redemptions · ${fyLabel(fy)}`} value={formatINR(lead.outflow)} />
        <Stat icon={TrendingUp} label={`Realised gain · ${fyLabel(fy)}`} value={signedINR(lead.gain, formatINR)} tone={lead.gain >= 0 ? "good" : "bad"} />
      </div>

      {rows.length > 0 && (
        <ReportRowsChart
          rows={trend}
          x="fy"
          series={[
            { key: "inflow", label: "Inflows" },
            { key: "outflow", label: "Redemptions" },
            { key: "net", label: "Net" },
            { key: "gain", label: "Realised gain" },
          ]}
        />
      )}

      <div className="card-surface">
        <ReportTable columns={tableCols} rows={tableRows} emptyTitle={`No transactions in these four financial years${seesAll ? "" : " in your book"}`} emptyDescription="" />
      </div>
    </TaxReportShell>
  );
}
