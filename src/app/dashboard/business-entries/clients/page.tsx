/**
 * Client-wise booked business: the list behind a SIP / Lumpsum / Redemption
 * summary (feature flag businessEntriesDetail). Each client opens to the lines
 * that make up their total.
 */
import Link from "next/link";
import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { ChevronLeft, ChevronRight, Filter } from "lucide-react";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { Badge } from "@/components/ui/Badge";
import { InlineEmpty } from "@/components/common/EmptyState";
import { DateField } from "@/components/ui/DateField";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { can } from "@/lib/auth/rbac";
import { dataWallApplies } from "@/lib/investors/access";
import { visibleClientOrOwnSql } from "@/lib/transactions/client-scope";
import { formatCount, formatDate, humanise } from "@/lib/format";
import { formatINR } from "@/lib/utils";
import { indiaToday } from "@/lib/sips/next-due";
import { RTA_STATUS_LABEL, RTA_STATUS_TONE } from "@/lib/business/rta-status";
import {
  CLIENTWISE_FLAG, CLIENTWISE_MAX_LINES, TXN_GROUPS, clientwiseHref, loadClientwise, parseClientwise,
} from "@/lib/business/clientwise";
import { kindTotals } from "@/lib/business/line-totals";
import { loadProductLabels } from "@/lib/business/dropdowns-server";

export const dynamic = "force-dynamic";

const MANAGE_ROLES = ["owner", "branch_head", "rm", "back_office", "ops"];
const TYPE_LABEL: Record<string, string> = {
  sip: "SIP", sip_topup: "SIP Top-Up", sip_stop: "SIP Stop", lumpsum: "Lumpsum", additional_purchase: "Additional Purchase",
  switch: "Switch", stp: "STP", swp: "SWP", redemption: "Redemption", other: "Others",
};
/** One figure for one kind of transaction; several kinds are never added up. */
const amountOf = (total: number, lines: ReadonlyArray<{ type: string; amount: number }>) => {
  const kinds = kindTotals(lines).filter((k) => k.key !== "net_sip");
  return kinds.length < 2 ? formatINR(total) : kinds.map((k) => `${k.label} ${formatINR(k.amount)}`).join(" · ");
};
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

