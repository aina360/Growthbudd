import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Cross-sell opportunities report — the wallet-share worklist.
 *
 * Turns the per-client holdings matrix (investors.crossSell) into a growth
 * view: how many clients are an opportunity for each product (held elsewhere /
 * interested / not held), and which clients have the most open opportunities.
 * Work it top-down to deepen the book.
 *
 * Rows follow the viewer's client access + the RM / Branch filter
 * (components/reports/worklist/scope.ts).
 */

import Link from "next/link";
import { sql } from "drizzle-orm";
import { TrendingUp, Users } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { users } from "@/db/schema";
import { formatINR } from "@/lib/utils";
import {
  CROSS_SELL_PRODUCTS,
  crossSellOpportunities,
  crossSellStatusLabel,
  crossSellStatusTone,
} from "@/lib/investors/cross-sell";
import { LIST_LIMIT } from "@/lib/reports/access";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import { legacySeesAll, openWorklist } from "@/components/reports/worklist/scope";
import { WorklistFilterBar } from "@/components/reports/worklist/WorklistFilterBar";
import { WorklistTable, type WorklistColumn, type WorklistRow } from "@/components/reports/worklist/WorklistTable";
import { countLabel } from "@/components/reports/worklist/sort";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
type TopRow = { id: string; name: string; aum: string | number | null; rm_id: string | null; cross_sell: Record<string, string> | null; opp_count: number };

function inrCompact(n: number): string {
  if (!n || n <= 0) return "₹0";
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  if (n >= 1e3) return `₹${(n / 1e3).toFixed(1)}K`;
  return `₹${Math.round(n)}`;
}

const COLUMNS: WorklistColumn[] = [
  { key: "client", label: "Client" },
  { key: "aum", label: "AUM", align: "right" },
  { key: "rm", label: "RM" },
  { key: "opps", label: "Opportunities", firstDir: "desc" },
];

const EXPORT_COLUMNS = [
  { key: "client", label: "Client" },
  { key: "aum", label: "AUM" },
  { key: "rm", label: "RM" },
  { key: "count", label: "Open opportunities" },
  { key: "opportunities", label: "Products" },
];

