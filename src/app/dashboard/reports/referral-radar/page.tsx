import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Referral Radar — the referral growth engine, both halves:
 *
 *   1. LIKELY REFERRERS — happy, sticky clients most worth asking for an intro
 *      RIGHT NOW. Transparent scorecard: active SIPs (+2), AUM at/above the
 *      book's median (+1), tenure ≥ 1 year (+1), has referred before (+1).
 *      Clients with a "Referral ask:" task created in the last 90 days are
 *      suppressed so the same person isn't hounded every week.
 *   2. REFERRAL LEADERBOARD — clients who already sent business, with conversion
 *      outcomes and the appreciation (gifts) shown against what they gave.
 *
 * Referrals are the #1 growth channel for Indian MFDs — this page turns the
 * book into a proactive ask-worklist instead of waiting for intros to happen.
 *
 * Rows follow the viewer's client access + the RM / Branch filter
 * (components/reports/worklist/scope.ts); both lists show every row up to
 * LIST_LIMIT and say how many there are.
 */

import Link from "next/link";
import { sql } from "drizzle-orm";
import { Radar, Trophy, Users, TrendingUp, Percent, CalendarClock } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { users } from "@/db/schema";
import { formatINR } from "@/lib/utils";
import { LIST_LIMIT } from "@/lib/reports/access";
import { ReferralAskButton } from "@/components/reports/ReferralAskButton";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { legacySeesAll, openWorklist } from "@/components/reports/worklist/scope";
import { WorklistFilterBar } from "@/components/reports/worklist/WorklistFilterBar";
import { WorklistTable, type WorklistColumn, type WorklistRow } from "@/components/reports/worklist/WorklistTable";
import { countLabel } from "@/components/reports/worklist/sort";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;

type LikelyRow = {
  id: string;
  name: string;
  aum: string | number;
  rm_id: string | null;
  created_at: string;
  active_sips: number;
  referred_before: boolean;
  score: number;
  total: number;
};

type LeaderRow = {
  investor_id: string;
  name: string | null;
  referrals_given: number;
  converted: number;
  latest_referral: string;
  gift_total: string | number;
  total: number;
};

const LIKELY_COLUMNS: WorklistColumn[] = [
  { key: "client", label: "Client" },
  { key: "aum", label: "AUM", align: "right" },
  { key: "sips", label: "Active SIPs", align: "right" },
  { key: "tenure", label: "Tenure", align: "right" },
  { key: "referred", label: "Referred before" },
  { key: "score", label: "Score", align: "right" },
  { key: "action", label: "Action", align: "right", sortable: false },
];

const LIKELY_EXPORT = [
  { key: "client", label: "Client" },
  { key: "rm", label: "RM" },
  { key: "aum", label: "AUM" },
  { key: "sips", label: "Active SIPs" },
  { key: "tenure", label: "Tenure (years)" },
  { key: "referred", label: "Referred before" },
  { key: "score", label: "Score" },
];

const LEADER_COLUMNS: ReportColumn[] = [
  { key: "rank", label: "#", format: "number" },
  { key: "client", label: "Client", link: { base: "/dashboard/investors/", idKey: "__client" } },
  { key: "given", label: "Referrals given", format: "number" },
  { key: "converted", label: "Converted", format: "number" },
  { key: "latest", label: "Latest referral", format: "date" },
  { key: "gifts", label: "Appreciation given", format: "inr" },
];