export default async function ClientwiseBusinessPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  if (!session.roles.some((r) => MANAGE_ROLES.includes(r))) redirect("/dashboard");
  if ((await loadTenantLicense(session.tenantId)).featureFlags?.[CLIENTWISE_FLAG] !== true) redirect("/dashboard/business-entries");
  const sp = await searchParams;
  const today = indiaToday();
  const fyStart = `${Number(today.slice(5, 7)) >= 4 ? today.slice(0, 4) : Number(today.slice(0, 4)) - 1}-04-01`;
  const f = parseClientwise(sp, { from: fyStart, to: today });

  const data = await withTenant(session.tenantId, async (tx) => {
    // The Business dashboard's access rule, so its bars and this list agree.
    const wallOn = await dataWallApplies(tx, session);
    const seesAll = !wallOn || can(session.roles, "investor.view.all", session.permissions) || can(session.roles, "reports.business", session.permissions);
    const scope = wallOn ? await visibleClientOrOwnSql(tx, session, sql.raw("e.investor_id"), sql.raw("e.rm_id")) : undefined;
    const found = await loadClientwise(tx, session.tenantId, seesAll ? f : { ...f, rmIds: [session.userId] }, scope);
    return { ...found, productLabels: await loadProductLabels(tx) };
  });

  const keep = { from: f.from, to: f.to, product: f.products, asset: f.assets, status: f.statuses, rm: f.rmIds, crm: f.clientRmIds };
  const total = data.clients.reduce((s, c) => s + c.amount, 0);
  const lineCount = data.clients.reduce((s, c) => s + c.lines.length, 0);
  const group = TXN_GROUPS.find((g) => f.types.length > 0 && sameSet(f.types, g.types));
  const what = group?.label ?? (f.types.length ? f.types.map((t) => TYPE_LABEL[t] ?? humanise(t)).join(", ") : "All transactions");
  const narrowed = [...f.products.map((x) => data.productLabels[x] ?? humanise(x)), ...[...f.assets, ...f.statuses].map((x) => humanise(x))];

  return (
    <div className="space-y-5 max-w-6xl">
      <Link href="/dashboard/business-entries" className="text-sm text-muted-foreground hover:underline inline-flex items-center gap-1">
        <ChevronLeft className="size-4" /> Business Entries
      </Link>
      <PageHeaderCard title={<>{what} — client-wise</>} />

      <div className="dash-seg" role="group" aria-label="Transaction type">
        <Link href={clientwiseHref(keep)} aria-current={f.types.length === 0 ? "page" : undefined}>All</Link>
        {TXN_GROUPS.map((g) => {
          const t = g.types.reduce((s, k) => { const v = data.byType.get(k); return { amount: s.amount + (v?.amount ?? 0), n: s.n + (v?.n ?? 0) }; }, { amount: 0, n: 0 });
          if (!t.n && group?.key !== g.key) return null;
          return (
            <Link key={g.key} href={clientwiseHref({ ...keep, txn: [...g.types] })} aria-current={group?.key === g.key ? "page" : undefined}>
              {g.label} <span className="tabular-nums">{formatINR(t.amount)}</span>
            </Link>
          );
        })}
      </div>

      <form method="get" className="card-surface flex flex-wrap items-end gap-3 p-4">
        {Object.entries({ ...keep, txn: f.types, from: "", to: "" }).map(([k, v]) => {
          const s = Array.isArray(v) ? v.join(",") : v;
          return s ? <input key={k} type="hidden" name={k} value={s} /> : null;
        })}
        <label className="block"><span className="text-xs text-muted-foreground">From date</span><DateField name="from" defaultValue={f.from} className="input-base mt-1" /></label>
        <label className="block"><span className="text-xs text-muted-foreground">To date</span><DateField name="to" defaultValue={f.to} className="input-base mt-1" /></label>
        <button type="submit" className="btn-primary text-sm inline-flex items-center gap-1.5"><Filter className="size-4" /> Apply</button>
        {narrowed.length > 0 && <span className="text-xs text-muted-foreground">Only {narrowed.join(", ")} · <Link className="underline" href={clientwiseHref({ from: f.from, to: f.to, txn: f.types })}>Show all</Link></span>}
      </form>

      <div className="text-sm">
        <span className="font-semibold tabular-nums">{amountOf(total, data.clients.flatMap((c) => c.lines))}</span>
        <span className="text-muted-foreground"> · {formatCount(data.clients.length)} client{data.clients.length === 1 ? "" : "s"} · {formatCount(lineCount)} transaction{lineCount === 1 ? "" : "s"} · {formatDate(f.from)} – {formatDate(f.to)}</span>
      </div>
      {data.truncated && <p className="text-sm text-amber-700">Showing the latest {formatCount(CLIENTWISE_MAX_LINES)} transactions. Pick a shorter period for the full list.</p>}

      {data.clients.length === 0 ? (
        <div className="card-surface"><InlineEmpty message="No business entries in this period." /></div>
      ) : (
        <div className="card-surface divide-y divide-border">
          {data.clients.map((c) => (
            <details key={c.key} className="group" open={data.clients.length === 1}>
              <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-secondary/50 [&::-webkit-details-marker]:hidden">
                <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
                <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                <span className="whitespace-nowrap text-xs text-muted-foreground">{formatCount(c.lines.length)} transaction{c.lines.length === 1 ? "" : "s"}</span>
                <span className="text-right font-semibold tabular-nums">{amountOf(c.amount, c.lines)}</span>
              </summary>
              <div className="px-4 pb-4">
                {c.investorId && <Link href={`/dashboard/investors/${c.investorId}`} className="text-xs underline">Open client</Link>}
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr>
                      <th className="py-2 pr-3 text-left">Date</th><th className="py-2 pr-3 text-left">Type</th><th className="py-2 pr-3 text-left">Scheme</th>
                      <th className="py-2 pr-3 text-left">Folio</th><th className="py-2 pr-3 text-right">Amount</th><th className="py-2 text-left">RTA</th>
                    </tr></thead>
                    <tbody>
                      {c.lines.map((l, i) => (
                        <tr key={`${l.entryId}-${i}`}>
                          <td className="whitespace-nowrap py-2 pr-3 tabular-nums"><Link href={`/dashboard/business-entries/${l.entryId}`} className="hover:underline">{formatDate(l.date)}</Link></td>
                          <td className="whitespace-nowrap py-2 pr-3">{l.label ?? TYPE_LABEL[l.type] ?? humanise(l.type)}</td>
                          <td className="py-2 pr-3">{l.fromScheme ? `${l.fromScheme} → ${l.scheme ?? "—"}` : l.scheme ?? "—"}</td>
                          <td className="whitespace-nowrap py-2 pr-3 tabular-nums">{l.folio ?? "—"}</td>
                          <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{formatINR(l.amount)}</td>
                          <td className="py-2">{l.status === "confirmed" || l.status === "emailed"
                            ? <Badge tone={RTA_STATUS_TONE[l.rta]} raw>{RTA_STATUS_LABEL[l.rta] ?? l.rta}</Badge>
                            : <span className="text-xs text-muted-foreground">{humanise(l.status)}</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
