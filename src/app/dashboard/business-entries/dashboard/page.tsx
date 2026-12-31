import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ENTRY_STATUS_FLAG, ENTRY_STATUS_LABEL, offeredStatuses } from "@/lib/business/entry-options";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, Droplets, Filter, X } from "lucide-react";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { visibleClientOrOwnSql } from "@/lib/transactions/client-scope";
import { dataWallApplies } from "@/lib/investors/access";
import { formatDate, formatINR } from "@/lib/utils";
import { BUSINESS_TYPES, getBusinessSummary } from "@/lib/business/report";
import { ASSET_CLASS_LABELS, type AssetClass } from "@/lib/business/asset-class";
import { BUSINESS_ENTRY_STATUSES } from "@/db/schema/business_entries";
import { loadProductLabels } from "@/lib/business/dropdowns-server";
import { DateField } from "@/components/ui/DateField";
import { loadTenantLicense } from "@/lib/auth/license";
import { CLIENTWISE_FLAG, clientwiseHref } from "@/lib/business/clientwise";
import { FormSelect } from "@/components/ui/FormSelect";

export const dynamic = "force-dynamic";

const MANAGE_ROLES = ["owner", "branch_head", "rm", "back_office", "ops"];
const TXN_LABEL: Record<string, string> = { sip: "SIP", sip_topup: "SIP Top-Up", sip_stop: "SIP Stop", other: "Others", lumpsum: "Lumpsum", additional_purchase: "Add'l Purchase", switch: "Switch", stp: "STP", swp: "SWP", redemption: "Redemption" };

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

function fyBounds(now = new Date()): { fromISO: string; toISO: string; label: string } {
  const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { fromISO: `${y}-04-01`, toISO: iso(now), label: `FY ${y}–${String((y + 1) % 100).padStart(2, "0")}` };
}

const fmtDate = (iso: string) => formatDate(new Date(iso + "T00:00:00"));

