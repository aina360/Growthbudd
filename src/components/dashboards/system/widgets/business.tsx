/**
 * Business widgets: the KPI row, Team, Branches, Money movement, Top clients.
 * Every figure comes from lib/metrics over ctx.scope (viewer access ∩ filters).
 *
 * The KPI row is the dashboard's headline — seven numbers an owner reads
 * first: the two balances (AUM, SIP book), the money that moved (net
 * business, net SIP added), clients (new against target, live) and the other
 * line of business (insurance premium).
 */

import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Info, Minus, Repeat, Shield, TrendingUp, UserPlus, Users, Wallet } from "lucide-react";
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import {
  getAUM, getSipBook, getBookedBusiness, getNewClients, getInsurancePremium, getStockMonthAgo, getStockHistory, getTarget,
  getBookByRm, getBookByBranch, getSipBookByRm, getSipBookByBranch, getStockOn, getOverdueTasksByBranch, hasClientFilter, getBookedNetByRm, getBookedNetByBranch,
  getNewClientsByRm, getNewClientsByBranch, getOverdueTasksByAssignee, getTargetsByUser, getTargetsByBranch,
  getBookedMonthlyFlows, hasBookedBusiness, clientWhere, sipMonthlySql, targetPct, getActiveClients, getClientConcentration,
  inOrder,
} from "@/lib/metrics";
import { formatCount, formatDate, formatMoney, pickMoneyScale, type MoneyScale } from "@/lib/format";
import type { WidgetCtx, WidgetImpl } from "../types";
import { clientsHref, entriesHref, newClientsHref, policiesHref, qs, sipsHref, tasksHref } from "../links";
import { Drill } from "../Drill";
import { MoneyMovementChart, type MoneyPoint } from "../MoneyMovementChart";
import { Sparkline } from "../Sparkline";
import { Dumbbell } from "../../charts/Dumbbell";
import { ConcentrationCurve } from "../../charts/ConcentrationCurve";
import { phaseFraction } from "@/lib/dashboard/my/kpis";
import { Initials } from "@/components/dashboards/my/Shared";

/* ─────────────────────────────── pieces ─────────────────────────────── */

/** "↗ 4.3%" as a pill — green only when up; a fall is not an alarm (D6: colour is a signal). */
function Change({ cur, prev, inverse = false }: { cur: number; prev: number | null | undefined; inverse?: boolean }) {
  if (prev == null || !Number.isFinite(prev) || prev === 0) return null;
  const pct = ((cur - prev) / Math.abs(prev)) * 100;
  if (!Number.isFinite(pct)) return null;
  const up = pct > 0.05;
  const down = pct < -0.05;
  const good = inverse ? down : up;
  const Icon = up ? ArrowUpRight : down ? ArrowDownRight : Minus;
  return (
    <span className={`dash-delta ${good ? "dash-delta-good" : ""}`}>
      <Icon className="size-3.5" aria-hidden />
      {Math.abs(pct).toFixed(1)}%
    </span>
  );
}

/** The hue of a tile's icon chip — the same set the RM and Branch Head tiles use. */
type KpiHue = "indigo" | "violet" | "emerald" | "cyan" | "amber" | "rose";

