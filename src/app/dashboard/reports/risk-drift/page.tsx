import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Risk-Drift Radar — clients whose ACTUAL portfolio equity allocation has
 * drifted outside the target band implied by their signed risk profile.
 * Compliance-flavoured intelligence: suitability drift is what an inspector
 * asks about, and what a good MFD fixes before they do. Each drifted row has a
 * one-click "Rebalance task" that lands on the client's RM.
 * Methodology lives in src/lib/reports/risk-drift.ts.
 *
 * Rows follow the viewer's client access + the RM / Branch filter
 * (components/reports/worklist/scope.ts).
 */

import Link from "next/link";
import { Radar, Scale, TrendingUp, TrendingDown, Users } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { users } from "@/db/schema";
import { formatINR } from "@/lib/utils";
import { LIST_LIMIT } from "@/lib/reports/access";
import { CreateRebalanceTaskButton } from "@/components/reports/CreateRebalanceTaskButton";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import { legacySeesAll, openWorklist } from "@/components/reports/worklist/scope";
import { WorklistFilterBar } from "@/components/reports/worklist/WorklistFilterBar";
import { WorklistTable, type WorklistColumn, type WorklistRow } from "@/components/reports/worklist/WorklistTable";
import {
  computeRiskDrift,
  riskProfileChipClasses,
  RISK_PROFILE_LABELS,
  type RiskDriftRow,
} from "@/lib/reports/risk-drift";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;

const COLUMNS: WorklistColumn[] = [
  { key: "client", label: "Client" },
  { key: "profile", label: "Risk profile" },
  { key: "band", label: "Target band" },
  { key: "equity", label: "Actual equity", align: "right" },
  { key: "drift", label: "Drift", align: "right" },
  { key: "rm", label: "RM" },
  { key: "aum", label: "AUM", align: "right" },
  { key: "action", label: "Action", align: "right", sortable: false },
];

const EXPORT_COLUMNS = [
  { key: "client", label: "Client" },
  { key: "profile", label: "Risk profile" },
  { key: "band", label: "Target equity band" },
  { key: "equity", label: "Actual equity %" },
  { key: "direction", label: "Direction" },
  { key: "drift", label: "Drift (pts)" },
  { key: "rm", label: "RM" },
  { key: "aum", label: "AUM" },
];

const DIRECTION_LABEL = { too_aggressive: "Too aggressive", too_conservative: "Too conservative" } as const;