export default async function ReferralRadarPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await requireSession();
  requireAny(
    session.roles,
    ["reports.business", "reports.team", "investor.view.all", "investor.view.assigned"],
    session.permissions
  );
  const sp = await searchParams;

  const data = await withTenant(
    session.tenantId,
    async (tx) => {
      const wl = await openWorklist(tx, session, sp, { seesAll: legacySeesAll(session) });

      // ── 1. Likely referrers — ONE set-based query, no N+1 ─────────────────
      // Scorecard: +2 active SIPs, +1 AUM ≥ the book's median, +1 tenure ≥ 1yr,
      // +1 referred before. Suppress anyone with a recent "Referral ask:" task.
      const likely = await tx.execute(sql`
        WITH book AS (
          SELECT i.id, i.name, COALESCE(i.aum, 0)::numeric AS aum, i.rm_id, i.created_at
          FROM investors i
          WHERE i.status = 'active' AND i.deleted_at IS NULL AND ${wl.inv("i.id")}
        ),
        med AS (
          SELECT COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY aum), 0) AS median_aum
          FROM book
        ),
        scored AS (
          SELECT
            b.id, b.name, b.aum, b.rm_id, b.created_at, m.median_aum,
            (SELECT count(*)::int FROM sips s
               WHERE s.investor_id = b.id AND s.status = 'active') AS active_sips,
            EXISTS (SELECT 1 FROM leads l
                      WHERE l.referred_by_investor_id = b.id) AS referred_before
          FROM book b CROSS JOIN med m
          WHERE NOT EXISTS (
            SELECT 1 FROM tasks t
            WHERE (t.related_investor_id = b.id OR t.subject_id = b.id)
              AND t.title ILIKE 'Referral ask:%'
              AND t.created_at >= now() - interval '90 days'
              AND t.deleted_at IS NULL
          )
        )
        SELECT *, count(*) OVER ()::int AS total FROM (
          SELECT
            s.id, s.name, s.aum, s.rm_id, s.created_at, s.active_sips, s.referred_before,
            (
              (s.active_sips >= 1)::int * 2
              + (s.aum > 0 AND s.aum >= s.median_aum)::int
              + (s.created_at <= now() - interval '1 year')::int
              + s.referred_before::int
            ) AS score
          FROM scored s
        ) ranked
        WHERE score >= 1
        ORDER BY score DESC, aum DESC
        LIMIT ${LIST_LIMIT}
      `);

      // ── 2. Referral leaderboard — who already sent business ───────────────
      const leaders = await tx.execute(sql`
        SELECT
          l.referred_by_investor_id AS investor_id,
          i.name AS name,
          COUNT(*)::int AS referrals_given,
          COUNT(*) FILTER (WHERE l.converted_investor_id IS NOT NULL)::int AS converted,
          MAX(l.created_at) AS latest_referral,
          COALESCE(g.gift_total, 0)::numeric AS gift_total,
          count(*) OVER ()::int AS total
        FROM leads l
        LEFT JOIN investors i
          ON i.id = l.referred_by_investor_id AND i.deleted_at IS NULL
        LEFT JOIN (
          SELECT investor_id, SUM(amount)::numeric AS gift_total
          FROM client_gifts GROUP BY investor_id
        ) g ON g.investor_id = l.referred_by_investor_id
        WHERE l.referred_by_investor_id IS NOT NULL AND ${wl.inv("l.referred_by_investor_id")}
        GROUP BY l.referred_by_investor_id, i.name, g.gift_total
        ORDER BY referrals_given DESC, converted DESC, latest_referral DESC
        LIMIT ${LIST_LIMIT}
      `);

      // ── KPI strip — the referral channel at a glance ───────────────────────
      // A referral lead counts when the viewer may see the lead, or the client who referred it.
      const kpi = (
        await tx.execute(sql`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE l.converted_investor_id IS NOT NULL)::int AS converted,
            COUNT(*) FILTER (WHERE l.created_at >= now() - interval '90 days')::int AS last_90
          FROM leads l
          WHERE (l.referred_by_investor_id IS NOT NULL OR l.source IN ('referral', 'existing_client'))
            AND (${wl.lead("l.id")} OR (l.referred_by_investor_id IS NOT NULL AND ${wl.inv("l.referred_by_investor_id")}))
        `)
      ).rows[0] as Record<string, unknown> | undefined;

      const rmRows = await tx.select({ id: users.id, name: users.name }).from(users);
      const rmMap = new Map(rmRows.map((r) => [r.id, r.name]));

      return {
        likely: likely.rows as unknown as LikelyRow[],
        leaders: leaders.rows as unknown as LeaderRow[],
        kpi,
        rmMap,
        wl,
        options: await wl.filterOptions(),
      };
    },
    { userId: session.userId, branchId: session.branchId, roles: session.roles }
  );

  const totalReferrals = Number(data.kpi?.total ?? 0);
  const convertedReferrals = Number(data.kpi?.converted ?? 0);
  const last90 = Number(data.kpi?.last_90 ?? 0);
  const conversionPct = totalReferrals > 0 ? Math.round((convertedReferrals / totalReferrals) * 100) : null;
  const likelyTotal = Number(data.likely[0]?.total ?? 0);
  const leaderTotal = Number(data.leaders[0]?.total ?? 0);

  const tenureYears = (createdAt: string) => (Date.now() - new Date(createdAt).getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  const rmName = (id: string | null) => (id ? data.rmMap.get(id) ?? null : null);

  const signalsFor = (r: LikelyRow): string[] => {
    const out: string[] = [];
    const yrs = tenureYears(r.created_at);
    if (r.active_sips >= 1) out.push(`${r.active_sips} active SIP${r.active_sips > 1 ? "s" : ""} — committed, recurring investor`);
    if (Number(r.aum) > 0) out.push(`AUM ${formatINR(Number(r.aum))}`);
    if (yrs >= 1) out.push(`Client for ${yrs.toFixed(1)} years`);
    if (r.referred_before) out.push("Has referred before — proven advocate");
    return out;
  };

  const likelyRows: WorklistRow[] = data.likely.map((r) => {
    const yrs = tenureYears(r.created_at);
    return {
      id: r.id,
      sort: { client: r.name, aum: Number(r.aum), sips: r.active_sips, tenure: yrs, referred: r.referred_before ? 1 : 0, score: r.score },
      cells: {
        client: (
          <>
            <Link href={`/dashboard/investors/${r.id}`} className="font-medium hover:underline">
              {r.name}
            </Link>
            <div className="text-2xs text-muted-foreground">{rmName(r.rm_id) ?? "—"}</div>
          </>
        ),
        aum: Number(r.aum) > 0 ? formatINR(Number(r.aum)) : "—",
        sips: r.active_sips,
        tenure: `${yrs.toFixed(1)} yrs`,
        referred: r.referred_before ? (
          <span className="chip border border-success/30 bg-success/10 text-success text-2xs">Proven advocate</span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
        score: (
          <span className="inline-flex items-center justify-center min-w-7 px-1.5 py-0.5 rounded-full bg-success/10 text-success text-xs font-bold tabular-nums">
            {r.score}
          </span>
        ),
        action: <ReferralAskButton investorId={r.id} investorName={r.name} rmId={r.rm_id} signals={signalsFor(r)} />,
      },
    };
  });
  const likelyExport = data.likely.map((r) => ({
    client: r.name,
    rm: rmName(r.rm_id),
    aum: Number(r.aum),
    sips: r.active_sips,
    tenure: Math.round(tenureYears(r.created_at) * 10) / 10,
    referred: r.referred_before ? "Yes" : "No",
    score: r.score,
  }));

  const leaderRows = data.leaders.map((r, i) => ({
    rank: i + 1,
    client: r.name ?? "Former client",
    __client: r.name ? r.investor_id : null,
    given: r.referrals_given,
    converted: r.converted,
    latest: r.latest_referral ? new Date(r.latest_referral).toISOString() : null,
    gifts: Number(r.gift_total) > 0 ? Number(r.gift_total) : null,
  }));

  return (
    <div className="space-y-6 max-w-7xl">
      <PageHeaderCard
        title={<><Radar className="size-6 text-success" /> Referral Radar</>}
        actions={<ReportExportButtons rows={likelyExport} columns={LIKELY_EXPORT} filename="referral-radar-likely" />}
      />

      <WorklistFilterBar reportKey="referral-radar" reportTitle="Referral Radar" options={data.options} rmId={data.wl.filters.rmId} branchId={data.wl.filters.branchId} />

      {/* KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat icon={Users} label="Referral leads (all-time)" value={String(totalReferrals)} />
        <Stat icon={TrendingUp} label="Converted" value={String(convertedReferrals)} tone="success" />
        <Stat icon={Percent} label="Conversion" value={conversionPct == null ? "—" : `${conversionPct}%`} tone="success" />
        <Stat icon={CalendarClock} label="Referrals last 90d" value={String(last90)} />
      </div>

      {/* ── 1. Likely referrers ─────────────────────────────────────────────── */}
      <div className="card-surface overflow-hidden">
        <div className="px-4 py-3 border-b bg-secondary/30 flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h2 className="font-semibold text-sm flex items-center gap-2">
              <Radar className="size-4 text-success" /> Clients most likely to refer right now
            </h2>
            <p className="text-2xs text-muted-foreground mt-0.5">
              Scored on active SIPs (+2), AUM at/above the book&apos;s median (+1), tenure ≥ 1 year (+1), referred
              before (+1). Clients asked in the last 90 days are hidden.
            </p>
          </div>
          {likelyTotal > 0 && <span className="text-xs text-muted-foreground">{countLabel(data.likely.length, likelyTotal, "client")}</span>}
        </div>
        <WorklistTable
          columns={LIKELY_COLUMNS}
          rows={likelyRows}
          empty={
            <div className="p-12 text-center text-sm text-muted-foreground">
              <Radar className="size-8 mx-auto text-muted-foreground/50" />
              <div className="mt-2 font-medium">No likely referrers to surface right now.</div>
              <p className="mt-2 text-xs max-w-md mx-auto">
                This list fills up as clients build tenure, run active SIPs and grow AUM — or drains while
                recent “Referral ask” tasks are still open (asked clients are hidden for 90 days).
              </p>
            </div>
          }
        />
      </div>

      {/* ── 2. Referral leaderboard ─────────────────────────────────────────── */}
      <div className="card-surface overflow-hidden">
        <div className="px-4 py-3 border-b bg-secondary/30 flex items-center justify-between gap-3 flex-wrap">
          <h2 className="font-semibold text-sm flex items-center gap-2">
            <Trophy className="size-4 text-warning" /> Referral leaderboard
          </h2>
          {leaderTotal > 0 && (
            <div className="flex items-center gap-3">
              <span className="text-xs text-muted-foreground">{countLabel(data.leaders.length, leaderTotal, "client")}</span>
              <ReportExportButtons rows={leaderRows} columns={LEADER_COLUMNS} filename="referral-leaderboard" />
            </div>
          )}
        </div>
        {data.leaders.length === 0 ? (
          <div className="p-12 text-center text-sm text-muted-foreground">
            <Trophy className="size-8 mx-auto text-muted-foreground/50" />
            <div className="mt-2 font-medium">No referrals recorded yet.</div>
            <p className="mt-2 text-xs max-w-md mx-auto">
              When you add a lead, pick source “Referral” or “Existing client” and choose the referring
              client — every lead tagged that way builds this leaderboard automatically.
            </p>
          </div>
        ) : (
          <ReportTable columns={LEADER_COLUMNS} rows={leaderRows} maxHeightClass="max-h-screen" />
        )}
      </div>
    </div>
  );
}

function Stat({ icon: Icon, label, value, tone }: { icon: typeof Users; label: string; value: string; tone?: "success" }) {
  return (
    <div className="kpi-card">
      <div className="flex items-center justify-between">
        <span className="text-2xs uppercase tracking-wider font-semibold text-muted-foreground">{label}</span>
        <Icon className="size-3.5 text-muted-foreground" />
      </div>
      <div className={`text-2xl font-bold mt-1 tabular-nums ${tone === "success" ? "text-success" : "text-foreground"}`}>{value}</div>
    </div>
  );
}
