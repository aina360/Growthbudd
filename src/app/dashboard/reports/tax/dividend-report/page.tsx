/**
 * Dividend / IDCW Report — payouts and reinvestments received per client in a
 * FY. IDCW is taxed as income at the client's slab (and TDS applies above
 * ₹5,000 a year per AMC), so this is the line they need for "Income from other
 * sources" — reinvested IDCW counts too even though no cash arrived.
 *
 * Who it covers: period-pages/tax-access.ts (firm or own book, then RM /
 * Branch narrowing).
 */

import { Users, IndianRupee, Repeat, Banknote } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { formatINR } from "@/lib/utils";
import { loadDividendsByClient, fyChoices, parseFy, fyLabel } from "@/lib/tax/firm-gains";
import { TaxReportShell, Stat } from "@/components/reports/TaxReportShell";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { openTaxReport } from "@/components/reports/period-pages/tax-access";

export const dynamic = "force-dynamic";

const COLS: ReportColumn[] = [
  { key: "client", label: "Client", link: { base: "/dashboard/investors/", idKey: "__id" } },
  { key: "pan", label: "PAN" },
  { key: "payout", label: "IDCW payout", format: "inr" },
  { key: "reinvest", label: "IDCW reinvested", format: "inr" },
  { key: "total", label: "Total IDCW", format: "inr" },
  { key: "entries", label: "Entries", format: "number" },
];
const EXPORT_COLS = COLS.map((c) => ({ key: c.key, label: c.label }));

export default async function DividendReportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  requireAny(session.roles, ["reports.business", "reports.team", "investor.view.all", "investor.view.assigned"], session.permissions);
  const sp = await searchParams;
  const fy = parseFy(sp.fy);
  const fys = fyChoices();

  const { rows, access } = await withTenant(session.tenantId, async (tx) => {
    const access = await openTaxReport(tx, session, sp);
    const rows = await loadDividendsByClient(tx, { tenantId: session.tenantId, fy, ...access.load });
    return { rows, access };
  });
  const seesAll = access.seesAll;
  const t = rows.reduce((a, r) => ({ payout: a.payout + r.payout, reinvest: a.reinvest + r.reinvest }), { payout: 0, reinvest: 0 });

  const tableRows = rows.map((r) => ({ __id: r.investorId, client: r.name, pan: r.pan ?? "", payout: r.payout, reinvest: r.reinvest, total: r.total, entries: r.entries }));

  return (
    <TaxReportShell
      active="dividend"
      fy={fy}
      fys={fys}
      access={access}
      title={`Dividend / IDCW received — ${fyLabel(fy)}`}
      subtitle="Taxed as income at the client's slab. Reinvested IDCW is income too — the units bought with it start a new lot."
      right={<ReportExportButtons rows={tableRows} columns={EXPORT_COLS} filename={`dividend-idcw-${fy}`} />}
    >
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat icon={Users} label="Clients receiving IDCW" value={String(rows.length)} />
        <Stat icon={Banknote} label="Paid out" value={formatINR(t.payout)} />
        <Stat icon={Repeat} label="Reinvested" value={formatINR(t.reinvest)} />
        <Stat icon={IndianRupee} label="Total IDCW income" value={formatINR(t.payout + t.reinvest)} tone="good" />
      </div>

      <div className="card-surface">
        <ReportTable
          columns={COLS}
          rows={tableRows}
          emptyTitle={`No IDCW recorded in ${fyLabel(fy)}${seesAll ? "" : " in your book"}`}
          emptyDescription="Growth-plan books will show nothing here — that is the expected result."
        />
      </div>
    </TaxReportShell>
  );
}
