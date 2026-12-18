import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Results MIS — the full financial year by product and asset class.
 *
 * FY is its grain (the picker, default the current FY in INDIA time). The
 * report filters (2026-11-19) only narrow it: RM / Branch follow the
 * business's client — COALESCE(client's RM, entry's RM) and COALESCE(client's
 * branch, entry RM's branch), the same rule as lib/metrics booked business —
 * and folio AUM follows the folio's client. A branch-locked head
 * (reportBranchLock) always sees their own branch only. Firm targets describe
 * the whole firm, so Plan vs Actual is shown only for the unfiltered firm.
 */

import { Info } from "lucide-react";
import { sql, type SQL } from "drizzle-orm";
import { redirect } from "next/navigation";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { indiaToday } from "@/lib/dashboards/system/period";
import { parseReportFilters } from "@/lib/reports/access";
import { reportBranchLock } from "@/lib/reports/scope";
import { MisFyPicker } from "@/components/reports/MisFyPicker";
import { StandardReportFilterBar } from "@/components/reports/StandardReportFilterBar";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import { ReportSection } from "@/components/reports/period-pages/ui";
import { peopleOptions } from "@/components/reports/period-pages/people";
import {
  buildMisSummary,
  MIS_MONTH_LABELS,
  type MisLine,
  type MisFolio,
  type MisTarget,
  type MisCell,
} from "@/lib/business/mis";

export const dynamic = "force-dynamic";

const money = (n: number) =>
  (n < 0 ? "−₹" : "₹") + Math.abs(Math.round(n)).toLocaleString("en-IN");

/** Current Indian FY as 'YYYY-YY' — Apr-start, by the date in India. */
function currentFy(): string {
  const today = indiaToday();
  const y = Number(today.slice(0, 4));
  const startYear = Number(today.slice(5, 7)) >= 4 ? y : y - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}
function fyOptions(): string[] {
  const cur = parseInt(currentFy().slice(0, 4), 10);
  return Array.from({ length: 6 }, (_, i) => {
    const y = cur - i;
    return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
  });
}

type SP = Record<string, string | string[] | undefined>;

const RESULT_COLS = [
  { key: "product", label: "Product" },
  { key: "asset", label: "Asset class" },
  { key: "aum", label: "AUM" },
  { key: "gross", label: "Gross Sales" },
  { key: "redemption", label: "Redemption" },
  { key: "net", label: "Net Sales" },
];
const MONTH_COLS = [
  { key: "month", label: "Month" },
  { key: "net", label: "Net Sales" },
];

