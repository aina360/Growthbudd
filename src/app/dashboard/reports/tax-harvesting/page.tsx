import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Tax-harvesting report — which clients have unrealised long-term equity gains
 * that can be booked tax-free within this year's ₹1.25L LTCG exemption, AND
 * which clients sit on unrealised losses worth booking to offset gains. A
 * year-end (Jan-Mar) worklist that adds real, measurable value: harvesting the
 * exemption every year saves each eligible client up to ₹15,625 of tax.
 *
 * The engine FIFO-matches lots so only genuinely long-term units count, and
 * subtracts LTCG already realised this FY from each client's remaining exemption.
 *
 * Rows follow the viewer's client access + the RM / Branch filter
 * (components/reports/worklist/scope.ts). Every client in scope is scanned, so
 * the KPIs are totals; only the on-screen lists stop at LIST_LIMIT.
 */

import Link from "next/link";
import { Sprout, IndianRupee, Users, PiggyBank, CalendarClock, TrendingDown } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { users } from "@/db/schema";
import { formatINR } from "@/lib/utils";
import { scanTaxHarvest, type HarvestRow, type HarvestScan } from "@/lib/tax/harvesting";
import { currentFyStartYear } from "@/lib/tax/realized-gains";
import { LIST_LIMIT } from "@/lib/reports/access";
import { HarvestTaskButton } from "@/components/finance/HarvestActions";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { legacySeesAll, openWorklist } from "@/components/reports/worklist/scope";
import { WorklistFilterBar } from "@/components/reports/worklist/WorklistFilterBar";
import { WorklistTable, type WorklistColumn, type WorklistRow } from "@/components/reports/worklist/WorklistTable";
import { countLabel } from "@/components/reports/worklist/sort";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;

/** Plain-text redemption plan: book gain from the biggest LT holdings until the
 *  harvestable amount is covered. The MFD confirms exact units from the CAS. */
function buildPlan(r: HarvestRow): string {
  let remaining = r.harvestable;
  const lines: string[] = [];
  for (const h of r.holdings) {
    if (remaining <= 1) break;
    const book = Math.min(h.longTermGain, remaining);
    lines.push(`• Book ~₹${Math.round(book).toLocaleString("en-IN")} gain from ${h.schemeName ?? "scheme"}, then re-buy`);
    remaining -= book;
  }
  return lines.join("\n") || "• Redeem long-term equity units up to the exemption, then re-buy.";
}

const GAIN_COLUMNS: WorklistColumn[] = [
  { key: "client", label: "Client" },
  { key: "holdings", label: "Top long-term holdings", sortable: false },
  { key: "rm", label: "RM" },
  { key: "ltGain", label: "LT gain", align: "right" },
  { key: "used", label: "Used this FY", align: "right" },
  { key: "harvest", label: "Harvest now", align: "right" },
  { key: "taxSaved", label: "Tax saved", align: "right" },
  { key: "action", label: "Action", align: "right", sortable: false },
];

const GAIN_EXPORT = [
  { key: "client", label: "Client" },
  { key: "rm", label: "RM" },
  { key: "holdings", label: "Top long-term holdings" },
  { key: "ltGain", label: "LT gain" },
  { key: "used", label: "LTCG used this FY" },
  { key: "harvest", label: "Harvest now" },
  { key: "taxSaved", label: "Tax saved" },
];

const LOSS_COLUMNS: WorklistColumn[] = [
  { key: "client", label: "Client" },
  { key: "holdings", label: "Losing holdings", sortable: false },
  { key: "rm", label: "RM" },
  { key: "st", label: "ST loss", align: "right" },
  { key: "lt", label: "LT loss", align: "right" },
];

const LOSS_EXPORT = [
  { key: "client", label: "Client" },
  { key: "rm", label: "RM" },
  { key: "holdings", label: "Losing holdings" },
  { key: "st", label: "ST loss" },
  { key: "lt", label: "LT loss" },
];