export default async function CrossSellReportPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await requireSession();
  requireAny(
    session.roles,
    ["reports.business", "reports.team", "investor.view.all", "investor.view.assigned"],
    session.permissions
  );
  const sp = await searchParams;

  const data = await withTenant(
    session.tenantId,
    async (tx) => {
      const wl = await openWorklist(tx, session, sp, { seesAll: legacySeesAll(session) });
      const scope = sql` AND deleted_at IS NULL AND ${wl.inv("investors.id")}`;

      // Per-product opportunity counts + headline, in one pass.
      const productCols = CROSS_SELL_PRODUCTS.map(
        ([k]) =>
          sql`count(*) FILTER (WHERE cross_sell->>${k} IN ('held_elsewhere','interested','not_held'))::int AS ${sql.raw(k)}`
      );
      const summary = (
        await tx.execute(sql`
          SELECT
            count(*)::int AS total_active,
            count(*) FILTER (WHERE cross_sell IS NOT NULL AND EXISTS (
              SELECT 1 FROM jsonb_each_text(cross_sell) cs(k, v) WHERE cs.v IN ('held_elsewhere','interested','not_held')
            ))::int AS with_opp,
            COALESCE(SUM(aum) FILTER (WHERE cross_sell IS NOT NULL AND EXISTS (
              SELECT 1 FROM jsonb_each_text(cross_sell) cs(k, v) WHERE cs.v IN ('held_elsewhere','interested','not_held')
            )), 0)::numeric AS aum_with_opp
          FROM investors
          WHERE status = 'active'${scope}
        `)
      ).rows[0] as Record<string, unknown> | undefined;

      // Re-query with the dynamic product columns (kept separate so the
      // dynamic SELECT list is clean).
      const products = (
        await tx.execute(sql`
          SELECT ${sql.join(productCols, sql`, `)}
          FROM investors WHERE status = 'active'${scope}
        `)
      ).rows[0] as Record<string, unknown> | undefined;

      const top = await tx.execute(sql`
        SELECT id, name, aum, rm_id, cross_sell,
          (SELECT count(*) FROM jsonb_each_text(cross_sell) cs(k, v)
             WHERE cs.v IN ('held_elsewhere','interested','not_held'))::int AS opp_count
        FROM investors
        WHERE status = 'active'${scope}
          AND cross_sell IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM jsonb_each_text(cross_sell) cs(k, v) WHERE cs.v IN ('held_elsewhere','interested','not_held')
          )
        ORDER BY opp_count DESC, aum DESC NULLS LAST
        LIMIT ${LIST_LIMIT}
      `);

      const rmRows = await tx.select({ id: users.id, name: users.name }).from(users);
      const rmMap = new Map(rmRows.map((r) => [r.id, r.name]));

      return { summary, products, top: top.rows as unknown as TopRow[], rmMap, wl, options: await wl.filterOptions() };
    },
    { userId: session.userId, branchId: session.branchId, roles: session.roles }
  );

  const totalActive = Number(data.summary?.total_active ?? 0);
  const withOpp = Number(data.summary?.with_opp ?? 0);
  const aumWithOpp = Number(data.summary?.aum_with_opp ?? 0);

  const productRows = CROSS_SELL_PRODUCTS.map(([k, label]) => ({
    key: k,
    label,
    count: Number(data.products?.[k] ?? 0),
  })).sort((a, b) => b.count - a.count);

  const rmName = (id: string | null) => (id ? data.rmMap.get(id) ?? null : null);
  const tableRows: WorklistRow[] = data.top.map((c) => {
    const opps = crossSellOpportunities(c.cross_sell);
    return {
      id: c.id,
      sort: { client: c.name, aum: Number(c.aum ?? 0), rm: rmName(c.rm_id), opps: c.opp_count },
      cells: {
        client: (
          <Link href={`/dashboard/investors/${c.id}`} className="font-medium hover:underline">
            {c.name}
          </Link>
        ),
        aum: formatINR(Number(c.aum ?? 0)),
        rm: <span className="text-xs text-muted-foreground">{rmName(c.rm_id) ?? "—"}</span>,
        opps: (
          <div className="flex flex-wrap gap-1">
            {opps.map((o) => (
              <span key={o.key} className={`chip text-2xs border ${crossSellStatusTone(o.status)}`}>
                {o.label} · {crossSellStatusLabel(o.status)}
              </span>
            ))}
          </div>
        ),
      },
    };
  });
  const exportRows = data.top.map((c) => ({
    client: c.name,
    aum: Number(c.aum ?? 0),
    rm: rmName(c.rm_id),
    count: c.opp_count,
    opportunities: crossSellOpportunities(c.cross_sell)
      .map((o) => `${o.label} (${crossSellStatusLabel(o.status)})`)
      .join("; "),
  }));

  return (
    <div className="space-y-6 max-w-6xl">
      <PageHeaderCard
        title={<><TrendingUp className="size-6 text-primary" /> Cross-sell opportunities</>}
        actions={<ReportExportButtons rows={exportRows} columns={EXPORT_COLUMNS} filename="cross-sell" />}
      />

      <WorklistFilterBar reportKey="cross-sell" reportTitle="Cross-sell opportunities" options={data.options} rmId={data.wl.filters.rmId} branchId={data.wl.filters.branchId} />

      {/* Headline */}
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-3">
        <Tile label="Clients with opportunities" value={String(withOpp)} sub={`of ${totalActive} active`} />
        <Tile label="AUM in play" value={inrCompact(aumWithOpp)} sub="held by those clients" />
        <Tile
          label="Coverage"
          value={totalActive ? `${Math.round((withOpp / totalActive) * 100)}%` : "—"}
          sub="of the book has an open opportunity"
        />
      </div>

      {/* Per-product breakdown */}
      {productRows.every((p) => p.count === 0) ? (
        <div className="card-surface p-5">
          <h2 className="font-semibold text-sm mb-3">Opportunities by product</h2>
          <p className="text-sm text-muted-foreground">
            No cross-sell data captured yet. Mark holdings on each Client 360 → &ldquo;Cross-sell / holdings&rdquo;.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <h2 className="font-semibold text-sm">Opportunities by product</h2>
          <ReportRowsChart rows={productRows} x="label" series={[{ key: "count", label: "Clients" }]} type="bar" />
        </div>
      )}

      {/* Clients */}
      <div className="card-surface overflow-hidden">
        <div className="px-4 py-3 border-b bg-secondary/30 flex items-center justify-between gap-3 flex-wrap">
          <h2 className="font-semibold text-sm flex items-center gap-2">
            <Users className="size-4" /> Clients by open opportunities
          </h2>
          <div className="flex items-center gap-3 text-xs">
            <span className="text-muted-foreground">{countLabel(data.top.length, withOpp, "client")}</span>
            <Link href="/dashboard/investors?cross_sell_opp=1" className="font-medium text-primary hover:underline">
              Open in Clients →
            </Link>
          </div>
        </div>
        <WorklistTable
          columns={COLUMNS}
          rows={tableRows}
          empty={<div className="p-8 text-center text-sm text-muted-foreground">No clients with open cross-sell opportunities yet.</div>}
        />
      </div>
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card-surface p-4">
      <div className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground">{label}</div>
      <div className="text-2xl font-bold mt-1 tabular-nums text-foreground">{value}</div>
      {sub && <div className="text-2xs text-muted-foreground mt-0.5">{sub}</div>}
    </div>
  );
}