function KpiTile({
  label, value, unit, href, info, compare, footer, empty, when, icon, hue = "indigo", progress, expected, spark, className = "",
}: {
  label: string;
  value: string;
  /** A quiet suffix on the figure: "/mo". */
  unit?: string;
  href?: string;
  info?: string;
  /** What the figure covers: "Today" for a balance, the period for money that moved. */
  when?: string;
  compare?: { node: ReactNode; label: string } | null;
  footer?: ReactNode;
  /** No data at all: "—" and what to do about it (or only why, when nothing can be done here). */
  empty?: { hint: string; href?: string; cta?: string } | null;
  icon: ReactNode;
  hue?: KpiHue;
  /** Share of a target reached, 0–1: drawn as a slim bar under the figure. */
  progress?: number | null;
  /** Where the year should be today, 0–1 (linear phasing): a tick on that bar. */
  expected?: number | null;
  /** Recorded month-ends, oldest first — drawn beside the figure from three points up. */
  spark?: number[] | null;
  /** Grid placement. */
  className?: string;
}) {
  const head = (
    <div className="flex items-center gap-2.5">
      <span className="dash-kpi-chip" aria-hidden>{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 text-sm font-medium leading-snug text-foreground" title={info}>
          <span className="min-w-0">{label}</span>
          {info && <Info className="size-3.5 shrink-0 cursor-help text-muted-foreground/70" aria-label={info} />}
        </div>
        {when && <div className="truncate text-2xs text-muted-foreground">{when}</div>}
      </div>
    </div>
  );
  const shell = `dash-kpi card-surface ${className}`;
  const showSpark = !!spark && spark.length >= 3;
  const style = { ["--c" as string]: `hsl(var(--metric-${hue}))` };

  if (empty) {
    return (
      <div className={shell} style={style}>
        {head}
        <div className="dash-kpi-value dash-kpi-value-empty mt-3" title={empty.hint}>—</div>
        <div className="mt-auto pt-2 text-xs">
          {empty.href && empty.cta ? (
            <Link href={empty.href} className="inline-flex min-h-6 items-center gap-1 font-medium text-primary hover:underline">
              {empty.cta}
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          ) : (
            <span className="text-muted-foreground">{empty.hint}</span>
          )}
        </div>
      </div>
    );
  }

  const body = (
    <>
      {head}
      {/* The change sits beside the figure; it wraps under it on a narrow tile
          rather than breaking "₹16.23 Cr" across two lines. */}
      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="dash-kpi-value whitespace-nowrap">
          {value}
          {unit && <span className="dash-kpi-unit">{unit}</span>}
        </span>
        {compare?.node}
      </div>
      {progress != null && (
        <div className="relative mt-2.5" title={expected != null ? `${Math.round(progress * 100)}% reached · ${Math.round(expected * 100)}% expected by today` : undefined}>
          <div className="dash-bar" aria-hidden>
            <span style={{ width: `${Math.max(2, Math.min(100, progress * 100))}%` }} />
          </div>
          {expected != null && (
            <span className="absolute -top-1 h-3.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground" style={{ left: `${Math.min(100, expected * 100)}%` }} aria-hidden />
          )}
        </div>
      )}
      {(compare || footer) && (
        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {compare && <span>{compare.label}</span>}
          {footer && <span className={compare ? "basis-full" : ""}>{footer}</span>}
        </div>
      )}
      {/* The recorded month-ends as a strip along the bottom of the tile. */}
      {showSpark && <Sparkline values={spark!} width={240} height={30} wide className="mt-auto block pt-2.5" style={{ color: "var(--c)" }} />}
    </>
  );
  return href
    ? <Link href={href} className={shell} style={style}>{body}</Link>
    : <div className={shell} style={style}>{body}</div>;
}

const money = (v: number | null | undefined, scale: MoneyScale = "auto") => formatMoney(v, { scale });

/** A comparison line, or null when there is nothing to compare with (a zero or missing base). */
function vs(cur: number, prev: number | null | undefined, label: string, inverse = false) {
  if (prev == null || !Number.isFinite(prev) || prev === 0) return null;
  return { node: <Change cur={cur} prev={prev} inverse={inverse} />, label };
}

/**
 * Seven tiles on a twelve-column grid: four, then three that share the second
 * row equally. On a plain four-column grid the last row stopped one tile short
 * and left a hole at the end of the headline.
 */
const ROW_OF_FOUR = "col-span-6 xl:col-span-3";
const ROW_OF_THREE = "col-span-6 xl:col-span-4";
/** The seventh tile: alone on its row on a phone, so it takes the row. */
const ROW_LAST = "col-span-12 xl:col-span-4";

/** The period's own name for comparisons ("vs same period last year"). */
const YOY = "vs same period last year";

/** The last `n` months up to today's, oldest first ("2026-09"). */
function lastMonths(today: string, n: number): string[] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return Array.from({ length: n }, (_, i) => {
    const k = y * 12 + (m - 1) - (n - 1 - i);
    return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`;
  });
}

/** Only a FY-to-date view is judged against where the year should be. */
const isFyPace = (key: string) => key === "fy";

/* ─────────────────────────────── KPI row ─────────────────────────────── */

async function kpiRow(tx: Tx, ctx: WidgetCtx) {
  const s = ctx.scope;
  const p = ctx.period;
  const fy = { from: p.fyStart, to: p.to };
  const today = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4, 7)}-01`;
  const [aum, sip, then, history, biz, newCur, newPrev, newFy, target, ins, counts, monthly] = await inOrder(
    () => getAUM(tx, s),
    () => getSipBook(tx, s),
    () => getStockMonthAgo(tx, s),
    () => getStockHistory(tx, s, 12),
    () => getBookedBusiness(tx, s, p, p.prev),
    () => getNewClients(tx, s, p),
    () => getNewClients(tx, s, p.prev),
    () => getNewClients(tx, s, fy),
    () => getTarget(tx, s, p.fiscalYear, "new_clients"),
    () => getInsurancePremium(tx, s, p, p.prev),
    () => getActiveClients(tx, s),
    () => getBookedMonthlyFlows(tx, s, { from: yearAgo, to: today }),
  );
  const cur = biz.current;
  // Twelve months of booked net business, oldest first; a month with nothing booked is 0.
  const netSpark = biz.hasData ? lastMonths(today, 12).map((m) => monthly.find((f) => f.month === m)?.net ?? 0) : null;
  const pace = isFyPace(p.key) ? phaseFraction(p.fyStart, today, p.fyStart, ctx.thresholds.targetPhasing) : null;
  const prev = biz.previous;
  const bizInfo = cur
    ? `Gross investment ${money(cur.gross)} · Redemption ${money(cur.redemption)}`
    : undefined;
  const pct = targetPct(newFy, target);
  const isFy = p.key === "fy";
  // The recorded month-ends, then today's live figure — the same series the
  // Business trend card draws, folded into the tile as a sparkline.
  // (Today's month, whatever the period: the live figure is today's.)
  const thisMonth = today.slice(0, 7);
  const past = history.filter((h) => h.month < thisMonth);
  const aumSpark = [...past.map((h) => h.aum), aum.aum];
  const sipSpark = [...past.map((h) => h.sip), sip.monthly];
  // A period that ended before today: the balance recorded at its end, beside
  // today's, so picking an earlier month answers for that month too.
  const atEnd = p.to < today ? await getStockOn(tx, s, p.to) : null;
  const endNote = (v: number | undefined, unit = "") =>
    v == null || !atEnd ? null : `${formatDate(atEnd.date)}: ${money(v)}${unit}`;
  // Onboarding and policies carry no fund house: under an AMC filter there is
  // no such figure, rather than the whole firm's.
  const byAmc = !!s.amcs?.length;
  const noAmc = { hint: "Not counted by fund house" };
  // Balances are as they stand today; everything else moved in the period.
  const flow = p.key === "custom" ? "Custom range" : p.name;
  // A firm whose registrar data was never imported holds no AUM for anyone:
  // "0 clients" beside thousands of client records would be the missing import
  // talking, so the tile counts the live clients instead.
  const noHoldings = aum.funded === 0 && (await getAUM(tx, { tenantId: s.tenantId })).funded === 0;

  return {
    body: (
      <div className="grid grid-cols-12 gap-3 sm:gap-4">
        <KpiTile
          className={ROW_OF_FOUR}
          icon={<TrendingUp className="size-4" />}
          hue="indigo"
          label="AUM"
          when="Today"
          spark={aumSpark}
          value={money(aum.aum)}
          href={clientsHref(ctx, { sort: "aum", dir: "desc" })}
          info="Assets under management of live clients, today. Moves with the market as well as with sales."
          empty={noHoldings ? { hint: "No holdings imported yet", href: "/dashboard/imports/rta", cta: "Import from RTA" } : null}
          compare={then ? vs(aum.aum, then.aum, `vs ${formatDate(then.date, "dayMonth")}`) : null}
          footer={endNote(atEnd?.aum)}
        />
        <KpiTile
          className={ROW_OF_FOUR}
          icon={<Repeat className="size-4" />}
          hue="violet"
          label="SIP book"
          when="Today"
          spark={sipSpark}
          value={money(sip.monthly)}
          unit="/mo"
          href={sipsHref(ctx)}
          info="Active SIPs of live clients, converted to a monthly amount. The same total as the SIP Book page."
          compare={then ? vs(sip.monthly, then.sip, `vs ${formatDate(then.date, "dayMonth")}`) : null}
          footer={endNote(atEnd?.sip, "/mo")}
        />
        <KpiTile
          className={ROW_OF_FOUR}
          icon={<Wallet className="size-4" />}
          hue="emerald"
          label="Net business"
          when={flow}
          spark={netSpark}
          value={money(cur?.net ?? null)}
          href={entriesHref(ctx)}
          info={bizInfo ?? "Gross investment minus redemption, as booked in Business Entries — every product."}
          empty={biz.hasData ? null : { hint: "No business booked yet", href: "/dashboard/business-entries/new", cta: "Record business" }}
          compare={cur && prev ? vs(cur.net, prev.net, YOY) : null}
        />
        <KpiTile
          className={ROW_OF_FOUR}
          icon={<Repeat className="size-4" />}
          hue="violet"
          label="Net SIP added"
          when={flow}
          value={cur ? money(cur.netSip) : "—"}
          unit={cur ? "/mo" : undefined}
          info={cur
            ? `New SIPs ${money(cur.newSip)} a month, minus SIPs stopped ${money(cur.stoppedSip)} a month, in the period.`
            : "SIPs booked minus SIP stops booked, as a monthly amount."}
          href={entriesHref(ctx)}
          empty={biz.hasData ? null : { hint: "No business booked yet", href: "/dashboard/business-entries/new", cta: "Record business" }}
          compare={cur && prev ? vs(cur.netSip, prev.netSip, YOY) : null}
        />
        <KpiTile
          className={ROW_OF_THREE}
          icon={<UserPlus className="size-4" />}
          hue="cyan"
          progress={isFy && target ? pct ?? 0 : null}
          expected={isFy && target ? pace : null}
          label="New clients"
          when={flow}
          value={isFy && target ? `${formatCount(newCur)} / ${formatCount(target)}` : formatCount(newCur)}
          href={newClientsHref(ctx)}
          info="Clients whose onboarding date falls in the period. Imported records without an onboarding date are not new clients."
          empty={byAmc ? noAmc : null}
          compare={vs(newCur, newPrev, YOY)}
          footer={
            target
              ? isFy
                ? `${Math.round((pct ?? 0) * 100)}% of the FY target`
                : `FY so far ${formatCount(newFy)} of ${formatCount(target)} target (${Math.round((pct ?? 0) * 100)}%)`
              : null
          }
        />
        <KpiTile
          className={ROW_OF_THREE}
          icon={<Users className="size-4" />}
          hue="indigo"
          label="Clients"
          when="Today"
          value={formatCount(noHoldings ? counts.clients : aum.funded)}
          href={clientsHref(ctx, noHoldings ? {} : { aum_min: "0.01" })}
          info={noHoldings ? "Live client records (not closed, not merged). No client's holdings have been imported yet." : "Clients holding money today (AUM above zero), the figure the registrar reports. Under it: every live client record (not closed, not merged), and how many are active."}
          footer={noHoldings ? `${formatCount(counts.active)} active` : `${formatCount(counts.clients)} client records · ${formatCount(counts.active)} active`}
        />
        <KpiTile
          className={ROW_LAST}
          icon={<Shield className="size-4" />}
          hue="amber"
          label="Insurance premium"
          when={flow}
          value={money(ins.premium)}
          href={policiesHref(ctx, { booked_from: p.from, booked_to: p.to })}
          info={`Annual premium of issued policies whose cover started in the period.${ins.premium > 0 ? ` New ${money(ins.newPremium)} · Renewal ${money(ins.renewalPremium)}.` : ""}`}
          empty={byAmc ? noAmc : ins.hasData ? null : { hint: "No policies recorded", href: "/dashboard/insurance", cta: "Add a policy" }}
          compare={vs(ins.premium, ins.previous, YOY)}
        />
      </div>
    ),
  };
}

/* ───────────────────────────── team tables ───────────────────────────── */

type TeamRow = {
  key: string;
  name: string;
  href?: string;
  /** Each figure's drill-down; a column with no list that opens exactly
   *  its rows (e.g. the SIP book of clients with no RM) has none. */
  links?: Partial<Record<"clients" | "aum" | "sip" | "net" | "newClients" | "overdue", string>>;
  clients: number;
  aum: number;
  sip: number;
  net: number | null;
  newClients: number;
  overdue: number | null;
  target: number | null;
  targetPct: number | null;
};

function TeamTable({ rows, head, hasLedger }: { rows: TeamRow[]; head: string; hasLedger: boolean }) {
  // Each money column picks its own unit — one scale for the row put an SIP
  // book beside AUM as "₹0.02 Cr".
  const aumScale = pickMoneyScale(rows.map((r) => r.aum));
  const sipScale = pickMoneyScale(rows.map((r) => r.sip));
  const netScale = pickMoneyScale(rows.map((r) => r.net ?? 0));
  const td = "px-3 py-2 text-right tabular-nums whitespace-nowrap";
  const pct = (r: TeamRow) =>
    r.targetPct != null ? `${Math.round(r.targetPct * 100)}%` : r.target == null ? "No target" : "—";
  // A slim bar under AUM (each row's share of the table) and Target % (how much
  // of it is reached), so the strongest and the furthest behind show at a glance.
  const aumTotal = rows.reduce((t, r) => t + Math.max(0, r.aum), 0);
  const bar = (share: number, title: string) => (
    <div className="dash-bar dash-bar-thin ml-auto mt-1 w-20" title={title} aria-hidden>
      <span style={{ width: `${Math.max(2, Math.min(100, share * 100))}%` }} />
    </div>
  );
  return (
    <>
      <div className="hidden md:block">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="px-3 py-2 text-left">{head}</th>
              <th className="px-3 py-2 text-right">Clients</th>
              <th className="px-3 py-2 text-right">AUM</th>
              <th className="px-3 py-2 text-right">SIP book</th>
              <th className="px-3 py-2 text-right" title="Gross investment minus redemption in the period">Net business</th>
              <th className="px-3 py-2 text-right">New clients</th>
              <th className="px-3 py-2 text-right">Overdue tasks</th>
              <th className="px-3 py-2 text-right" title="Net business this FY against the FY business target">Target %</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="px-3 py-2 font-medium max-w-0 w-1/4">
                  <span className="flex items-center gap-2.5">
                    {r.key !== "none" && <Initials name={r.name} />}
                    {r.href ? <Link href={r.href} className="hover:underline truncate">{r.name}</Link> : <span className="text-muted-foreground truncate">{r.name}</span>}
                  </span>
                </td>
                <td className={td}><Drill href={r.links?.clients}>{formatCount(r.clients)}</Drill></td>
                <td className={td}>
                  <Drill href={r.links?.aum}>{formatMoney(r.aum, { scale: aumScale })}</Drill>
                  {aumTotal > 0 && r.aum > 0 && bar(r.aum / aumTotal, `${Math.round((r.aum / aumTotal) * 100)}% of the AUM in this table`)}
                </td>
                <td className={td}><Drill href={r.links?.sip}>{formatMoney(r.sip, { scale: sipScale })}</Drill></td>
                <td className={td}>{hasLedger && r.net != null ? <Drill href={r.links?.net}>{formatMoney(r.net, { scale: netScale })}</Drill> : "—"}</td>
                <td className={td}><Drill href={r.newClients ? r.links?.newClients : null}>{formatCount(r.newClients)}</Drill></td>
                <td className={`${td} ${r.overdue ? "text-rose-700 font-medium" : ""}`}>{r.overdue == null ? "—" : <Drill href={r.overdue ? r.links?.overdue : null}>{formatCount(r.overdue)}</Drill>}</td>
                <td className={td}>
                  {pct(r)}
                  {r.targetPct != null && bar(r.targetPct, `${Math.round(r.targetPct * 100)}% of the FY target`)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Phones: one card per row (D6). */}
      <ul className="md:hidden space-y-2">
        {rows.map((r) => (
          <li key={r.key} className="rounded-lg border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              {r.href ? <Link href={r.href} className="font-medium hover:underline truncate">{r.name}</Link> : <span className="font-medium text-muted-foreground">{r.name}</span>}
              <span className="text-xs text-muted-foreground whitespace-nowrap">{formatCount(r.clients)} clients</span>
            </div>
            <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
              <div><dt className="text-muted-foreground">AUM</dt><dd className="tabular-nums"><Drill href={r.links?.aum}>{formatMoney(r.aum, { scale: aumScale })}</Drill></dd></div>
              <div><dt className="text-muted-foreground">SIP book</dt><dd className="tabular-nums"><Drill href={r.links?.sip}>{formatMoney(r.sip, { scale: sipScale })}</Drill></dd></div>
              <div><dt className="text-muted-foreground">Net business</dt><dd className="tabular-nums">{hasLedger && r.net != null ? formatMoney(r.net, { scale: netScale }) : "—"}</dd></div>
              <div><dt className="text-muted-foreground">New clients</dt><dd className="tabular-nums"><Drill href={r.newClients ? r.links?.newClients : null}>{formatCount(r.newClients)}</Drill></dd></div>
              <div><dt className="text-muted-foreground">Overdue tasks</dt><dd className={`tabular-nums ${r.overdue ? "text-rose-700" : ""}`}>{r.overdue == null ? "—" : formatCount(r.overdue)}</dd></div>
              <div><dt className="text-muted-foreground">Target</dt><dd className="tabular-nums">{pct(r)}</dd></div>
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The people who are rows: RMs in the viewer's slice, plus anyone holding clients in it. */
async function teamPeople(tx: Tx, ctx: WidgetCtx, holders: string[]): Promise<Array<{ id: string; name: string }>> {
  const s = ctx.scope;
  if (ctx.access.kind === "self") return [{ id: ctx.session.userId, name: ctx.userNames.get(ctx.session.userId) ?? "Me" }];
  const rms = s.rmIds ?? [];
  const rows = (await tx.execute(sql`
    SELECT id, name FROM users
     WHERE tenant_id = ${ctx.tenantId}::uuid
       AND (
         id IN (${holders.length ? sql.join(holders.map((h) => sql`${h}::uuid`), sql`, `) : sql`NULL`})
         OR (status = 'active' AND roles && ARRAY['rm']::text[]
             ${s.branchIds?.length ? sql`AND branch_id IN (${sql.join(s.branchIds.map((b) => sql`${b}::uuid`), sql`, `)})` : sql``})
       )
       ${rms.length ? sql`AND id IN (${sql.join(rms.map((r) => sql`${r}::uuid`), sql`, `)})` : sql``}
     ORDER BY name
  `)).rows as Array<{ id: string; name: string | null }>;
  return rows.map((r) => ({ id: r.id, name: stripRole(r.name ?? "—") }));
}

/** "Rajesh Demo (Owner)" → "Rajesh Demo": the role is not part of a name. */
export function stripRole(name: string): string {
  return name.replace(/\s*\((owner|rm|ops|marketing|compliance|team member|branch head|back office|admin)\)\s*$/i, "").trim() || name;
}

async function teamTable(tx: Tx, ctx: WidgetCtx, dashboardHref: string) {
  const s = ctx.scope;
  const p = ctx.period;
  const fy = { from: p.fyStart, to: p.to };
  const [book, sip, net, netPrev, netFy, newc, overdue, targets] = await inOrder(
    () => getBookByRm(tx, s),
    () => getSipBookByRm(tx, s),
    () => getBookedNetByRm(tx, s, p),
    () => getBookedNetByRm(tx, s, p.prev),
    () => getBookedNetByRm(tx, s, fy),
    () => getNewClientsByRm(tx, s, p),
    () => getOverdueTasksByAssignee(tx, { tenantId: s.tenantId, rmIds: s.rmIds, branchIds: s.branchIds }),
    () => getTargetsByUser(tx, s.tenantId, p.fiscalYear, "net_business"),
  );
  // Anyone with a figure gets a row — clients, SIPs, booked business or new
  // clients — not only the active RMs, or the columns stop short of the firm's.
  const nonZero = (m: Map<string | null, number>) => [...m].filter(([, v]) => v !== 0).map(([k]) => k);
  const holders = [...new Set([...book.keys(), ...nonZero(sip), ...nonZero(net.byRm), ...nonZero(newc)])]
    .filter((k): k is string => !!k);
  // A target describes the person's whole book, never a filtered slice of it.
  const comparable = !hasClientFilter(s) && !s.amcs?.length;
  const people = await teamPeople(tx, ctx, holders);
  const rows: TeamRow[] = people.map((u) => {
    const b = book.get(u.id);
    const target = targets.get(u.id) ?? null;
    const fyNet = netFy.hasData ? netFy.byRm.get(u.id) ?? 0 : null;
    return {
      key: u.id,
      name: u.name,
      href: `${dashboardHref}${qs({ period: ctx.state.period, from: ctx.state.from, to: ctx.state.to, rm: u.id })}`,
      clients: b?.clients ?? 0,
      aum: b?.aum ?? 0,
      sip: sip.get(u.id) ?? 0,
      net: net.hasData ? net.byRm.get(u.id) ?? 0 : null,
      newClients: newc.get(u.id) ?? 0,
      overdue: overdue.get(u.id) ?? 0,
      links: {
        clients: clientsHref(ctx, { rm: u.id }),
        aum: clientsHref(ctx, { rm: u.id, sort: "aum", dir: "desc" }),
        sip: sipsHref(ctx, { rm: u.id }),
        net: entriesHref(ctx, { rm: u.id }),
        newClients: newClientsHref(ctx, undefined, undefined, { rm: u.id }),
        overdue: tasksHref(ctx, { assignee: u.id, tab: "overdue" }),
      },
      target,
      targetPct: comparable ? targetPct(fyNet, target) : null,
    };
  });
  // Clients with no RM: a row of their own, so each column adds up to the firm.
  const orphan = book.get(null) ?? { clients: 0, aum: 0 };
  if (!s.rmIds?.length && (orphan.clients || sip.get(null) || newc.get(null) || net.byRm.get(null))) {
    rows.push({
      key: "none",
      name: "No RM assigned",
      clients: orphan.clients,
      aum: orphan.aum,
      sip: sip.get(null) ?? 0,
      net: net.hasData ? net.byRm.get(null) ?? 0 : null,
      newClients: newc.get(null) ?? 0,
      overdue: null,
      target: null,
      targetPct: null,
      // Only the Clients list can open "no RM" (rm=none); the SIP and
      // transaction lists cannot, so those figures stay plain.
      links: { clients: clientsHref(ctx, { rm: "none" }), aum: clientsHref(ctx, { rm: "none", sort: "aum", dir: "desc" }) },
    });
  }
  rows.sort((a, b) => (a.key === "none" ? 1 : b.key === "none" ? -1 : b.aum - a.aum));
  if (!rows.length) return { body: null };
  // This period against the same period last year, per RM (booked net business).
  const growth = net.hasData && netPrev.hasData
    ? rows.filter((r) => r.key !== "none")
        .filter((r) => (r.net ?? 0) !== 0 || (netPrev.byRm.get(r.key) ?? 0) !== 0)
        .map((r) => ({ key: r.key, name: r.name, href: r.href, cur: r.net ?? 0, prev: netPrev.byRm.has(r.key) ? netPrev.byRm.get(r.key) ?? 0 : null }))
        .sort((a, b) => b.cur - a.cur)
        .slice(0, 12)
    : [];
  return {
    body: (
      <div className="space-y-5">
        <TeamTable rows={rows} head="RM" hasLedger={net.hasData} />
        {growth.length >= 2 && (
          <section className="space-y-2 border-t border-border/60 pt-3">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Net business: this period vs the same period last year</h4>
            <Dumbbell rows={growth} prevLabel="Same period last year" curLabel="This period" />
          </section>
        )}
      </div>
    ),
    subtitle: `${formatCount(rows.filter((r) => r.key !== "none").length)} RMs`,
  };
}

async function branchTable(tx: Tx, ctx: WidgetCtx, dashboardHref: string) {
  // Only when the firm has more than one real branch and the viewer sees the firm.
  if (ctx.branchCount <= 1 || ctx.access.kind !== "firm") return { body: null };
  const s = ctx.scope;
  const p = ctx.period;
  const fy = { from: p.fyStart, to: p.to };
  const [book, sip, net, netFy, newc, overdue, targets] = await inOrder(
    () => getBookByBranch(tx, s),
    () => getSipBookByBranch(tx, s),
    () => getBookedNetByBranch(tx, s, p),
    () => getBookedNetByBranch(tx, s, fy),
    () => getNewClientsByBranch(tx, s, p),
    () => getOverdueTasksByBranch(tx, { tenantId: s.tenantId, rmIds: s.rmIds, branchIds: s.branchIds }),
    () => getTargetsByBranch(tx, s.tenantId, p.fiscalYear, "net_business"),
  );
  // A branch's target describes its whole book, never one RM's or a filtered slice.
  const comparable = !hasClientFilter(s) && !s.amcs?.length && !s.rmIds?.length;
  const shown = [...ctx.branchNames.entries()].filter(([id]) => !s.branchIds?.length || s.branchIds.includes(id));
  const rows: TeamRow[] = shown.map(([id, name]) => {
    const b = book.get(id);
    const target = targets.get(id) ?? null;
    const fyNet = netFy.hasData ? netFy.byBranch.get(id) ?? 0 : null;
    return {
      key: id,
      name,
      href: `${dashboardHref}${qs({ period: ctx.state.period, from: ctx.state.from, to: ctx.state.to, branch: id })}`,
      clients: b?.clients ?? 0,
      aum: b?.aum ?? 0,
      sip: sip.get(id) ?? 0,
      net: net.hasData ? net.byBranch.get(id) ?? 0 : null,
      newClients: newc.get(id) ?? 0,
      overdue: overdue.get(id) ?? 0,
      links: {
        clients: clientsHref(ctx, { branch: id }),
        aum: clientsHref(ctx, { branch: id, sort: "aum", dir: "desc" }),
        sip: sipsHref(ctx, { branch: id }),
        net: entriesHref(ctx, { branch: id }),
        newClients: newClientsHref(ctx, undefined, undefined, { branch: id }),
        overdue: tasksHref(ctx, { branch: id, tab: "overdue" }),
      },
      target,
      targetPct: comparable ? targetPct(fyNet, target) : null,
    };
  });
  // Everything outside the branches listed — no branch, or an import's
  // placeholder branch — in one row, so each column adds up to the firm.
  const listed = new Set(shown.map(([id]) => id));
  const rest = (m: Map<string | null, number>) => [...m].reduce((a, [k, v]) => (k && listed.has(k) ? a : a + v), 0);
  const restBook = [...book].reduce((a, [k, v]) => (k && listed.has(k) ? a : { clients: a.clients + v.clients, aum: a.aum + v.aum }), { clients: 0, aum: 0 });
  const restNet = rest(net.byBranch);
  const [restSip, restNew] = [rest(sip), rest(newc)];
  if (!s.branchIds?.length && (restBook.clients || restSip || restNet || restNew)) {
    rows.push({
      key: "none", name: "No branch", clients: restBook.clients, aum: restBook.aum, sip: restSip,
      net: net.hasData ? restNet : null, newClients: restNew, overdue: null, target: null, targetPct: null,
    });
  }
  rows.sort((a, b) => (a.key === "none" ? 1 : b.key === "none" ? -1 : b.aum - a.aum));
  return { body: <TeamTable rows={rows} head="Branch" hasLedger={net.hasData} />, subtitle: `${formatCount(shown.length)} branch${shown.length === 1 ? "" : "es"}` };
}

/* ─────────────────────────── money movement ─────────────────────────── */

async function moneyMovement(tx: Tx, ctx: WidgetCtx) {
  if (!(await hasBookedBusiness(tx, ctx.tenantId))) return { body: null };
  const flows = await getBookedMonthlyFlows(tx, ctx.scope, ctx.period);
  if (!flows.some((f) => f.gross !== 0 || f.redemption !== 0)) return { body: null };
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const data: MoneyPoint[] = flows.map((f) => ({
    label: `${MONTHS[Number(f.month.slice(5, 7)) - 1]} ${f.month.slice(2, 4)}`,
    gross: f.gross,
    redemption: f.redemption,
    net: f.net,
  }));
  const net = flows.reduce((a, f) => a + f.net, 0);
  return {
    body: <MoneyMovementChart data={data} />,
    subtitle: `Net ${formatMoney(net)}`,
    href: entriesHref(ctx),
    hrefLabel: "Business Entries",
  };
}

async function moneyMovementCsv(tx: Tx, ctx: WidgetCtx) {
  const flows = await getBookedMonthlyFlows(tx, ctx.scope, ctx.period);
  return {
    columns: ["Month", "Gross investment", "Redemption", "Net sales"],
    rows: flows.map((f) => [f.month, f.gross, f.redemption, f.net]),
  };
}

/* ──────────────────────────── top clients ──────────────────────────── */

/**
 * The client health score as a short meter and the number. The band is the
 * one the record carries (lib/investors/health.ts: 80 and over green, 60 and
 * over amber, else red); a client never scored shows a dash, not a red bar.
 */
function HealthMeter({ score, band }: { score: number | null; band: string | null }) {
  if (score == null) return <span className="text-muted-foreground">—</span>;
  const b = band ?? (score >= 80 ? "green" : score >= 60 ? "amber" : "red");
  const fill = b === "green" ? "bg-success" : b === "amber" ? "bg-warning" : "bg-destructive";
  return (
    <span className="inline-flex items-center justify-end gap-2" title={b === "green" ? "Healthy" : b === "amber" ? "Watch" : "At risk"}>
      <span className="h-1.5 w-10 overflow-hidden rounded-full bg-secondary" aria-hidden>
        <span className={`block h-full rounded-full ${fill}`} style={{ width: `${Math.max(4, Math.min(100, score))}%` }} />
      </span>
      <span className="w-6 text-right">{score}</span>
    </span>
  );
}

async function topClientRows(tx: Tx, ctx: WidgetCtx, limit: number) {
  return (await tx.execute(sql`
    WITH top AS (
      SELECT i.id, i.name, COALESCE(i.aum, 0) AS aum, i.last_contact_at, i.health_score, i.health_band
        FROM investors i
       WHERE ${clientWhere(ctx.scope, "i")}
       ORDER BY COALESCE(i.aum, 0) DESC, i.name
       LIMIT ${limit}
    )
    SELECT top.*, COALESCE((SELECT SUM(${sipMonthlySql("s")}) FROM sips s
             WHERE s.tenant_id = ${ctx.tenantId}::uuid AND s.investor_id = top.id AND s.status = 'active'), 0) AS sip
      FROM top ORDER BY top.aum DESC, top.name
  `)).rows as Array<{ id: string; name: string; aum: string; sip: string; last_contact_at: string | null; health_score: number | null; health_band: string | null }>;
}

async function topClients(tx: Tx, ctx: WidgetCtx) {
  const [rows, curve] = await inOrder(
    () => topClientRows(tx, ctx, 10),
    () => getClientConcentration(tx, ctx.scope),
  );
  if (!rows.length) return { body: null };
  const scale = pickMoneyScale(rows.map((r) => Number(r.aum)));
  const top10 = curve?.points.find((x) => x.clientsPct === 10);
  return {
    body: (
      <div className="space-y-4">
      {curve && top10 && (
        <section className="space-y-1">
          <p className="text-sm">
            The top 10% of clients hold <span className="font-semibold">{Math.round(top10.aumPct)}%</span> of AUM
            <span className="text-muted-foreground"> · {formatCount(curve.clients)} clients with money</span>
          </p>
          <ConcentrationCurve points={curve.points} height={190} />
        </section>
      )}
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="px-3 py-2 text-left">Client</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">AUM</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">SIP a month</th>
            <th className="px-3 py-2 text-right whitespace-nowrap hidden sm:table-cell">Last contact</th>
            <th className="px-3 py-2 text-right whitespace-nowrap hidden sm:table-cell">Health</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="px-3 py-2 max-w-0 w-2/5">
                {/* No initials here: five columns in a half-width card leave the name no room. */}
                <Link href={`/dashboard/investors/${r.id}`} className="block truncate py-1 font-medium hover:underline">{r.name}</Link>
              </td>
              <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{formatMoney(Number(r.aum), { scale })}</td>
              <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{Number(r.sip) > 0 ? formatMoney(Number(r.sip)) : "—"}</td>
              <td className="px-3 py-2 text-right whitespace-nowrap hidden sm:table-cell">{r.last_contact_at ? formatDate(r.last_contact_at) : "Never"}</td>
              <td className="px-3 py-2 text-right tabular-nums hidden sm:table-cell">
                <HealthMeter score={r.health_score} band={r.health_band} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    ),
    href: clientsHref(ctx, { sort: "aum", dir: "desc" }),
    hrefLabel: "All clients",
    info: "The ten largest relationships by AUM. The curve: clients holding money, largest first, and the share of AUM the top x% of them hold; the straight line is a book where everyone holds the same.",
  };
}

/* ─────────────────────────────── registry ─────────────────────────────── */

export function businessWidgets(dashboardHref: string): WidgetImpl[] {
  return [
    { key: "kpi_row", render: kpiRow },
    {
      key: "team_table",
      render: (tx, ctx) => teamTable(tx, ctx, dashboardHref),
      csv: async (tx, ctx) => {
        const s = ctx.scope;
        const [book, sip, net, newc, overdue] = await inOrder(
          () => getBookByRm(tx, s), () => getSipBookByRm(tx, s), () => getBookedNetByRm(tx, s, ctx.period),
          () => getNewClientsByRm(tx, s, ctx.period),
          () => getOverdueTasksByAssignee(tx, { tenantId: s.tenantId, rmIds: s.rmIds, branchIds: s.branchIds }),
        );
        const ids = new Set<string | null>([...book.keys(), ...sip.keys(), ...net.byRm.keys(), ...newc.keys(), ...overdue.keys()]);
        return {
          columns: ["RM", "Clients", "AUM", "SIP book (monthly)", "Net business", "New clients", "Overdue tasks"],
          rows: [...ids].map((id) => [
            id ? stripRole(ctx.userNames.get(id) ?? id) : "No RM assigned",
            book.get(id)?.clients ?? 0, book.get(id)?.aum ?? 0, sip.get(id) ?? 0,
            net.hasData ? net.byRm.get(id) ?? 0 : null, newc.get(id) ?? 0, id ? overdue.get(id) ?? 0 : null,
          ]),
        };
      },
    },
    { key: "branch_table", render: (tx, ctx) => branchTable(tx, ctx, dashboardHref) },
    { key: "money_movement", render: moneyMovement, csv: moneyMovementCsv },
    {
      key: "top_clients",
      render: topClients,
      csv: async (tx, ctx) => {
        const rows = await topClientRows(tx, ctx, 500);
        return {
          columns: ["Client", "AUM", "SIP a month", "Last contact", "Health"],
          rows: rows.map((r) => [r.name, Number(r.aum), Number(r.sip), r.last_contact_at ? formatDate(r.last_contact_at) : null, r.health_score]),
        };
      },
    },
  ];
}