export default async function RiskDriftPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await requireSession();
  requireAny(session.roles, ["reports.business", "reports.team", "investor.view.all", "investor.view.assigned"], session.permissions);
  const sp = await searchParams;

  const data = await withTenant(session.tenantId, async (tx) => {
    const wl = await openWorklist(tx, session, sp, { seesAll: legacySeesAll(session) });
    const { rows, summary, capped } = await computeRiskDrift(tx, session.tenantId, { where: wl.inv("i.id"), limit: LIST_LIMIT });
    const rmRows = await tx.select({ id: users.id, name: users.name }).from(users);
    const rmMap = new Map(rmRows.map((r) => [r.id, r.name]));
    return { rows, summary, capped, rmMap, wl, options: await wl.filterOptions() };
  });

  const drifted = data.rows.filter((r) => r.driftPts > 0);
  const rmName = (id: string | null) => (id ? data.rmMap.get(id) ?? null : null);
  const signedDrift = (r: RiskDriftRow) => (r.direction === "too_aggressive" ? r.driftPts : -r.driftPts);

  const tableRows: WorklistRow[] = drifted.map((r) => {
    const bandLabel = `${r.band.min}–${r.band.max}%`;
    return {
      id: r.investorId,
      sort: {
        client: r.name,
        profile: RISK_PROFILE_LABELS[r.riskProfile],
        band: r.band.min,
        equity: r.equityPct,
        drift: r.driftPts,
        rm: rmName(r.rmId),
        aum: r.aum,
      },
      cells: {
        client: (
          <>
            <Link href={`/dashboard/investors/${r.investorId}`} className="font-medium hover:underline">
              {r.name}
            </Link>
            <div className="text-2xs text-muted-foreground">
              {r.direction === "too_aggressive" ? "More equity than the profile allows" : "Less equity than the profile targets"}
            </div>
          </>
        ),
        profile: <span className={`chip border ${riskProfileChipClasses(r.riskProfile)}`}>{RISK_PROFILE_LABELS[r.riskProfile]}</span>,
        band: <span className="text-xs tabular-nums text-muted-foreground">{bandLabel} equity</span>,
        equity: <span className={`font-semibold ${equityTone(r)}`}>{r.equityPct.toFixed(1)}%</span>,
        drift: (
          <span className={r.driftPts > 15 ? "text-destructive font-semibold" : "text-warning font-medium"}>
            {r.direction === "too_aggressive" ? "+" : "−"}
            {r.driftPts.toFixed(1)} pts
          </span>
        ),
        rm: <span className="text-xs text-muted-foreground">{rmName(r.rmId) ?? "—"}</span>,
        aum: r.aum > 0 ? formatINR(r.aum) : "—",
        action: (
          <CreateRebalanceTaskButton investorId={r.investorId} investorName={r.name} equityPct={r.equityPct} bandLabel={bandLabel} rmId={r.rmId} />
        ),
      },
    };
  });

  const exportRows = drifted.map((r) => ({
    client: r.name,
    profile: RISK_PROFILE_LABELS[r.riskProfile],
    band: `${r.band.min}–${r.band.max}%`,
    equity: r.equityPct,
    direction: r.direction ? DIRECTION_LABEL[r.direction] : "",
    drift: signedDrift(r),
    rm: rmName(r.rmId),
    aum: r.aum,
  }));

  const directionRows = [
    { direction: "Too aggressive", clients: data.summary.tooAggressive },
    { direction: "Too conservative", clients: data.summary.tooConservative },
    { direction: "Within band", clients: data.summary.checked - data.summary.drifted },
  ];

  return (
    <div className="space-y-6 max-w-7xl">
      <PageHeaderCard
        title={<><Radar className="size-6 text-warning" /> Risk-drift radar</>}
        actions={<ReportExportButtons rows={exportRows} columns={EXPORT_COLUMNS} filename="risk-drift" />}
      />

      <WorklistFilterBar reportKey="risk-drift" reportTitle="Risk-drift radar" options={data.options} rmId={data.wl.filters.rmId} branchId={data.wl.filters.branchId} />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat icon={Users} label="Clients checked" value={String(data.summary.checked)} />
        <Stat icon={Scale} label="Drifted" value={String(data.summary.drifted)} tone={data.summary.drifted > 0 ? "warning" : undefined} />
        <Stat icon={TrendingUp} label="Too aggressive" value={String(data.summary.tooAggressive)} tone={data.summary.tooAggressive > 0 ? "danger" : undefined} />
        <Stat icon={TrendingDown} label="Too conservative" value={String(data.summary.tooConservative)} tone={data.summary.tooConservative > 0 ? "warning" : undefined} />
      </div>

      {data.summary.checked > 0 && <ReportRowsChart rows={directionRows} x="direction" series={[{ key: "clients", label: "Clients" }]} type="bar" />}

      <div className="card-surface overflow-hidden">
        <WorklistTable
          columns={COLUMNS}
          rows={tableRows}
          empty={
            <div className="p-12 text-center text-sm text-muted-foreground">
              <Radar className="size-8 mx-auto text-muted-foreground/50" />
              <div className="mt-2 font-medium">No drift detected — or import holdings first (RTA File Imports).</div>
              <p className="mt-2 text-xs max-w-md mx-auto">
                This radar compares each client&apos;s actual equity allocation (from imported folio
                holdings) against the target band implied by their signed risk profile. Clients need
                both a risk profile and folio AUM to be checked.
              </p>
            </div>
          }
        />
      </div>

      {data.capped && (
        <p className="text-sm text-muted-foreground">
          Only the {LIST_LIMIT.toLocaleString("en-IN")} largest clients by AUM were checked. Narrow the filters to check the rest.
        </p>
      )}

      <p className="text-2xs text-muted-foreground italic">
        Methodology: schemes are classified equity / debt / hybrid from the imported category (name
        fallback); hybrid counts as 65% equity. Target bands — Conservative 0&ndash;30%, Moderate
        30&ndash;60%, Aggressive 55&ndash;85%, Very aggressive 70&ndash;100% equity. Clients with a signed
        risk profile and imported holdings are checked, largest first, up to {LIST_LIMIT.toLocaleString("en-IN")}.
      </p>
    </div>
  );
}

/** Amber for moderate drift, red when the allocation is way outside the band. */
function equityTone(r: RiskDriftRow): string {
  if (r.driftPts <= 0) return "text-foreground";
  return r.driftPts > 15 ? "text-destructive" : "text-warning";
}

function Stat({ icon: Icon, label, value, tone }: { icon: typeof Users; label: string; value: string; tone?: "danger" | "warning" }) {
  return (
    <div className="kpi-card">
      <div className="flex items-center justify-between">
        <span className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground">{label}</span>
        <Icon className="size-3.5 text-muted-foreground" />
      </div>
      <div className={`text-2xl font-bold mt-1 tabular-nums ${tone === "danger" ? "text-destructive" : tone === "warning" ? "text-warning" : "text-foreground"}`}>
        {value}
      </div>
    </div>
  );
}
