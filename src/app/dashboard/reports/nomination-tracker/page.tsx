import Link from "next/link";
import { sql } from "drizzle-orm";
import { ShieldCheck, AlertTriangle, UserX, IndianRupee } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { seesAmounts } from "@/lib/auth/money-access";
import { formatINR } from "@/lib/utils";
import { needsNomineeSql } from "@/lib/investors/type-rules";
import { canNominate } from "@/lib/investors/client-types";
import { LIST_LIMIT } from "@/lib/reports/access";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { openWorklist } from "@/components/reports/worklist/scope";
import { WorklistFilterBar } from "@/components/reports/worklist/WorklistFilterBar";
import { WorklistTable, type WorklistColumn, type WorklistRow } from "@/components/reports/worklist/WorklistTable";
import { countLabel } from "@/components/reports/worklist/sort";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
type Row = {
  id: string;
  name: string;
  segment_tag: string | null;
  rm_id: string | null;
  kyc_status: string | null;
  investor_category: string | null;
  needs_nominee: boolean | null;
  aum: string | number | null;
};

const ALLOWED = ["owner", "compliance", "branch_head", "back_office", "ops"];

function formatCr(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  return formatINR(n);
}

const COLUMNS: WorklistColumn[] = [
  { key: "client", label: "Client" },
  { key: "segment", label: "Segment" },
  { key: "kyc", label: "KYC" },
  { key: "rm", label: "RM" },
  { key: "aum", label: "AUM", align: "right" },
  { key: "action", label: "Action", align: "right", sortable: false },
];

const EXPORT_COLUMNS = [
  { key: "client", label: "Client" },
  { key: "segment", label: "Segment" },
  { key: "kyc", label: "KYC" },
  { key: "rm", label: "RM" },
  { key: "aum", label: "AUM" },
];

/**
 * Nomination compliance tracker — SEBI mandates a nominee (or an explicit
 * opt-out) on every folio. This surfaces clients missing a nominee, prioritised
 * by AUM so the biggest compliance + succession gaps get chased first.
 *
 * Rows follow the viewer's client access + the RM / Branch filter
 * (components/reports/worklist/scope.ts) — a branch head sees their branch.
 */
