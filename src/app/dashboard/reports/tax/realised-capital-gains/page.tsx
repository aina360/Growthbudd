/**
 * Realised Capital Gain — firm-wide, per client, for one FY.
 *
 * The number an MFD is asked for from January to July: who booked gains, how
 * much was short-term vs long-term, and how much long-term gain is actually
 * taxable after the ₹1.25 L exemption. Each row opens the client's full FIFO
 * statement (the per-redemption working) for the same FY.
 *
 * Who it covers: period-pages/tax-access.ts (firm or own book, then RM /
 * Branch narrowing).
 */

import { Users, TrendingUp, Landmark, Receipt } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { formatINR } from "@/lib/utils";
import { loadFirmTxGroups, realisedByClient, fyChoices, parseFy, fyLabel } from "@/lib/tax/firm-gains";
import { TaxReportShell, Stat, signedINR } from "@/components/reports/TaxReportShell";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { openTaxReport } from "@/components/reports/period-pages/tax-access";

export const dynamic = "force-dynamic";

const COLS: ReportColumn[] = [
  { key: "client", label: "Client", link: { base: "/dashboard/investors/", idKey: "__id" } },
  { key: "pan", label: "PAN" },
  { key: "sells", label: "Redemptions", format: "number" },
  { key: "proceeds", label: "Sale proceeds", format: "inr" },
  { key: "cost", label: "Cost", format: "inr" },
  { key: "stcg", label: "STCG", format: "inr" },
  { key: "ltcg", label: "LTCG", format: "inr" },
  { key: "ltcg_taxable", label: "LTCG taxable", format: "inr" },
  { key: "total_gain", label: "Total gain", format: "inr" },
  { key: "statement", label: "Statement", link: { base: "/dashboard/investors/", idKey: "__fifo" } },
];
const EXPORT_COLS = COLS.filter((c) => c.key !== "statement").map((c) => ({ key: c.key, label: c.label }));

export default async function RealisedCapitalGainsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  requireAny(session.roles, ["reports.business", "reports.team", "investor.view.all", "investor.view.assigned"], session.permissions);
  const sp = await searchParams;
  const fy = parseFy(sp.fy);
  const fys = fyChoices();

  const { rows, access } = await withTenant(session.tenantId, async (tx) => {
    const access = await openTaxReport(tx, session, sp);
    const groups = await loadFirmTxGroups(tx, { tenantId: session.tenantId, ...access.load });
    return { rows: realisedByClient(groups, fy), access };
  });
  const seesAll = access.seesAll;

  const t = rows.reduce(
    (a, r) => ({ stcg: a.stcg + r.stcg, ltcg: a.ltcg + r.ltcg, taxable: a.taxable + r.ltcgTaxable, proceeds: a.proceeds + r.proceeds }),
    { stcg: 0, ltcg: 0, taxable: 0, proceeds: 0 }
  );

  const tableRows = rows.map((r) => ({
    __id: r.investorId,
    __fifo: `${r.investorId}/capital-gains?fy=${fy}`,
    client: r.name, pan: r.pan ?? "", sells: r.sells, proceeds: r.proceeds, cost: r.cost,
    stcg: r.stcg, ltcg: r.ltcg, ltcg_taxable: r.ltcgTaxable, total_gain: r.total,
    statement: "View FIFO working",
  }));

  return (
    <TaxReportShell
      active="realised"
      fy={fy}
      fys={fys}
      access={access}
      title={`Realised capital gains — ${fyLabel(fy)}`}
      subtitle="Gains and losses booked on redemptions, switches and SWPs settled in this financial year."
      right={<ReportExportButtons rows={tableRows} columns={EXPORT_COLS} filename={`realised-capital-gains-${fy}`} />}
    >
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat icon={Users} label="Clients with redemptions" value={String(rows.length)} />
        <Stat icon={TrendingUp} label="Short-term gain" value={signedINR(t.stcg, formatINR)} tone={t.stcg >= 0 ? undefined : "bad"} />
        <Stat icon={Landmark} label="Long-term gain" value={signedINR(t.ltcg, formatINR)} tone={t.ltcg >= 0 ? undefined : "bad"} />
        <Stat icon={Receipt} label="LTCG taxable (after ₹1.25 L each)" value={formatINR(t.taxable)} tone={t.taxable > 0 ? "bad" : "good"} />
      </div>

      <div className="card-surface">
        <ReportTable
          columns={COLS}
          rows={tableRows}
          emptyTitle={`No redemptions settled in ${fyLabel(fy)}${seesAll ? "" : " in your book"}`}
          emptyDescription="Try another financial year."
        />
        {rows.length > 0 && (
          <div className="px-4 py-2.5 border-t text-xs text-muted-foreground tabular-nums">
            Total · {rows.length} client{rows.length === 1 ? "" : "s"} · Proceeds {formatINR(t.proceeds)} · STCG {signedINR(t.stcg, formatINR)} · LTCG{" "}
            {signedINR(t.ltcg, formatINR)} · LTCG taxable {formatINR(t.taxable)}
          </div>
        )}
      </div>
    </TaxReportShell>
  );
}
