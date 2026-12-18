"use client";

/** Net-Sales matrix — Gross / Redemption / Net by platform, for a product + month (+ branch). */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { EmptyState } from "@/components/common/EmptyState";
import { TableSkeleton } from "@/components/common/Skeleton";
import { InfoTip } from "@/components/dashboards/my/InfoTip";
import { MisBoardToolbar, ToolbarSelect } from "@/components/reports/board/MisBoardToolbar";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import type { NetSalesMatrix } from "@/lib/business/net-sales-matrix";
import { defaultBoardMonth, monthLabel } from "@/lib/reports/board/periods";
import { flattenNetSales } from "@/lib/reports/board/flatten";

type Payload = NetSalesMatrix & { branches?: { id: string; name: string }[]; branchId?: string | null };

const money = (n: number) => "₹ " + n.toLocaleString("en-IN", { maximumFractionDigits: 0 });

export function NetSalesBoard({ products }: { products: [string, string][] }) {
  const toast = useToast();
  // The firm's own Product type list (Settings → Dropdown options), from the page.
  const PRODUCTS = useMemo(() => products.map(([value, label]) => ({ value, label })), [products]);
  const [period, setPeriod] = useState(() => defaultBoardMonth());
  const [product, setProduct] = useState("mutual_fund");
  const [branch, setBranch] = useState("");
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (p: string, prod: string, b: string) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({ product: prod, period: p });
        if (b) qs.set("branch", b);
        const res = await fetch(`/api/reports/net-sales?${qs}`, { cache: "no-store" });
        if (!res.ok) throw new Error();
        setData(await res.json());
      } catch {
        toast.error("Could not load the matrix.", "Load failed");
      } finally {
        setLoading(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    load(period, product, branch);
  }, [period, product, branch, load]);

  const productLabel = PRODUCTS.find((p) => p.value === product)?.label ?? product;
  const branchName = data?.branches?.find((b) => b.id === data.branchId)?.name;
  const flat = useMemo(() => (data && data.rows.length ? flattenNetSales(data) : null), [data]);
  const platforms = useMemo(
    () => (data?.rows ?? []).filter((r) => r.kind === "platform_total").map((r) => ({ label: r.label, gross: r.gross, redemption: r.redemption, net: r.net })),
    [data]
  );

  return (
    <div className="space-y-4">
      <MisBoardToolbar
        grain="month"
        value={period}
        onChange={setPeriod}
        branch={{ value: branch, onChange: setBranch, options: data?.branches ?? [], allLabel: "All branches" }}
        busy={loading && !!data}
        exportSpec={flat ? { ...flat, filename: `net-sales-${product}-${branchName ?? "all"}-${period}` } : null}
      >
        <ToolbarSelect label="Product" value={product} onChange={setProduct} options={PRODUCTS} />
      </MisBoardToolbar>

      {loading && !data ? (
        <div aria-busy="true"><TableSkeleton rows={4} /></div>
      ) : !data || data.rows.length === 0 ? (
        <EmptyState
          title="No business booked"
          description={`Nothing confirmed for ${productLabel} in ${monthLabel(period)}${branchName ? ` at ${branchName}` : ""}.`}
        />
      ) : (
        <>
          <div className="flex items-center gap-1 text-sm font-semibold">
            {productLabel} — {monthLabel(data.period)}
            {branchName ? ` · ${branchName}` : ""}
            <InfoTip>
              Net = Gross − Redemption, by execution platform, from confirmed Business Entries. Set a platform on each
              business entry to populate this. A branch is the client&apos;s branch, else the booking RM&apos;s.
            </InfoTip>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border max-w-3xl">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-brand-cyan-light/40 text-left">
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide">Platform</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">Gross Sales</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">Redemption</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">Net Sales</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr
                    key={i}
                    className={
                      r.kind === "platform_total"
                        ? "border-t-2 border-border bg-brand-cyan-light/30 font-semibold"
                        : "border-t border-border/50"
                    }
                  >
                    <td className={`px-3 py-1.5 ${r.indent ? "pl-7 text-muted-foreground" : "font-medium"}`}>{r.label}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{money(r.gross)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{money(r.redemption)}</td>
                    <td className={`px-3 py-1.5 text-right tabular-nums ${r.net < 0 ? "text-destructive" : ""}`}>{money(r.net)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-border bg-brand-cyan-light/60 font-bold">
                  <td className="px-3 py-1.5">Grand Total</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{money(data.total.gross)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{money(data.total.redemption)}</td>
                  <td className={`px-3 py-1.5 text-right tabular-nums ${data.total.net < 0 ? "text-destructive" : ""}`}>{money(data.total.net)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* By platform — only says something when there is more than one. */}
          <ReportRowsChart
            rows={platforms}
            x="label"
            series={[
              { key: "gross", label: "Gross" },
              { key: "redemption", label: "Redemption" },
              { key: "net", label: "Net" },
            ]}
            type="bar"
          />
        </>
      )}
    </div>
  );
}
