/**
 * NSE Orders — every order, XSIP and mandate the firm has sent to NSE MF
 * Invest from client pages, newest first, for the clients the viewer can see.
 * "Waiting" is what still needs the client (authorise / pay) or NSE's answer.
 * "SIP instalments" is running SIPs by next instalment, with those NSE
 * reports nothing paid for a while first (tracked from NSE's reports, 0363).
 * Opened from Settings → Integrations → NSE MF Invest and from a client's panel.
 */

import Link from "next/link";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { investorScopeSql, requireInvestorView } from "@/lib/investors/access";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/common/EmptyState";
import { formatDate, formatMoney } from "@/lib/format";
import { buttonClass } from "@/components/ui/button-class";
import { sipLooksBehind } from "@/lib/nse/payloads";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const VIEWS: Array<[string, string]> = [["waiting", "Waiting"], ["sips", "SIP instalments"], ["problems", "Rejected / invalid"], ["mandates", "Mandates"], ["all", "All orders"]];

const TODAY = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const behind = (o: OrderRow) =>
  sipLooksBehind(
    { kind: o.kind, status: o.status, startDate: o.start_date, frequency: o.frequency, lastPaidDate: o.last_paid_date, pausedFrom: o.paused_from, trackedAt: o.tracked_at },
    TODAY()
  );

/** What NSE reported after the order, in one line. */
function progress(o: OrderRow): { text: string; warn?: boolean } | null {
  if (o.kind === "xsip" && o.status === "accepted") {
    if (behind(o)) return { text: `No instalment reported since ${formatDate(o.last_paid_date ?? o.start_date)}`, warn: true };
    if (o.paused_from) return { text: `Paused from ${formatDate(o.paused_from)}` };
    const bits = [o.next_due_date ? `Next ${formatDate(o.next_due_date)}` : null, o.instalments_paid != null ? `${o.instalments_paid} paid${o.amount_paid ? ` (${formatMoney(o.amount_paid)})` : ""}` : null].filter(Boolean);
    return bits.length ? { text: bits.join(" · ") } : null;
  }
  if (o.kind === "purchase" && o.allotted_units) return { text: `${Number(o.allotted_units).toLocaleString("en-IN", { maximumFractionDigits: 4 })} units allotted${o.allotted_on ? ` on ${formatDate(o.allotted_on)}` : ""}` };
  if (o.kind === "redemption" && o.payout_on) return { text: `${o.payout_amount ? formatMoney(o.payout_amount) : "Money"} paid out on ${formatDate(o.payout_on)}` };
  return null;
}

const KIND: Record<string, string> = { purchase: "Buy", redemption: "Redeem", xsip: "SIP", switch: "Switch", stp: "STP", swp: "SWP" };

function statusBadge(kind: string, status: string) {
  const sip = kind === "xsip" || kind === "stp" || kind === "swp";
  if (status === "placed") return <Badge tone="warning">{sip ? "Client to authorise" : kind === "purchase" ? "Client to authorise & pay" : "Client to authorise"}</Badge>;
  if (status === "accepted") return <Badge tone="success">{sip ? "Active" : "Valid"}</Badge>;
  if (status === "approved") return <Badge tone="success">Approved</Badge>;
  if (status === "pending") return <Badge tone="warning">Awaiting approval</Badge>;
  if (status === "rejected" || status === "invalid" || status === "failed") return <Badge tone="danger">{status === "failed" ? "Not registered" : status === "invalid" ? "Invalid" : "Rejected"}</Badge>;
  if (status === "cancelled") return <Badge tone="neutral">Cancelled</Badge>;
  return <Badge tone="info">Checking with NSE</Badge>;
}

type OrderRow = {
  id: string;
  investor_id: string | null;
  client_name: string | null;
  client_code: string;
  kind: string;
  to_scheme_name: string | null;
  payment_status: string | null;
  scheme_name: string | null;
  amount: string | null;
  units: string | null;
  all_units: boolean;
  exchange_ref: string | null;
  status: string;
  note: string | null;
  at: string;
  placed_by: string | null;
  start_date: string | null;
  frequency: string | null;
  next_due_date: string | null;
  instalments_paid: number | null;
  amount_paid: string | null;
  last_paid_date: string | null;
  paused_from: string | null;
  tracked_at: string | null;
  allotted_units: string | null;
  allotted_on: string | null;
  payout_amount: string | null;
  payout_on: string | null;
};