function Bars({ rows, label, href }: { rows: Array<{ key: string; amount: number }>; label: (k: string) => string; href?: (k: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.amount));
  if (rows.length === 0) return <div className="text-xs text-muted-foreground py-4">No data.</div>;
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.key}>
          <div className="flex items-center justify-between text-xs mb-0.5">
            {href ? <Link href={href(r.key)} className="py-1 underline-offset-2 hover:underline" title={`${label(r.key)}, client-wise`}>{label(r.key)}</Link> : <span>{label(r.key)}</span>}
            {href ? <Link href={href(r.key)} className="py-1 tabular-nums font-medium underline-offset-2 hover:underline">{formatINR(r.amount)}</Link> : <span className="tabular-nums font-medium">{formatINR(r.amount)}</span>}
          </div>
          <div className="h-2 rounded-full bg-secondary overflow-hidden">
            <div className="h-full rounded-full bg-brand-cyan" style={{ width: `${Math.round((r.amount / max) * 100)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export default async function BusinessDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireSession();
  if (!session.roles.some((r) => MANAGE_ROLES.includes(r))) redirect("/dashboard");
  const sp = await searchParams;

  const fy = fyBounds();
  const fromISO = sp.from && ISO_RE.test(sp.from) ? sp.from : fy.fromISO;
  const toISO = sp.to && ISO_RE.test(sp.to) ? sp.to : fy.toISO;
  // A type key: built in or one the firm added. Always bound as a parameter.
  const product = sp.product && /^[a-z0-9_]{1,80}$/.test(sp.product) ? sp.product : null;
  const status = sp.status && (BUSINESS_ENTRY_STATUSES as readonly string[]).includes(sp.status) ? sp.status : null;
  const customRange = Boolean(sp.from || sp.to);

  const { summary, rmUsers, rmId, rmLocked, productLabels } = await withTenant(session.tenantId, async (tx) => {
    const rmUsers = (
      await tx.execute(sql`SELECT id, name FROM users WHERE tenant_id = ${session.tenantId}::uuid AND status = 'active' ORDER BY name`)
    ).rows as Array<{ id: string; name: string }>;
    // Only honour an rm filter that matches a real tenant user (avoids a bad ::uuid cast).
    // Under the data wall, the entries list's own-book rule: an RM is locked
    // to their own bookings; everyone sees only entries they booked or on
    // clients they may see. Without it, firm totals and any RM, as before.
    const wallOn = await dataWallApplies(tx, session);
    const seesAll = !wallOn || can(session.roles, "investor.view.all", session.permissions) || can(session.roles, "reports.business", session.permissions);
    const rmId = !seesAll ? session.userId : sp.rm && rmUsers.some((u) => u.id === sp.rm) ? sp.rm : null;
    const scope = wallOn ? await visibleClientOrOwnSql(tx, session, sql.raw("e.investor_id"), sql.raw("e.rm_id")) : undefined;
    const summary = await getBusinessSummary(tx, session.tenantId, { fromISO, toISO, rmId, productType: product, status, scope });
    return { summary, rmUsers, rmId, rmLocked: !seesAll, productLabels: await loadProductLabels(tx) };
  });

  // A bar opens the clients and lines behind it, on the same filters.
  const flags = (await loadTenantLicense(session.tenantId)).featureFlags;
  const detail = flags?.[CLIENTWISE_FLAG] === true;
  // The types behind a money figure, so the page it opens adds up to it.
  const drill = (extra: Record<string, string>) =>
    clientwiseHref({ from: fromISO, to: toISO, rm: rmId, product, status, txn: BUSINESS_TYPES, ...extra });
  const monthEnd = (m: string) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10); return d < toISO ? d : toISO; };
  const monthStart = (m: string) => (`${m}-01` > fromISO ? `${m}-01` : fromISO);

  const anyFilter = customRange || Boolean((rmId && !rmLocked) || product || status);
  const rangeLabel = customRange ? `${fmtDate(fromISO)} – ${fmtDate(toISO)}` : `${fy.label} (to date)`;

  return (
    <div className="space-y-6 max-w-6xl">
      <Link href="/dashboard/business-entries" className="text-sm text-muted-foreground hover:underline flex items-center gap-1">
        <ChevronLeft className="size-4" /> Back to entries
      </Link>
      <PageHeaderCard title={<>Business Dashboard</>} subtitle={<>Booked business for <span className="font-medium text-foreground">{rangeLabel}</span>. Redemptions, SWPs and SIP stops are not counted.</>} actions={<><Link href="/dashboard/business-entries/liquid" className="btn-secondary text-sm inline-flex items-center gap-1.5">
          <Droplets className="size-4" /> Liquid report
        </Link></>} />

      {/* Filters — server-rendered GET form (no client JS needed). */}
      <form method="get" className="card-surface p-4">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground mb-3">
          <Filter className="size-3.5" /> Filters
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
          <label className="block">
            <span className="text-xs text-muted-foreground">From date</span>
            <DateField name="from" defaultValue={fromISO} className="input-base mt-1" />
          </label>
          <label className="block">
            <span className="text-xs text-muted-foreground">To date</span>
            <DateField name="to" defaultValue={toISO} className="input-base mt-1" />
          </label>
          <div className="block">
            <span className="text-xs text-muted-foreground">User (RM)</span>
            <FormSelect
              key={rmId ?? ""}
              name="rm"
              defaultValue={rmId ?? ""}
              ariaLabel="User (RM)"
              className="mt-1"
              options={[{ value: "", label: "All users" }, ...rmUsers.map((u) => ({ value: u.id, label: u.name }))]}
            />
          </div>
          <label className="block">
            <span className="text-xs text-muted-foreground">Product</span>
            <select name="product" defaultValue={product ?? ""} className="input-base mt-1">
              <option value="">All products</option>
              {Object.entries(productLabels).map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-xs text-muted-foreground">Status</span>
            <select name="status" defaultValue={status ?? ""} className="input-base mt-1">
              <option value="">All active</option>
              {offeredStatuses(BUSINESS_ENTRY_STATUSES, flags?.[ENTRY_STATUS_FLAG] === true).map((s) => (
                <option key={s} value={s}>{ENTRY_STATUS_LABEL[s]}</option>
              ))}
            </select>
          </label>
          <div className="flex items-center gap-2">
            <button type="submit" className="btn-primary text-sm flex-1">Apply</button>
            {anyFilter && (
              <Link href="/dashboard/business-entries/dashboard" className="btn-secondary text-sm inline-flex items-center gap-1" title="Clear filters">
                <X className="size-4" />
              </Link>
            )}
          </div>
        </div>
      </form>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Total business" value={formatINR(summary.gross)} highlight href={detail ? drill({}) : undefined} />
        <Kpi label="SIP mobilised" value={formatINR(summary.sipAmount)} href={detail ? drill({ txn: "sip,sip_topup" }) : undefined} />
        <Kpi label="Entries" value={String(summary.entries)} />
        <Kpi label="Clients" value={String(summary.clients)} />
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="By asset class">
          <Bars rows={summary.byAssetClass} label={(k) => ASSET_CLASS_LABELS[k as AssetClass] ?? k} href={detail ? (k) => drill({ asset: k }) : undefined} />
        </Card>
        <Card title="By transaction type">
          <Bars rows={summary.byTxnType} label={(k) => TXN_LABEL[k] ?? k} href={detail ? (k) => drill({ txn: k }) : undefined} />
        </Card>
        <Card title="By product">
          <Bars rows={summary.byProduct} label={(k) => productLabels[k] ?? k} href={detail ? (k) => drill({ product: k }) : undefined} />
        </Card>
        <Card title="By month">
          <Bars rows={summary.byMonth.map((m) => ({ key: m.month, amount: m.amount }))} href={detail ? (k) => drill({ from: monthStart(k), to: monthEnd(k) }) : undefined} label={(k) => {
            const [y, mo] = k.split("-");
            return new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
          }} />
        </Card>
      </div>

      <Card title="Top clients">
        {summary.topClients.length === 0 ? (
          <div className="text-xs text-muted-foreground py-4">No data.</div>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {summary.topClients.map((c, i) => (
                <tr key={c.investorId ?? i} className="border-b last:border-0">
                  <td className="py-2 text-muted-foreground w-6 tabular-nums">{i + 1}</td>
                  <td className="py-2 font-medium">
                    {c.investorId ? <Link href={`/dashboard/investors/${c.investorId}`} className="hover:underline">{c.name}</Link> : c.name}
                  </td>
                  <td className="py-2 text-right tabular-nums font-medium">{formatINR(c.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function Kpi({ label, value, highlight, href }: { label: string; value: string; highlight?: boolean; href?: string }) {
  const cls = `card-surface block p-4 ${highlight ? "bg-brand-cyan-light/30" : ""}`;
  const inner = (
    <>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-bold mt-1 tabular-nums">{value}</div>
    </>
  );
  return href ? <Link href={href} className={`${cls} no-underline hover:no-underline`}>{inner}</Link> : <div className={cls}>{inner}</div>;
}
function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card-surface p-5">
      <h3 className="font-semibold text-sm mb-3">{title}</h3>
      {children}
    </div>
  );
}