export default async function TaxHarvestingPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await requireSession();
  requireAny(session.roles, ["reports.business", "reports.team", "investor.view.all", "investor.view.assigned"], session.permissions);
  const sp = await searchParams;

  const data = await withTenant(session.tenantId, async (tx) => {
    const wl = await openWorklist(tx, session, sp, { seesAll: legacySeesAll(session) });
    const where = wl.inv("i.id");
    // In a savepoint: a scan that fails says why on the page, not a bare
    // "Something went wrong".
    let problem: string | null = null;
    const scan = await tx
      .transaction((sp2) => scanTaxHarvest(sp2, { tenantId: session.tenantId, where }))
      .catch((e: unknown): HarvestScan => {
        console.error(`[tax-harvesting] scan failed for tenant ${session.tenantId}:`, e);
        // drizzle wraps the database's own reason as `cause` under "Failed query: <sql>".
        const cause = e instanceof Error && e.cause instanceof Error ? e.cause.message : null;
        problem = (cause ?? (e instanceof Error ? e.message : String(e))).slice(0, 300);
        return { gains: [], losses: [], fyStartYear: currentFyStartYear() };
      });
    const rmRows = await tx.select({ id: users.id, name: users.name }).from(users);
    return { scan, problem: problem as string | null, rmMap: new Map(rmRows.map((r) => [r.id, r.name])), wl, options: await wl.filterOptions() };
  });

  const { gains, losses, fyStartYear } = data.scan;
  const totalHarvestable = gains.reduce((s, r) => s + r.harvestable, 0);
  const totalTaxSaved = gains.reduce((s, r) => s + r.taxSaved, 0);
  const totalLoss = losses.reduce((s, r) => s + r.totalLoss, 0);
  const gainsShown = gains.slice(0, LIST_LIMIT);
  const lossesShown = losses.slice(0, LIST_LIMIT);
  const rmName = (id: string | null) => (id ? data.rmMap.get(id) ?? null : null);

  // Days remaining to 31 March of the current FY (the harvest deadline).
  const fyEnd = new Date(Date.UTC(fyStartYear + 1, 2, 31));
  const today = new Date();
  const daysLeft = Math.max(0, Math.ceil((fyEnd.getTime() - today.getTime()) / 86_400_000));
  const fyLabel = `FY ${fyStartYear}-${String(fyStartYear + 1).slice(-2)}`;

  const gainRows: WorklistRow[] = gainsShown.map((r) => ({
    id: r.investorId,
    sort: {
      client: r.investorName,
      rm: rmName(r.rmId),
      ltGain: r.longTermGain,
      used: r.realizedLtcgThisFy,
      harvest: r.harvestable,
      taxSaved: r.taxSaved,
    },
    cells: {
      client: (
        <Link href={`/dashboard/investors/${r.investorId}`} className="font-medium hover:underline">
          {r.investorName}
        </Link>
      ),
      holdings: (
        <div className="flex flex-wrap gap-1 max-w-md">
          {r.holdings.slice(0, 3).map((h, i) => (
            <span key={i} className="chip bg-secondary text-2xs">
              {h.schemeName} · {formatINR(Math.round(h.longTermGain))}
            </span>
          ))}
        </div>
      ),
      rm: <span className="text-xs text-muted-foreground">{rmName(r.rmId) ?? "—"}</span>,
      ltGain: formatINR(Math.round(r.longTermGain)),
      used: (
        <span className="text-muted-foreground" title="LTCG already realised this FY — eats into the exemption">
          {r.realizedLtcgThisFy > 0 ? formatINR(Math.round(r.realizedLtcgThisFy)) : "—"}
        </span>
      ),
      harvest: <span className="font-semibold text-success">{formatINR(Math.round(r.harvestable))}</span>,
      taxSaved: <span className="font-semibold text-success">{formatINR(Math.round(r.taxSaved))}</span>,
      action: (
        <HarvestTaskButton investorId={r.investorId} investorName={r.investorName} harvestable={r.harvestable} taxSaved={r.taxSaved} plan={buildPlan(r)} />
      ),
    },
  }));
  const gainExport = gainsShown.map((r) => ({
    client: r.investorName,
    rm: rmName(r.rmId),
    holdings: r.holdings
      .slice(0, 3)
      .map((h) => h.schemeName)
      .filter(Boolean)
      .join("; "),
    ltGain: Math.round(r.longTermGain),
    used: Math.round(r.realizedLtcgThisFy),
    harvest: Math.round(r.harvestable),
    taxSaved: Math.round(r.taxSaved),
  }));

  const lossRows: WorklistRow[] = lossesShown.map((r) => ({
    id: r.investorId,
    sort: { client: r.investorName, rm: rmName(r.rmId), st: r.stLoss, lt: r.ltLoss },
    cells: {
      client: (
        <Link href={`/dashboard/investors/${r.investorId}`} className="font-medium hover:underline">
          {r.investorName}
        </Link>
      ),
      holdings: (
        <div className="flex flex-wrap gap-1 max-w-md">
          {r.holdings.slice(0, 3).map((h, i) => (
            <span key={i} className="chip bg-destructive/10 text-destructive text-2xs">
              {h.schemeName} · −{formatINR(Math.round(h.loss))}
            </span>
          ))}
        </div>
      ),
      rm: <span className="text-xs text-muted-foreground">{rmName(r.rmId) ?? "—"}</span>,
      st: <span className="text-destructive">{r.stLoss > 0 ? `−${formatINR(Math.round(r.stLoss))}` : "—"}</span>,
      lt: <span className="text-destructive">{r.ltLoss > 0 ? `−${formatINR(Math.round(r.ltLoss))}` : "—"}</span>,
    },
  }));
  const lossExport = lossesShown.map((r) => ({
    client: r.investorName,
    rm: rmName(r.rmId),
    holdings: r.holdings
      .slice(0, 3)
      .map((h) => h.schemeName)
      .filter(Boolean)
      .join("; "),
    st: Math.round(r.stLoss),
    lt: Math.round(r.ltLoss),
  }));

  // No figures at all on a failed scan: zeros would read as "nothing to harvest".
  if (data.problem) {
    return (
      <div className="space-y-6 max-w-7xl">
        <PageHeaderCard title={<><Sprout className="size-6 text-success" /> Tax-harvesting opportunities</>} />
        <div className="card-surface border-destructive/30 bg-destructive/5 p-4 text-sm">
          <div className="font-medium">This report could not be worked out.</div>
          <div className="mt-1 text-xs text-muted-foreground">{data.problem}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-7xl">
      <PageHeaderCard
        title={<><Sprout className="size-6 text-success" /> Tax-harvesting opportunities</>}
        actions={<ReportExportButtons rows={gainExport} columns={GAIN_EXPORT} filename="tax-harvesting-gains" />}
      />

      <WorklistFilterBar reportKey="tax-harvesting" reportTitle="Tax-harvesting opportunities" options={data.options} rmId={data.wl.filters.rmId} branchId={data.wl.filters.branchId} />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat icon={Users} label="Clients with an opportunity" value={String(gains.length)} />
        <Stat icon={IndianRupee} label="Total harvestable gain" value={totalHarvestable > 0 ? formatINR(totalHarvestable) : "—"} tone="success" />
        <Stat icon={PiggyBank} label="Est. tax saved" value={totalTaxSaved > 0 ? formatINR(Math.round(totalTaxSaved)) : "—"} tone="success" />
        <Stat
          icon={CalendarClock}
          label="Days to 31 March"
          value={String(daysLeft)}
          tone={daysLeft <= 45 ? "warning" : undefined}
          sub={daysLeft <= 45 ? "deadline approaching" : fyLabel}
        />
      </div>

      {/* ── Gains to harvest ─────────────────────────────────────────────── */}
      <div className="card-surface overflow-hidden">
        {gains.length > 0 && (
          <div className="px-4 py-2.5 border-b text-xs text-muted-foreground">{countLabel(gainsShown.length, gains.length, "client")}</div>
        )}
        <WorklistTable
          columns={GAIN_COLUMNS}
          rows={gainRows}
          empty={
            <div className="p-12 text-center text-sm text-muted-foreground">
              <Sprout className="size-8 mx-auto text-muted-foreground/50" />
              <div className="mt-2 font-medium">No harvestable long-term gains right now.</div>
              <p className="mt-2 text-xs max-w-md mx-auto">
                Opportunities appear once clients hold equity funds for over a year with an unrealised
                gain. Make sure transactions are imported with AMFI scheme codes so gains can be priced.
              </p>
            </div>
          }
        />
      </div>

      {/* ── Loss harvesting ──────────────────────────────────────────────── */}
      {losses.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="section-title flex items-center gap-2">
              <TrendingDown className="size-4 text-destructive" /> Losses worth booking
            </h2>
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-xs text-muted-foreground">
                {countLabel(lossesShown.length, losses.length, "client")} · {formatINR(Math.round(totalLoss))} unrealised loss to offset gains
              </span>
              <ReportExportButtons rows={lossExport} columns={LOSS_EXPORT} filename="tax-harvesting-losses" />
            </div>
          </div>
          <div className="card-surface overflow-hidden">
            <WorklistTable columns={LOSS_COLUMNS} rows={lossRows} />
          </div>
          <p className="text-2xs text-muted-foreground">
            Booking a loss sets it off against realised capital gains this year (short-term losses offset both
            ST &amp; LT gains; long-term losses offset only LT gains), and unused losses carry forward 8 years.
            Re-buy after the loss is booked to keep the client&apos;s allocation intact.
          </p>
        </div>
      )}

      <p className="text-2xs text-muted-foreground italic">
        Estimate for planning only — FIFO cost basis from imported transactions, excludes exit load / STT and
        pre-1-Feb-2018 grandfathering. Confirm exact figures from the client&apos;s CAS before transacting.
      </p>
    </div>
  );
}

function Stat({ icon: Icon, label, value, tone, sub }: { icon: typeof Users; label: string; value: string; tone?: "success" | "warning"; sub?: string }) {
  return (
    <div className="kpi-card">
      <div className="flex items-center justify-between">
        <span className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground">{label}</span>
        <Icon className="size-3.5 text-muted-foreground" />
      </div>
      <div className={`text-2xl font-bold mt-1 tabular-nums ${tone === "success" ? "text-success" : tone === "warning" ? "text-warning" : "text-foreground"}`}>
        {value}
      </div>
      {sub && <div className="text-2xs text-muted-foreground mt-0.5">{sub}</div>}
    </div>
  );
}