type MandateRow = {
  id: string;
  investor_id: string | null;
  client_name: string | null;
  client_code: string;
  mandate_id: string | null;
  mandate_type: string;
  amount: string;
  account_masked: string | null;
  bank_name: string | null;
  status: string;
  remark: string | null;
  at: string;
};

export default async function NseOrdersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await requireSession();
  requireInvestorView(session);
  const sp = await searchParams;
  const view = VIEWS.some(([k]) => k === one(sp.view)) ? one(sp.view) : "waiting";

  const { orders, mandates } = await withTenant(session.tenantId, async (tx) => {
    const scope = await investorScopeSql(tx, session, "i");
    if (view === "mandates") {
      const r = await tx.execute(sql`
        SELECT m.id, m.investor_id, i.name AS client_name, m.client_code, m.mandate_id, m.mandate_type, m.amount::text AS amount,
               m.account_masked, m.bank_name, m.status, m.remark, m.created_at AS at
          FROM nse_mandates m
          JOIN investors i ON i.id = m.investor_id AND i.tenant_id = m.tenant_id
         WHERE m.tenant_id = ${session.tenantId}::uuid AND ${scope}
         ORDER BY m.created_at DESC
         LIMIT 300`);
      return { orders: [] as OrderRow[], mandates: r.rows as MandateRow[] };
    }
    const filter =
      view === "waiting"
        ? sql`o.status IN ('submitting', 'unknown', 'placed')`
        : view === "problems"
          ? sql`o.status IN ('rejected', 'invalid') AND o.created_at > now() - interval '30 days'`
          : view === "sips"
            ? sql`o.kind = 'xsip' AND o.status = 'accepted'`
            : sql`TRUE`;
    const order = view === "sips" ? sql`o.next_due_date ASC NULLS LAST, o.created_at DESC` : sql`o.created_at DESC`;
    const r = await tx.execute(sql`
      SELECT o.id, o.investor_id, i.name AS client_name, o.client_code, o.kind, o.scheme_name, o.to_scheme_name, o.payment_status, o.amount::text AS amount,
             o.units::text AS units, o.all_units, o.exchange_ref, o.status,
             COALESCE(o.error, o.exchange_remark) AS note,
             COALESCE(o.placed_at, o.created_at) AS at,
             COALESCE(u.name, CASE WHEN o.placed_via = 'client_login' THEN 'The client' END) AS placed_by,
             o.start_date::text AS start_date, o.frequency, o.next_due_date::text AS next_due_date, o.instalments_paid,
             o.amount_paid::text AS amount_paid, o.last_paid_date::text AS last_paid_date, o.paused_from::text AS paused_from,
             o.tracked_at, o.allotted_units::text AS allotted_units, o.allotted_on::text AS allotted_on,
             o.payout_amount::text AS payout_amount, o.payout_on::text AS payout_on
        FROM nse_orders o
        JOIN investors i ON i.id = o.investor_id AND i.tenant_id = o.tenant_id
        LEFT JOIN users u ON u.id = o.placed_by
       WHERE o.tenant_id = ${session.tenantId}::uuid AND ${scope} AND ${filter}
       ORDER BY ${order}
       LIMIT 300`);
    const rows = r.rows as OrderRow[];
    // Behind first: the instalments to chase.
    if (view === "sips") rows.sort((a, b) => Number(behind(b)) - Number(behind(a)));
    return { orders: rows, mandates: [] as MandateRow[] };
  });

  return (
    <div className="space-y-4">
      <PageHeaderCard
        title="NSE Orders"
        actions={
          session.roles.includes("owner") ? (
            <Link href="/dashboard/nse-orders/link-clients" className={buttonClass("secondary")}>
              Link client codes
            </Link>
          ) : undefined
        }
      />
      <nav className="dash-seg w-fit" aria-label="View">
        {VIEWS.map(([k, label]) => (
          <Link key={k} href={`/dashboard/nse-orders?view=${k}`} aria-current={view === k ? "page" : undefined} className="dash-seg-item">
            {label}
          </Link>
        ))}
      </nav>

      <div className="card-surface overflow-x-auto p-0">
        {view === "mandates" ? (
          mandates.length === 0 ? (
            <EmptyState title="No mandates registered on NSE yet" description="Register one from a client's NSE section." />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="text-left">Date</th>
                  <th className="text-left">Client</th>
                  <th className="text-left">Mandate</th>
                  <th className="text-left">Bank</th>
                  <th className="text-right">Limit</th>
                  <th className="text-left">Status</th>
                </tr>
              </thead>
              <tbody>
                {mandates.map((m) => (
                  <tr key={m.id}>
                    <td className="whitespace-nowrap">{formatDate(m.at)}</td>
                    <td>
                      {m.investor_id ? <Link href={`/dashboard/investors/${m.investor_id}#nse`} className="link">{m.client_name}</Link> : m.client_name}
                      <div className="font-mono text-xs text-muted-foreground">{m.client_code}</div>
                    </td>
                    <td>
                      <span className="font-mono">{m.mandate_id ?? "—"}</span>
                      <div className="text-xs text-muted-foreground">{m.mandate_type === "E" ? "eNACH" : "Physical / scan"}</div>
                    </td>
                    <td>
                      {m.bank_name ?? "—"}
                      <div className="font-mono text-xs text-muted-foreground">{m.account_masked}</div>
                    </td>
                    <td className="text-right tabular-nums">{formatMoney(m.amount)}</td>
                    <td>
                      {statusBadge("mandate", m.status)}
                      {m.remark && m.status !== "approved" && <div className="mt-1 text-xs text-muted-foreground">{m.remark}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : orders.length === 0 ? (
          <EmptyState
            title={view === "waiting" ? "Nothing waiting on NSE" : "No orders here"}
            description="Orders are placed from a client's NSE section."
          />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="text-left">Date</th>
                <th className="text-left">Client</th>
                <th className="text-left">Order</th>
                <th className="text-right">Amount</th>
                <th className="text-left">Status</th>
                <th className="text-left">Placed by</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="whitespace-nowrap">{formatDate(o.at)}</td>
                  <td>
                    {o.investor_id ? <Link href={`/dashboard/investors/${o.investor_id}#nse`} className="link">{o.client_name}</Link> : o.client_name}
                    <div className="font-mono text-xs text-muted-foreground">{o.client_code}</div>
                  </td>
                  <td>
                    <span className="font-medium">{KIND[o.kind] ?? o.kind}</span> · {o.scheme_name}
                    {o.to_scheme_name ? <> → {o.to_scheme_name}</> : null}
                    {o.exchange_ref && <div className="font-mono text-xs text-muted-foreground">#{o.exchange_ref}</div>}
                  </td>
                  <td className="text-right tabular-nums whitespace-nowrap">
                    {o.all_units ? "All units" : o.units ? `${Number(o.units).toLocaleString("en-IN")} units` : formatMoney(o.amount)}
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-1">
                      {statusBadge(o.kind, o.status)}
                      {o.payment_status === "paid" && <Badge tone="success">Paid</Badge>}
                      {o.payment_status === "failed" && <Badge tone="danger">Payment failed</Badge>}
                      {(o.payment_status === "requested" || o.payment_status === "pending") && <Badge tone="warning">Payment pending</Badge>}
                    </div>
                    {o.note && o.status !== "accepted" && <div className="mt-1 text-xs text-muted-foreground">{o.note}</div>}
                    {(() => {
                      const p = progress(o);
                      return p ? <div className={`mt-1 text-xs ${p.warn ? "text-warning" : "text-muted-foreground"}`}>{p.text}</div> : null;
                    })()}
                  </td>
                  <td>{o.placed_by ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
