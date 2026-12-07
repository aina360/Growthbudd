import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Monthly SIP / STP / SWP sheet (flag systematicSheet) — every systematic plan
 * running in the month, filterable by kind, downloadable as Excel.
 * lib/reports/systematic-sheet.ts.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, Repeat } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { buttonClass } from "@/components/ui/button-class";
import { InlineEmpty } from "@/components/common/EmptyState";
import { formatDate, formatMoney } from "@/lib/format";
import { SYSTEMATIC_SHEET_FLAG, loadSystematicSheet, monthBounds } from "@/lib/reports/systematic-sheet";

export const dynamic = "force-dynamic";

const KINDS = ["SIP", "STP", "SWP"] as const;
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function istMonth(offset: number): string {
  const now = new Date(Date.now() + 5.5 * 3600 * 1000);
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
const monthLabel = (ym: string) => `${MONTH[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

export default async function SystematicSheetPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  if ((await loadTenantLicense(session.tenantId)).featureFlags?.[SYSTEMATIC_SHEET_FLAG] !== true) notFound();
  const sp = await searchParams;
  const month = sp.month && monthBounds(sp.month) ? sp.month : istMonth(0);
  const kind = KINDS.find((k) => k === sp.kind) ?? null;
  const kinds = kind ? [kind] : [...KINDS];
  const rows = await withTenant(session.tenantId, (tx) => loadSystematicSheet(tx, session, month, kinds));

  const months = Array.from({ length: 16 }, (_, i) => istMonth(3 - i));
  if (!months.includes(month)) months.push(month);
  const totals = KINDS.map((k) => {
    const r = rows.filter((x) => x.kind === k);
    return { k, n: r.length, amt: r.reduce((s, x) => s + x.amount, 0) };
  });
  const href = (k: string | null) => `/dashboard/reports/systematic-sheet?month=${month}${k ? `&kind=${k}` : ""}`;

  return (
    <div className="space-y-5 max-w-7xl">
      <PageHeaderCard
        title={<><Repeat className="size-6 text-muted-foreground" /> SIP / STP / SWP sheet</>}
        actions={
          <DownloadButton
            url={`/api/reports/systematic-sheet?month=${month}&kinds=${kinds.join(",")}`}
            filename={`sip-stp-swp-${month}.xlsx`}
            className={buttonClass("secondary", "sm", "gap-1.5")}
          >
            <Download className="size-4" /> Excel
          </DownloadButton>
        }
      />

      <form method="get" className="flex flex-wrap items-center gap-2">
        <select name="month" defaultValue={month} aria-label="Month" className="input-base w-auto text-sm">
          {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
        {kind && <input type="hidden" name="kind" value={kind} />}
        <button type="submit" className={buttonClass("primary", "sm")}>Show</button>
        <div className="dash-seg ml-auto" role="group" aria-label="Kind">
          <Link href={href(null)} aria-current={!kind ? "page" : undefined}>All</Link>
          {KINDS.map((k) => <Link key={k} href={href(k)} aria-current={kind === k ? "page" : undefined}>{k}</Link>)}
        </div>
      </form>

      <div className="grid grid-cols-3 gap-3">
        {totals.map((t) => (
          <div key={t.k} className="card-surface p-4">
            <div className="text-xs text-muted-foreground">{t.k}s in {monthLabel(month)}</div>
            <div className="text-xl font-bold tabular-nums mt-1">{t.n}</div>
            <div className="text-xs text-muted-foreground tabular-nums">{formatMoney(t.amt)}</div>
          </div>
        ))}
      </div>

      <div className="card-surface overflow-x-auto">
        {rows.length === 0 ? (
          <div className="p-4"><InlineEmpty message={`No ${kind ?? "SIP, STP or SWP"} running in ${monthLabel(month)}.`} /></div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="text-left px-3 py-2 font-medium">Type</th>
                <th className="text-left px-3 py-2 font-medium">Client</th>
                <th className="text-left px-3 py-2 font-medium">RM</th>
                <th className="text-left px-3 py-2 font-medium">Scheme</th>
                <th className="text-left px-3 py-2 font-medium">Folio</th>
                <th className="text-right px-3 py-2 font-medium">Amount</th>
                <th className="text-left px-3 py-2 font-medium">Day</th>
                <th className="text-left px-3 py-2 font-medium">Frequency</th>
                <th className="text-left px-3 py-2 font-medium">Start / booked</th>
                <th className="text-left px-3 py-2 font-medium">End</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="px-3 py-2 text-xs font-semibold">{r.kind}</td>
                  <td className="px-3 py-2">
                    {r.investorId ? <Link href={`/dashboard/investors/${r.investorId}`} className="hover:underline">{r.clientName}</Link> : r.clientName}
                  </td>
                  <td className="px-3 py-2 text-xs">{r.rmName ?? "—"}</td>
                  <td className="px-3 py-2 text-xs">
                    {r.fromSchemeName ? <><span className="text-muted-foreground">{r.fromSchemeName} → </span>{r.schemeName}</> : r.schemeName}
                  </td>
                  <td className="px-3 py-2 text-xs">{r.folio ?? "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMoney(r.amount)}</td>
                  <td className="px-3 py-2 text-xs">{r.day ?? "—"}</td>
                  <td className="px-3 py-2 text-xs capitalize">{r.frequency?.replace(/_/g, " ") ?? "—"}</td>
                  <td className="px-3 py-2 text-xs whitespace-nowrap">{r.startDate ? formatDate(r.startDate) : "—"}</td>
                  <td className="px-3 py-2 text-xs whitespace-nowrap">{r.endDate ? formatDate(r.endDate) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
