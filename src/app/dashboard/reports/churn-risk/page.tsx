import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Churn-risk report — the whole book scored by the attrition scorecard, highest
 * risk first. This is the retention worklist: which clients to call THIS week
 * before they redeem and leave. Each row shows the headline reason; the score is
 * fully explainable (see src/lib/churn/score.ts).
 *
 * Rows follow the viewer's client access + the RM / Branch filter
 * (components/reports/worklist/scope.ts). Every client in scope is scored, so
 * the KPIs are true counts; only the on-screen list is capped (LIST_LIMIT).
 */

import Link from "next/link";
import { ShieldAlert, TrendingDown, Phone, Users } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { users } from "@/db/schema";
import { formatINR } from "@/lib/utils";
import { scanChurn } from "@/lib/churn/scan";
import { churnBandClasses } from "@/lib/churn/score";
import { contactLogAttrs } from "@/lib/activities/contact-log";
import { LIST_LIMIT } from "@/lib/reports/access";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import { legacySeesAll, openWorklist } from "@/components/reports/worklist/scope";
import { WorklistFilterBar } from "@/components/reports/worklist/WorklistFilterBar";
import { WorklistTable, type WorklistColumn, type WorklistRow } from "@/components/reports/worklist/WorklistTable";
import { countLabel } from "@/components/reports/worklist/sort";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;

const COLUMNS: WorklistColumn[] = [
  { key: "client", label: "Client" },
  { key: "risk", label: "Risk", firstDir: "desc" },
  { key: "reasons", label: "Top reasons", sortable: false },
  { key: "rm", label: "RM" },
  { key: "aum", label: "AUM", align: "right" },
  { key: "action", label: "Action", align: "right", sortable: false },
];

const EXPORT_COLUMNS = [
  { key: "client", label: "Client" },
  { key: "phone", label: "Phone" },
  { key: "band", label: "Risk" },
  { key: "score", label: "Score" },
  { key: "reasons", label: "Top reasons" },
  { key: "rm", label: "RM" },
  { key: "aum", label: "AUM" },
];

export default async function ChurnRiskPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await requireSession();
  requireAny(session.roles, ["reports.business", "reports.team", "investor.view.all", "investor.view.assigned"], session.permissions);
  const sp = await searchParams;

  const data = await withTenant(session.tenantId, async (tx) => {
    const wl = await openWorklist(tx, session, sp, { seesAll: legacySeesAll(session) });
    const rows = await scanChurn(tx, { where: wl.inv("i.id") });
    const rmRows = await tx.select({ id: users.id, name: users.name }).from(users);
    const rmMap = new Map(rmRows.map((r) => [r.id, r.name]));
    return { rows, rmMap, wl, options: await wl.filterOptions() };
  });

  const high = data.rows.filter((r) => r.result.band === "high");
  const medium = data.rows.filter((r) => r.result.band === "medium");
  const low = data.rows.length - high.length - medium.length;
  const atRisk = data.rows.filter((r) => r.result.band !== "low");
  const aumAtRisk = atRisk.reduce((s, r) => s + r.aum, 0);
  const shown = atRisk.slice(0, LIST_LIMIT);
  const rmName = (id: string | null) => (id ? data.rmMap.get(id) ?? null : null);

  const tableRows: WorklistRow[] = shown.map((r) => {
    const cls = churnBandClasses(r.result.band);
    return {
      id: r.investorId,
      sort: { client: r.name, risk: r.result.score, rm: rmName(r.rmId), aum: r.aum },
      cells: {
        client: (
          <>
            <Link href={`/dashboard/investors/${r.investorId}`} className="font-medium hover:underline">
              {r.name}
            </Link>
            <div className="text-2xs text-muted-foreground">{r.phone ?? "—"}</div>
          </>
        ),
        risk: (
          <>
            <div className="flex items-center gap-2">
              <span className={`chip border ${cls.chip}`}>{cls.label}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{r.result.score}</span>
            </div>
            <div className="mt-1 h-1.5 w-24 rounded-full bg-secondary overflow-hidden">
              <div className={`h-full ${cls.bar}`} style={{ width: `${r.result.score}%` }} />
            </div>
          </>
        ),
        reasons: (
          <div className="flex flex-wrap gap-1 max-w-md">
            {r.result.factors.slice(0, 3).map((f) => (
              <span key={f.key} className="chip bg-secondary text-2xs" title={f.why}>
                {f.label}
              </span>
            ))}
          </div>
        ),
        rm: <span className="text-xs text-muted-foreground">{rmName(r.rmId) ?? "—"}</span>,
        aum: r.aum > 0 ? formatINR(r.aum) : "—",
        action: r.phone ? (
          <a {...contactLogAttrs({ type: "investor", id: r.investorId, name: r.name })} href={`tel:${r.phone}`} className="btn-secondary text-xs inline-flex">
            <Phone className="size-3.5" /> Call
          </a>
        ) : null,
      },
    };
  });

  const exportRows = shown.map((r) => ({
    client: r.name,
    phone: r.phone,
    band: churnBandClasses(r.result.band).label,
    score: r.result.score,
    reasons: r.result.factors.slice(0, 3).map((f) => f.label).join("; "),
    rm: rmName(r.rmId),
    aum: r.aum,
  }));

  const bandRows = [
    { band: "High risk", clients: high.length },
    { band: "Watch", clients: medium.length },
    { band: "Low risk", clients: low },
  ];

  return (
    <div className="space-y-6 max-w-7xl">
      <PageHeaderCard
        title={<><ShieldAlert className="size-6 text-destructive" /> Churn-risk radar</>}
        actions={<ReportExportButtons rows={exportRows} columns={EXPORT_COLUMNS} filename="churn-risk" />}
      />

      <WorklistFilterBar reportKey="churn-risk" reportTitle="Churn-risk radar" options={data.options} rmId={data.wl.filters.rmId} branchId={data.wl.filters.branchId} />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat icon={ShieldAlert} label="High risk" value={String(high.length)} tone="danger" />
        <Stat icon={TrendingDown} label="Watch" value={String(medium.length)} tone="warning" />
        <Stat icon={Users} label="Total scored" value={String(data.rows.length)} />
        <Stat icon={TrendingDown} label="AUM at risk" value={aumAtRisk > 0 ? formatINR(aumAtRisk) : "—"} tone="danger" />
      </div>

      {data.rows.length > 0 && <ReportRowsChart rows={bandRows} x="band" series={[{ key: "clients", label: "Clients" }]} type="bar" />}

      <div className="card-surface overflow-hidden">
        {atRisk.length > 0 && (
          <div className="px-4 py-2.5 border-b text-xs text-muted-foreground">
            {countLabel(shown.length, atRisk.length, "client")} at risk
          </div>
        )}
        <WorklistTable
          columns={COLUMNS}
          rows={tableRows}
          empty={
            <div className="p-12 text-center text-sm text-muted-foreground">
              <ShieldAlert className="size-8 mx-auto text-muted-foreground/50" />
              <div className="mt-2 font-medium">No clients are flagged at-risk right now.</div>
              <p className="mt-2 text-xs max-w-md mx-auto">
                As redemptions, SIP stops or long silences appear, at-risk clients will surface here. Keep
                logging contact dates so the engagement signal stays accurate.
              </p>
            </div>
          }
        />
      </div>
    </div>
  );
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
