import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ExportButton } from "@/components/export/ExportButton";
import { sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { CalendarClock, AlertTriangle, IndianRupee, ShieldAlert, Shield } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap, can } from "@/lib/auth/rbac";
import { insuranceClientScopeSql, registerSeesAll } from "@/lib/insurance/register-access";
import { formatDate, formatINR } from "@/lib/utils";
import { StatusChips, type StatusChip } from "@/components/common/StatusChips";
import { ContactQuickActions } from "@/components/common/ContactQuickActions";
import { RenewAction } from "@/components/insurance/RenewAction";
import { PremiumPaid } from "@/components/insurance/policy-care/PremiumPaid";
import { RaiseRenewalRfq } from "@/components/insurance/RaiseRenewalRfq";
import { renewalRfqsOf, whyNotRenewable } from "@/lib/insurance/rfq/renewal";
import { mayRaiseRfq } from "@/lib/insurance/rfq/service";
import { ModuleTabs } from "@/components/common/ModuleTabs";
import Link from "next/link";
import { NotRenewedDialog } from "@/components/insurance/policy-care/NotRenewed";
import { buttonClass } from "@/components/ui/button-class";
import { POLICY_CARE_FLAG } from "@/lib/insurance/policy-care/core";
import { insuranceTabs, parseSegment, segmentTitle } from "@/lib/insurance/segment";
import { segmentTypeSql } from "@/lib/insurance/segment-sql";
import { lineChips, parseLine, policyLineSql } from "@/lib/insurance/line-filter";
import { lineSql } from "@/lib/insurance/book";
import { loadTenantLicense } from "@/lib/auth/license";
import { INSURANCE_DESK_FLAG } from "@/lib/auth/insurance-desk";
import { AdvancedFilterButton } from "@/components/filter/AdvancedFilterButton";
import { ADVANCED_FILTER_PARAM, decodeAdvancedFilter } from "@/lib/filter/url-ast";
import { astExistsCondition } from "@/lib/filter/embed";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";
import { staffLine } from "@/lib/insurance/staff-line";

export const dynamic = "force-dynamic";

const BUCKETS = ["overdue", "this_week", "next_30", "next_60", "next_90", "lapsing"] as const;
type Bucket = (typeof BUCKETS)[number];
const BUCKET_SQL: Record<Bucket, ReturnType<typeof sql>> = {
  overdue: sql`p.next_premium_due_date < current_date AND p.next_premium_due_date >= current_date - COALESCE(p.grace_period_days, 30)`,
  this_week: sql`p.next_premium_due_date BETWEEN current_date AND current_date + 7`,
  next_30: sql`p.next_premium_due_date BETWEEN current_date + 8 AND current_date + 30`,
  next_60: sql`p.next_premium_due_date BETWEEN current_date + 31 AND current_date + 60`,
  next_90: sql`p.next_premium_due_date BETWEEN current_date + 61 AND current_date + 90`,
  lapsing: sql`p.next_premium_due_date < current_date - COALESCE(p.grace_period_days, 30)`,
};
const BUCKET_LABEL: Record<Bucket, string> = { overdue: "Overdue (in grace)", this_week: "Due this week", next_30: "Due in 30 days", next_60: "31–60 days", next_90: "61–90 days", lapsing: "Lapsing (past grace)" };

