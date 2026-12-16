/**
 * NSE Orders — every order, XSIP and mandate the firm has sent to NSE MF
 * Invest from client pages, newest first, for the clients the viewer can see.
 * "Waiting" is what still needs the client (authorise / pay) or NSE's answer.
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

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const VIEWS: Array<[string, string]> = [["waiting", "Waiting"], ["problems", "Rejected / invalid"], ["mandates", "Mandates"], ["all", "All orders"]];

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
          : sql`TRUE`;
    const r = await tx.execute(sql`
      SELECT o.id, o.investor_id, i.name AS client_name, o.client_code, o.kind, o.scheme_name, o.to_scheme_name, o.payment_status, o.amount::text AS amount,
             o.units::text AS units, o.all_units, o.exchange_ref, o.status,
             COALESCE(o.error, o.exchange_remark) AS note,
             COALESCE(o.placed_at, o.created_at) AS at, u.name AS placed_by
        FROM nse_orders o
        JOIN investors i ON i.id = o.investor_id AND i.tenant_id = o.tenant_id
        LEFT JOIN users u ON u.id = o.placed_by
       WHERE o.tenant_id = ${session.tenantId}::uuid AND ${scope} AND ${filter}
       ORDER BY o.created_at DESC
       LIMIT 300`);
    return { orders: r.rows as OrderRow[], mandates: [] as MandateRow[] };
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
