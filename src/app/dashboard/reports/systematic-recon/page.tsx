import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * SIP / STP / SWP reconciliation (flag systematicRecon, Investment Options
 * 2026-12-07) — replaces the monthly COMPARE SIP / COMPARE STP / SWP sheets.
 * lib/reports/systematic-recon.ts loads; the core decides each row's reason;
 * ReconTable records the team's action, remark and follow-up task.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, GitCompareArrows } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { buttonClass } from "@/components/ui/button-class";
import { formatDate, formatMoney } from "@/lib/format";
import { monthBounds } from "@/lib/reports/systematic-sheet";
import { SYSTEMATIC_RECON_FLAG, loadSystematicRecon, shortMonth } from "@/lib/reports/systematic-recon";
import { QUIET_REASONS, REASON_LABEL, RECON_KINDS, type ReconKind, type ReconReason } from "@/lib/reports/systematic-recon-core";
import { ReconTable } from "@/components/reports/ReconTable";

export const dynamic = "force-dynamic";

const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function istMonth(offset: number): string {
  const now = new Date(Date.now() + 5.5 * 3600 * 1000);
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
const monthLabel = (ym: string) => `${MONTH[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const FEED_LABEL: Record<string, string> = { cams: "CAMS", kfintech: "KFintech" };

export default async function SystematicReconPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  if ((await loadTenantLicense(session.tenantId)).featureFlags?.[SYSTEMATIC_RECON_FLAG] !== true) notFound();
  const sp = await searchParams;
  // Default: the last complete month (the sheets are made on the 1st for the month just ended).
  const month = sp.month && monthBounds(sp.month) ? sp.month : istMonth(-1);
  const kind: ReconKind = RECON_KINDS.find((k) => k === sp.kind) ?? "SIP";
  const show = sp.show === "all" ? "all" : "attention";
  const reason = (Object.keys(REASON_LABEL) as ReconReason[]).find((r) => r === sp.reason) ?? null;

  const res = await withTenant(session.tenantId, (tx) => loadSystematicRecon(tx, session, month, [kind]));
  if (!res) notFound();
  const all = res.rows;
  const rows = all.filter((r) => (reason ? r.reason === reason : show === "all" || !QUIET_REASONS.has(r.reason)));

  const months = Array.from({ length: 15 }, (_, i) => istMonth(1 - i)).filter((m) => m <= istMonth(0));
  if (!months.includes(month)) months.push(month);
  const prevTotal = all.reduce((s, r) => s + r.prev, 0);
  const curTotal = all.reduce((s, r) => s + r.cur, 0);
  const counts = new Map<ReconReason, number>();
  for (const r of all) counts.set(r.reason, (counts.get(r.reason) ?? 0) + 1);
  const attention = all.filter((r) => !QUIET_REASONS.has(r.reason)).length;
  const pm = shortMonth(res.prevMonth), cm = shortMonth(res.month);
  const curEnd = monthBounds(month)!.to;
  const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const expectTo = curEnd < today ? curEnd : today;

  const href = (p: Record<string, string | null>) => {
    const q = new URLSearchParams({ month, kind, ...(show === "all" ? { show } : {}) });
    for (const [k, v] of Object.entries(p)) { if (v === null) q.delete(k); else q.set(k, v); }
    return `/dashboard/reports/systematic-recon?${q.toString()}`;
  };

  return (
    <div className="space-y-5 max-w-7xl">
      <PageHeaderCard
        title={<><GitCompareArrows className="size-6 text-muted-foreground" /> SIP / STP / SWP reconciliation</>}
        actions={
          <DownloadButton
            url={`/api/reports/systematic-recon?month=${month}&kinds=SIP,STP,SWP`}
            filename={`sip-stp-swp-reconciliation-${month}.xlsx`}
            className={buttonClass("secondary", "sm", "gap-1.5")}
          >
            <Download className="size-4" /> Excel
          </DownloadButton>
        }
      />

      <form method="get" className="flex flex-wrap items-center gap-2">
        <select name="month" defaultValue={month} aria-label="Month" className="input-base w-auto text-sm">
          {months.map((m) => <option key={m} value={m}>{monthLabel(m)} vs {monthLabel(m === month ? res.prevMonth : prevOf(m))}</option>)}
        </select>
        <input type="hidden" name="kind" value={kind} />
        {show === "all" && <input type="hidden" name="show" value="all" />}
        <button type="submit" className={buttonClass("primary", "sm")}>Show</button>
        <div className="dash-seg ml-auto" role="group" aria-label="Plan">
          {RECON_KINDS.map((k) => <Link key={k} href={href({ kind: k, reason: null })} aria-current={kind === k ? "page" : undefined}>{k}</Link>)}
        </div>
      </form>

      <div className="flex flex-wrap gap-2 text-xs">
        {res.feeds.map((f) => {
          const short = !f.last || f.last < expectTo;
          const thin = f.curRows === 0 || f.prevRows === 0;
          return (
            <span key={f.feed} className={`chip ${short || thin ? "bg-warning/10 text-warning-foreground" : "bg-secondary text-secondary-foreground"}`}>
              {FEED_LABEL[f.feed] ?? f.feed}: ledger to {f.last ? formatDate(f.last) : "—"} · {pm} {f.prevRows.toLocaleString("en-IN")} rows · {cm} {f.curRows.toLocaleString("en-IN")} rows
              {(short || thin) && " — files missing, rows below may read as missing"}
            </span>
          );
        })}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="card-surface p-4">
          <div className="text-xs text-muted-foreground">{kind}s</div>
          <div className="text-xl font-bold tabular-nums mt-1">{all.length.toLocaleString("en-IN")}</div>
        </div>
        <div className="card-surface p-4">
          <div className="text-xs text-muted-foreground">{monthLabel(res.prevMonth)}</div>
          <div className="text-xl font-bold tabular-nums mt-1">{formatMoney(prevTotal)}</div>
        </div>
        <div className="card-surface p-4">
          <div className="text-xs text-muted-foreground">{monthLabel(res.month)}</div>
          <div className="text-xl font-bold tabular-nums mt-1">{formatMoney(curTotal)}</div>
          <div className={`text-xs tabular-nums ${curTotal < prevTotal ? "text-destructive" : "text-muted-foreground"}`}>
            {curTotal - prevTotal >= 0 ? "+" : "−"}{formatMoney(Math.abs(curTotal - prevTotal))}
          </div>
        </div>
        <div className="card-surface p-4">
          <div className="text-xs text-muted-foreground">Need a look</div>
          <div className="text-xl font-bold tabular-nums mt-1">{attention.toLocaleString("en-IN")}</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="dash-seg" role="group" aria-label="Rows">
          <Link href={href({ show: null, reason: null })} aria-current={show === "attention" && !reason ? "page" : undefined}>Need a look</Link>
          <Link href={href({ show: "all", reason: null })} aria-current={show === "all" && !reason ? "page" : undefined}>All</Link>
        </div>
        {[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([r, n]) => (
          <Link key={r} href={href({ reason: reason === r ? null : r })} className={`chip ${reason === r ? "bg-info/10 text-info" : "bg-secondary text-secondary-foreground"}`}>
            {REASON_LABEL[r]} · {n}
          </Link>
        ))}
      </div>

      <ReconTable
        month={month}
        kind={kind}
        prevLabel={pm}
        curLabel={cm}
        rows={rows.map((r) => ({
          key: r.key, investorId: r.investorId, clientName: r.clientName, rmName: r.rmName,
          scheme: r.scheme, source: r.source, folio: r.folio, prev: r.prev, cur: r.cur, diff: r.diff,
          balance: r.balance, reason: r.reason, reasonLabel: REASON_LABEL[r.reason], detail: r.detail,
          extraPurchase: r.extraPurchase,
          action: r.note?.action ?? null, remark: r.note?.remark ?? null, taskId: r.note?.taskId ?? null,
          updatedBy: r.note?.updatedBy ?? null,
        }))}
      />
    </div>
  );
}

function prevOf(ym: string): string {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