export default async function BusinessMisPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await requireSession();
  // Manager-grade MIS (renders firm financials inline) — restrict to the report
  // audience. The area layout admits RMs for their own tools, so this page must
  // gate itself.
  if (
    !can(session.roles, "reports.business", session.permissions) &&
    !can(session.roles, "reports.manage", session.permissions)
  ) {
    redirect("/dashboard");
  }
  const sp = await searchParams;
  const rawFy = Array.isArray(sp.fy) ? sp.fy[0] : sp.fy;
  const opts = fyOptions();
  const fy = rawFy && opts.includes(rawFy) ? rawFy : currentFy();
  const startYear = parseInt(fy.slice(0, 4), 10);
  const start = `${startYear}-04-01`;
  const end = `${startYear + 1}-04-01`;

  // RM / Branch — narrowing only; a branch-locked head is held to their branch.
  const filters = parseReportFilters(sp, "fy");
  const lock = reportBranchLock(session);
  const rmId = filters.rmId;
  const branchId = lock ?? filters.branchId;
  const narrowed = !!(rmId || branchId);

  const data = await withTenant(session.tenantId, async (tx) => {
    const lineScope: SQL[] = [];
    if (rmId) lineScope.push(sql`COALESCE(i.rm_id, be.rm_id) = ${rmId}::uuid`);
    if (branchId) lineScope.push(sql`COALESCE(i.branch_id, u.branch_id) = ${branchId}::uuid`);
    const folioScope: SQL[] = [];
    if (rmId) folioScope.push(sql`i.rm_id = ${rmId}::uuid`);
    if (branchId) folioScope.push(sql`i.branch_id = ${branchId}::uuid`);
    const and = (parts: SQL[]) => (parts.length ? sql`AND ${sql.join(parts, sql` AND `)}` : sql``);

    const lineRows = await tx.execute(sql`
      SELECT be.product_type AS "productType",
             be.business_date AS "businessDate",
             COALESCE(bel.asset_class, 'other') AS "assetClass",
             bel.txn_type AS "txnType",
             bel.amount AS amount
      FROM business_entries be
      JOIN business_entry_lines bel ON bel.entry_id = be.id
      LEFT JOIN investors i ON i.id = be.investor_id AND i.tenant_id = be.tenant_id
      LEFT JOIN users u ON u.id = be.rm_id
      WHERE be.tenant_id = ${session.tenantId}
        AND be.status IN ('confirmed', 'emailed')
        AND be.business_date >= ${start} AND be.business_date < ${end}
        ${and(lineScope)}
    `);
    const folioRows = await tx.execute(
      narrowed
        ? sql`
          SELECT f.aum, f.schemes FROM folios f
          JOIN investors i ON i.id = f.investor_id AND i.tenant_id = f.tenant_id
          WHERE f.tenant_id = ${session.tenantId} ${and(folioScope)}`
        : sql`SELECT aum, schemes FROM folios WHERE tenant_id = ${session.tenantId}`,
    );
    const targetRows = narrowed
      ? { rows: [] }
      : await tx.execute(sql`
          SELECT metric, annual_target AS "annualTarget"
          FROM business_targets
          WHERE tenant_id = ${session.tenantId} AND fiscal_year = ${fy}
        `);
    const options = await peopleOptions(tx, lock ? { branchId: lock } : {});
    return {
      lines: lineRows.rows as unknown as MisLine[],
      folios: (folioRows.rows as Array<{ aum: unknown; schemes: unknown }>).map((r) => ({
        aum: Number(r.aum ?? 0),
        schemes: (r.schemes as MisFolio["schemes"]) ?? null,
      })),
      targets: (targetRows.rows as Array<{ metric: string; annualTarget: unknown }>).map((r) => ({
        metric: r.metric,
        annualTarget: Number(r.annualTarget ?? 0),
      })) as MisTarget[],
      options,
    };
  });

  const mis = buildMisSummary({ fy, lines: data.lines, folios: data.folios, targets: data.targets });
  const hasData = mis.products.length > 0 || mis.totalAum > 0;

  const resultRows = [
    ...mis.products.flatMap((p) => [
      ...p.rows.map((r) => ({ product: p.label, asset: r.label, aum: r.aum, gross: r.gross, redemption: r.redemption, net: r.net })),
      { product: `Sub-total — ${p.label}`, asset: "", ...p.subtotal },
    ]),
    { product: "Grand Total", asset: "", ...mis.grandTotal },
  ];
  const monthRows = MIS_MONTH_LABELS.map((m, i) => ({ month: `${m} ${i < 9 ? startYear : startYear + 1}`, net: Math.round(mis.monthlyNet[i] ?? 0) }));

  return (
    <div className="space-y-5 max-w-6xl">
      <PageHeaderCard
        title={<>Results MIS — Business Summary</>}
        actions={hasData && <ReportExportButtons rows={resultRows} columns={RESULT_COLS} filename={`results-mis-${fy}`} />}
      />

      <MisFyPicker fy={fy} options={opts} />
      <StandardReportFilterBar
        reportKey="business_mis"
        reportTitle="Results MIS"
        savable={false}
        period={null}
        rm={rmId}
        branch={lock ? null : filters.branchId}
        people={data.options.people}
        branches={data.options.branches}
      />

      {/* Headline strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Headline label="AUM (RTA)" value={money(mis.totalAum)} tone="primary" />
        <Headline label="Gross Sales" value={money(mis.grandTotal.gross)} />
        <Headline label="Redemption" value={money(mis.grandTotal.redemption)} tone="bad" />
        <Headline
          label="Net Sales"
          value={money(mis.grandTotal.net)}
          tone={mis.grandTotal.net >= 0 ? "good" : "bad"}
        />
      </div>

      {!hasData ? (
        <div className="rounded-xl border border-border p-10 text-center text-sm text-muted-foreground">
          No confirmed business entries or imported folios for FY {fy}{narrowed ? " with these filters" : ""}.
        </div>
      ) : (
        <>
          {/* Results grid — one block per product */}
          <div className="card-surface table-scroll">
            <table className="w-full text-sm min-w-max">
              <thead className="sticky top-0 z-10 bg-card">
                <tr className="text-xs text-muted-foreground text-left border-b border-border">
                  <th className="py-2 px-3">Product / Asset class</th>
                  <th className="py-2 px-3 text-right">AUM</th>
                  <th className="py-2 px-3 text-right">Gross Sales</th>
                  <th className="py-2 px-3 text-right">Redemption</th>
                  <th className="py-2 px-3 text-right">Net Sales</th>
                </tr>
              </thead>
              <tbody>
                {mis.products.map((p) => (
                  <ProductBlock key={p.key} label={p.label} rows={p.rows} subtotal={p.subtotal} />
                ))}
                <tr className="border-t-2 border-foreground/40 font-bold bg-muted/40">
                  <td className="py-2 px-3">Grand Total</td>
                  <Cells c={mis.grandTotal} />
                </tr>
              </tbody>
            </table>
          </div>

          {/* Monthly Net Sales */}
          <ReportSection
            title="Net Sales by month"
            action={<ReportExportButtons print={false} rows={monthRows} columns={MONTH_COLS} filename={`results-mis-monthly-${fy}`} />}
          >
            <div className="space-y-4">
              <ReportRowsChart rows={monthRows} x="month" series={[{ key: "net", label: "Net Sales" }]} type="bar" />
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-max">
                  <thead>
                    <tr className="text-xs text-muted-foreground">
                      {MIS_MONTH_LABELS.map((m) => (
                        <th key={m} className="py-1 px-2 text-right font-medium">
                          {m}
                        </th>
                      ))}
                      <th className="py-1 px-2 text-right font-semibold">FY</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      {mis.monthlyNet.map((v, i) => (
                        <td key={i} className={`py-1.5 px-2 text-right tabular-nums ${v < 0 ? "text-destructive" : ""}`}>
                          {v ? money(v) : "—"}
                        </td>
                      ))}
                      <td className="py-1.5 px-2 text-right tabular-nums font-semibold">{money(mis.grandTotal.net)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </ReportSection>

          {/* Plan vs Actual — firm targets, so only for the whole firm */}
          {!narrowed && mis.planVsActual.length > 0 && (
            <div className="card-surface p-4">
              <h2 className="text-sm font-semibold mb-3">Plan vs Actual</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {mis.planVsActual.map((m) => {
                  const pct = m.plan > 0 ? (m.actual / m.plan) * 100 : null;
                  return (
                    <div key={m.metric} className="rounded-lg border border-border p-3">
                      <div className="text-xs text-muted-foreground">{m.label}</div>
                      <div className="mt-1 flex items-baseline justify-between">
                        <span className="font-semibold tabular-nums">{money(m.actual)}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          / {m.plan > 0 ? money(m.plan) : "no target"}
                        </span>
                      </div>
                      {pct != null && (
                        <div className="mt-2">
                          <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                            <div
                              className={`h-full ${pct >= 100 ? "bg-success" : pct >= 50 ? "bg-warning" : "bg-destructive"}`}
                              style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                            />
                          </div>
                          <div className="text-2xs text-muted-foreground mt-1 tabular-nums">
                            {pct.toFixed(0)}% of plan
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      <p className="text-2xs text-muted-foreground flex items-start gap-1.5">
        <Info className="size-3.5 shrink-0 mt-px" />
        AUM is sourced from RTA-imported folios (CAMS / Kfintech) and split by scheme category, so
        it reflects mutual-fund holdings. Gross / Redemption / Net Sales are derived from confirmed
        Business Entries (switch &amp; STP count as gross; SIP-stop is excluded). Net Sales = Gross −
        Redemption.
      </p>
    </div>
  );
}

function Headline({ label, value, tone }: { label: string; value: string; tone?: "primary" | "bad" | "good" }) {
  const toneCls = tone === "primary" ? "text-primary" : tone === "bad" ? "text-destructive" : tone === "good" ? "text-success" : "";
  return (
    <div className="rounded-xl border border-border p-3">
      <div className="text-2xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`text-lg font-bold tabular-nums ${toneCls}`}>{value}</div>
    </div>
  );
}

function Cells({ c }: { c: MisCell }) {
  return (
    <>
      <td className="py-2 px-3 text-right tabular-nums">{c.aum ? money(c.aum) : "—"}</td>
      <td className="py-2 px-3 text-right tabular-nums">{c.gross ? money(c.gross) : "—"}</td>
      <td className="py-2 px-3 text-right tabular-nums">{c.redemption ? money(c.redemption) : "—"}</td>
      <td className={`py-2 px-3 text-right tabular-nums ${c.net < 0 ? "text-destructive" : ""}`}>
        {c.net ? money(c.net) : "—"}
      </td>
    </>
  );
}

function ProductBlock({
  label,
  rows,
  subtotal,
}: {
  label: string;
  rows: { label: string; aum: number; gross: number; redemption: number; net: number }[];
  subtotal: MisCell;
}) {
  return (
    <>
      <tr className="border-t border-border bg-muted/30 font-semibold">
        <td className="py-1.5 px-3" colSpan={5}>
          {label}
        </td>
      </tr>
      {rows.map((r) => (
        <tr key={r.label} className="border-t border-border/40">
          <td className="py-1.5 px-3 pl-6 text-muted-foreground">{r.label}</td>
          <Cells c={r} />
        </tr>
      ))}
      <tr className="border-t border-border/60 text-xs font-medium">
        <td className="py-1.5 px-3 pl-3">Sub-total — {label}</td>
        <Cells c={subtotal} />
      </tr>
    </>
  );
}