export default async function RenewalsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireSession();
  requireCap(session.roles, "insurance.view", session.permissions);
  const seesAll = registerSeesAll(session);
  // Marking a policy renewed is a write — gate it honestly (was `… || true`,
  // which made everyone a "manager").
  const canManage = can(session.roles, "insurance.write", session.permissions);
  const sp = await searchParams;
  const bucket = (BUCKETS as readonly string[]).includes(sp.bucket ?? "") ? (sp.bucket as Bucket) : "this_week";
  const segment = parseSegment(sp.segment);
  const own = staffLine(session), line = own ? null : parseLine(sp.line);
  const flags = (await loadTenantLicense(session.tenantId, session.roles)).featureFlags;
  const lineChipsOn = !own && segment !== "life" && flags?.[INSURANCE_DESK_FLAG] === true;
  // Two more months ahead, and a renewal can end as a new policy or as lost (lib/insurance/policy-care).
  const care = flags?.[POLICY_CARE_FLAG] === true;
  const bothLines = segmentTypeSql(sql`p.policy_type`, segment);
  const onSide = sql`${bothLines} AND ${policyLineSql(sql`p.policy_type`, line)}`;
  const advancedFilter = decodeAdvancedFilter(sp[ADVANCED_FILTER_PARAM]);

  const canRfq = await mayRaiseRfq(session);

  const data = await withTenant(session.tenantId, async (tx) => {
    // Own-book slice for non-managers. The counts query has no investor join
    // (sub-select on investor_id); the rows query joins investors as `i`.
    const countScope = seesAll
      ? sql``
      : sql` AND (p.sold_by_user_id = ${session.userId}::uuid OR p.investor_id IN (SELECT id FROM investors WHERE rm_id = ${session.userId}::uuid))`;
    const rowScope = seesAll
      ? sql``
      : sql` AND (p.sold_by_user_id = ${session.userId}::uuid OR i.rm_id = ${session.userId}::uuid)`;
    // Both: only policies whose client is in the viewer's client scope.
    const clientScope = await insuranceClientScopeSql(tx, session, sql`p.investor_id`, sql`p.policy_type`);
    const advanced = advancedFilter ? sql` AND ${astExistsCondition(advancedFilter, "insurance", sql`p.id`)}` : sql``;
    const counts = (await tx.execute(sql`
      SELECT
        COUNT(*) FILTER (WHERE ${BUCKET_SQL.overdue})::int AS overdue,
        COUNT(*) FILTER (WHERE ${BUCKET_SQL.this_week})::int AS this_week,
        COUNT(*) FILTER (WHERE ${BUCKET_SQL.next_30})::int AS next_30,
        COUNT(*) FILTER (WHERE ${BUCKET_SQL.next_60})::int AS next_60,
        COUNT(*) FILTER (WHERE ${BUCKET_SQL.next_90})::int AS next_90,
        COUNT(*) FILTER (WHERE ${BUCKET_SQL.lapsing})::int AS lapsing,
        COALESCE(SUM(p.annual_premium::numeric) FILTER (WHERE ${BUCKET_SQL.overdue} OR ${BUCKET_SQL.this_week} OR ${BUCKET_SQL.next_30}), 0)::numeric AS due_premium
      FROM insurance_policies p
      WHERE p.tenant_id = ${session.tenantId}::uuid AND p.status = 'active' AND p.renews_here AND p.next_premium_due_date IS NOT NULL${countScope} AND ${clientScope} AND ${onSide}${advanced}
    `)).rows[0] as any;

    // The line chips count the bucket that is open, both lines.
    const byLine = !lineChipsOn ? [] : (await tx.execute(sql`
      SELECT ${lineSql("p")} AS line, COUNT(*)::int AS c FROM insurance_policies p
      WHERE p.tenant_id = ${session.tenantId}::uuid AND p.status = 'active' AND p.renews_here AND p.next_premium_due_date IS NOT NULL AND (${BUCKET_SQL[bucket]})${countScope} AND ${clientScope} AND ${bothLines}${advanced}
      GROUP BY 1
    `)).rows as Array<{ line: string | null; c: number }>;

    const rows = (await tx.execute(sql`
      SELECT p.id, p.plan_name, p.insurer, p.policy_number, p.next_premium_due_date, p.annual_premium::numeric AS annual_premium,
             p.premium_frequency, p.grace_period_days, p.status, p.policy_type, p.next_premium_due_date::text AS due_on, i.name AS client, i.phone, i.whatsapp_phone, i.email
      FROM insurance_policies p LEFT JOIN investors i ON i.id = p.investor_id
      WHERE p.tenant_id = ${session.tenantId}::uuid AND p.status = 'active' AND p.renews_here AND p.next_premium_due_date IS NOT NULL AND (${BUCKET_SQL[bucket]})${rowScope} AND ${clientScope} AND ${onSide}${advanced}
      ORDER BY p.next_premium_due_date ASC
      LIMIT 300
    `)).rows as any[];
    const advancedOptions = await loadAdvancedFilterOptions(
      tx, "insurance", "p",
      sql`p.tenant_id = ${session.tenantId}::uuid AND p.status = 'active' AND p.renews_here AND p.next_premium_due_date IS NOT NULL${countScope} AND ${clientScope} AND ${onSide}`,
    );
    const rfqs = canRfq ? await renewalRfqsOf(tx, session.tenantId, rows.map((r) => r.id)) : null;
    return { counts, rows, byLine, advancedOptions, rfqs };
  });

  const c = data.counts ?? {};
  const shownBuckets = BUCKETS.filter((b) => care || (b !== "next_60" && b !== "next_90"));
  // No bucket was chosen and the filter matches nothing due this week: open the
  // first bucket that holds its matches.
  if (advancedFilter && !sp.bucket && !data.rows.length) {
    const hit = shownBuckets.find((b) => Number(c[b] ?? 0) > 0);
    if (hit) redirect(`/dashboard/insurance/renewals?${new URLSearchParams({ ...(sp as Record<string, string>), bucket: hit })}`);
  }
  const chips: StatusChip[] = [
    { value: "overdue", label: BUCKET_LABEL.overdue, count: Number(c.overdue ?? 0), tone: "rose" },
    { value: "this_week", label: BUCKET_LABEL.this_week, count: Number(c.this_week ?? 0), tone: "amber" },
    { value: "next_30", label: BUCKET_LABEL.next_30, count: Number(c.next_30 ?? 0), tone: "sky" },
    ...(care ? (["next_60", "next_90"] as const).map((b) => ({ value: b, label: BUCKET_LABEL[b], count: Number(c[b] ?? 0), tone: "sky" as const })) : []),
    { value: "lapsing", label: BUCKET_LABEL.lapsing, count: Number(c.lapsing ?? 0), tone: "rose" },
  ];

  return (
    <div className="space-y-6 max-w-6xl">
      <PageHeaderCard title={<><CalendarClock className="size-6 text-muted-foreground" /> {segmentTitle(segment, "Renewals", "Insurance Renewals")}</>} actions={<ExportButton module="insurance-renewals" params={segment ? { segment } : undefined} />} />

      <ModuleTabs tabs={insuranceTabs(segment)} />

      <StatusChips basePath="/dashboard/insurance/renewals" paramKey="bucket" current={bucket} params={sp} chips={chips} />
      {lineChipsOn && <StatusChips basePath="/dashboard/insurance/renewals" paramKey="line" current={line ?? ""} params={sp} chips={lineChips(data.byLine)} />}

      <AdvancedFilterButton subject="insurance" fieldOptions={data.advancedOptions} />

      <div className="card-surface table-scroll">
        {data.rows.length === 0 ? (
          <div className="p-12 text-center text-sm text-muted-foreground">No policies in “{BUCKET_LABEL[bucket]}”. 🎉</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground border-b sticky top-0 z-10 bg-card">
              <tr>
                <th className="text-left px-4 py-2 font-medium">Client</th>
                <th className="text-left py-2 font-medium">Policy</th>
                <th className="text-left py-2 font-medium">Due date</th>
                <th className="text-right py-2 font-medium">Premium</th>
                <th className="text-left py-2 font-medium pl-3">Freq</th>
                <th className="text-right py-2 font-medium pr-4">Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((p) => {
                const overdue = p.next_premium_due_date && new Date(p.next_premium_due_date).getTime() < Date.now();
                const first = String(p.client ?? "").split(" ")[0];
                return (
                  <tr key={p.id} className="border-b last:border-0 hover:bg-secondary/40">
                    <td className="px-4 py-2.5 font-medium">{p.client ?? "—"}</td>
                    <td className="py-2.5 text-xs"><div>{care ? <Link href={`/dashboard/insurance/${p.id}`} className="font-medium hover:underline">{p.plan_name}</Link> : p.plan_name}</div><div className="text-2xs text-muted-foreground">{p.insurer}{p.policy_number ? ` · ${p.policy_number}` : ""}</div></td>
                    <td className={`py-2.5 text-xs whitespace-nowrap ${overdue ? "text-rose-700 font-semibold" : ""}`}>{p.next_premium_due_date ? formatDate(p.next_premium_due_date) : "—"}</td>
                    <td className="py-2.5 text-right tabular-nums">{p.annual_premium ? formatINR(Number(p.annual_premium)) : "—"}</td>
                    <td className="py-2.5 text-xs capitalize pl-3">{String(p.premium_frequency).replace(/_/g, " ")}</td>
                    <td className="py-2.5 pr-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <ContactQuickActions phone={p.whatsapp_phone || p.phone} email={p.email} message={`Dear ${first}, a gentle reminder that your ${p.insurer} policy premium is due on ${p.next_premium_due_date ? formatDate(p.next_premium_due_date) : "soon"}. Happy to help you pay it on time.`} subject="Premium renewal reminder" show={["whatsapp", "call"]} />
                        {data.rfqs && (data.rfqs.has(p.id) || !whyNotRenewable({ status: p.status, policyType: p.policy_type, nextPremiumDueDate: p.due_on })) && <RaiseRenewalRfq policyId={p.id} raised={data.rfqs.get(p.id) ?? null} />}
                        {care && canManage && <Link href={`/dashboard/insurance/new?renew=${p.id}`} className={buttonClass("secondary", "sm")}>Record new policy</Link>}
                        {care ? <PremiumPaid policyId={p.id} frequency={p.premium_frequency} dueOn={p.due_on} /> : <RenewAction policyId={p.id} frequency={p.premium_frequency} nextDue={p.next_premium_due_date} />}
                        {care && canManage && p.premium_frequency !== "single" && <NotRenewedDialog policyId={p.id} policy={[p.client, p.plan_name, p.policy_number].filter(Boolean).join(" · ")} />}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function Kpi({ icon: Icon, label, value, tone }: { icon: any; label: string; value: string; tone?: "rose" | "amber" | "emerald" }) {
  const color = tone === "rose" ? "text-rose-600" : tone === "amber" ? "text-amber-600" : tone === "emerald" ? "text-emerald-600" : "text-foreground";
  return (
    <div className="card-surface p-4">
      <div className="flex items-center justify-between"><span className="text-xs text-muted-foreground">{label}</span><Icon className="size-3.5 text-muted-foreground" /></div>
      <div className={`text-2xl font-bold mt-1 tabular-nums ${color}`}>{value}</div>
    </div>
  );
}