export default async function NominationTrackerPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await requireSession();
  const amounts = seesAmounts(session);
  const withAmounts = <T extends { key: string }>(cols: T[]) => (amounts ? cols : cols.filter((c) => c.key !== "aum"));
  if (!session.roles.some((r) => ALLOWED.includes(r))) {
    return (
      <div className="max-w-2xl mx-auto mt-12 card-surface p-8 text-center">
        <AlertTriangle className="size-8 text-warning mx-auto" />
        <h1 className="page-title mt-3">Not available for your role</h1>
      </div>
    );
  }
  const sp = await searchParams;

  const data = await withTenant(
    session.tenantId,
    async (tx) => {
      const wl = await openWorklist(tx, session, sp);
      const rowsRes = await tx.execute(sql`
        SELECT i.id, i.name, i.segment_tag, i.rm_id, i.kyc_status,
               i.nominee_name, i.investor_category, ${needsNomineeSql("i")} AS needs_nominee,
               COALESCE(SUM(f.aum::numeric), 0) AS aum
        FROM investors i
        LEFT JOIN folios f ON f.investor_id = i.id AND f.closed_at IS NULL
        WHERE i.tenant_id = ${session.tenantId} AND i.deleted_at IS NULL AND ${wl.inv("i.id")}
        GROUP BY i.id, i.name, i.segment_tag, i.rm_id, i.kyc_status, i.nominee_name
      `);
      const rmRes = await tx.execute(sql`SELECT id, name FROM users WHERE tenant_id = ${session.tenantId}`);
      return {
        rows: rowsRes.rows as unknown as Row[],
        rms: rmRes.rows as Array<{ id: string; name: string }>,
        wl,
        options: await wl.filterOptions(),
      };
    },
    { userId: session.userId, branchId: session.branchId, roles: session.roles }
  );

  const rmName = new Map<string, string>();
  for (const r of data.rms) rmName.set(r.id, r.name);

  // Only individuals nominate (SEBI): an HUF, a minor or an entity is not
  // counted, and a recorded opt-out is not a gap (lib/investors/type-rules).
  const nominating = data.rows.filter((r) => canNominate(r.investor_category));
  const total = nominating.length;
  const withNominee = nominating.filter((r) => r.needs_nominee !== true).length;
  const missing = nominating
    .filter((r) => r.needs_nominee === true)
    .map((r) => ({
      id: r.id,
      name: r.name,
      segment: r.segment_tag,
      kyc: r.kyc_status,
      rm: r.rm_id ? rmName.get(r.rm_id) ?? "Unknown RM" : "Unassigned",
      aum: amounts ? Number(r.aum ?? 0) : 0,
    }))
    .sort((a, b) => b.aum - a.aum);

  const missingCount = missing.length;
  const coverage = total > 0 ? (withNominee / total) * 100 : 100;
  const aumMissing = missing.reduce((s, m) => s + m.aum, 0);
  const shown = missing.slice(0, LIST_LIMIT);
  const kycLabel = (k: string | null) => (k ?? "—").replace(/_/g, " ");

  const tableRows: WorklistRow[] = shown.map((m) => ({
    id: m.id,
    sort: { client: m.name, segment: m.segment, kyc: m.kyc, rm: m.rm, aum: m.aum },
    cells: {
      client: (
        <Link href={`/dashboard/investors/${m.id}`} className="font-medium hover:underline">
          {m.name}
        </Link>
      ),
      segment: <span className="text-xs text-muted-foreground">{m.segment ?? "—"}</span>,
      kyc: <span className="text-2xs capitalize text-muted-foreground">{kycLabel(m.kyc)}</span>,
      rm: <span className="text-xs text-muted-foreground">{m.rm}</span>,
      aum: formatINR(m.aum),
      action: (
        <Link href={`/dashboard/investors/${m.id}`} className="inline-flex items-center gap-1 text-xs text-primary font-semibold hover:underline">
          Add nominee →
        </Link>
      ),
    },
  }));
  const exportRows = shown.map((m) => ({ client: m.name, segment: m.segment, kyc: kycLabel(m.kyc), rm: m.rm, aum: m.aum }));

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1 className="page-title">
          <ShieldCheck className="size-6 text-muted-foreground" /> Nomination Compliance
        </h1>
        {missingCount > 0 && <ReportExportButtons rows={exportRows} columns={withAmounts(EXPORT_COLUMNS)} filename="nomination-missing" />}
      </div>

      <WorklistFilterBar reportKey="nomination-tracker" reportTitle="Nomination Compliance" options={data.options} rmId={data.wl.filters.rmId} branchId={data.wl.filters.branchId} />

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="kpi-card">
          <div className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground">Clients</div>
          <div className="text-2xl font-bold mt-1.5 tabular-nums">{total}</div>
        </div>
        <div className="kpi-card">
          <div className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground">Coverage</div>
          <div className={`text-2xl font-bold mt-1.5 tabular-nums ${coverage >= 95 ? "text-success" : coverage >= 80 ? "text-warning" : "text-destructive"}`}>
            {coverage.toFixed(0)}%
          </div>
          <div className="text-2xs mt-0.5 text-muted-foreground">{withNominee} with nominee</div>
        </div>
        <div className="kpi-card">
          <div className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground flex items-center gap-1.5">
            <UserX className="size-4" /> Missing nominee
          </div>
          <div className="text-2xl font-bold mt-1.5 tabular-nums text-destructive">{missingCount}</div>
        </div>
        <div className="kpi-card">
          <div className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground flex items-center gap-1.5">
            <IndianRupee className="size-4" /> AUM exposed
          </div>
          <div className="text-2xl font-bold mt-1.5 tabular-nums">{amounts ? formatCr(aumMissing) : "—"}</div>
          <div className="text-2xs mt-0.5 text-muted-foreground">no nominee on record</div>
        </div>
      </div>

      {missingCount === 0 ? (
        <div className="card-surface p-8 text-center">
          <ShieldCheck className="size-8 text-success mx-auto" />
          <h2 className="text-lg font-semibold mt-3">Every client has a nominee 🎉</h2>
          <p className="text-muted-foreground text-sm mt-1">Full nomination coverage — nothing to chase.</p>
        </div>
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="border-b px-4 py-2.5 text-sm font-medium flex items-center justify-between gap-3">
            <span>Missing nominee — by AUM</span>
            <span className="text-xs font-normal text-muted-foreground">{countLabel(shown.length, missingCount, "client")}</span>
          </div>
          <WorklistTable columns={withAmounts(COLUMNS)} rows={tableRows} />
        </div>
      )}
    </div>
  );
}
