/**
 * NSE Orders — the firm's work list for everything it has on NSE MF Invest,
 * for the clients the viewer can see. The tiles say who has to act on what is
 * open (and for how much) and open that group; "In progress" is grouped the
 * same way; the other tabs are running plans (those behind on instalments first),
 * rejections, mandates and the full history. The rows, their buttons and the
 * reading of an order are the client page's own (components/nse/NseRows).
 */

import Link from "next/link";
import { and, count, desc, eq, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { withTenant } from "@/db/client";
import { investors } from "@/db/schema/investors";
import { nseMandates, nseOrders } from "@/db/schema/nse";
import { users } from "@/db/schema/users";
import { requireSession } from "@/lib/auth/session";
import { investorScopeSql, requireInvestorView } from "@/lib/investors/access";
import { getNseState } from "@/lib/kyc/credentials";
import { mayEditClient, mayTransactOnNse } from "@/lib/nse/access";
import { MANDATE_COLUMNS, ORDER_COLUMNS } from "@/lib/nse/order-columns";
import { orderJourney } from "@/lib/nse/journey";
import { monthlySipAmount } from "@/lib/metrics/sip-frequency";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { EmptyState } from "@/components/common/EmptyState";
import { Pager } from "@/components/common/Pager";
import { rowsPerPage } from "@/lib/list-rows/server";
import { buttonClass } from "@/components/ui/button-class";
import { NseOrdersBoard, type BoardMandate, type BoardOrder, type NseSummary, type Who } from "@/components/nse/NseOrdersBoard";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const VIEWS = ["waiting", "sips", "problems", "mandates", "all"] as const;
type View = (typeof VIEWS)[number];
const KINDS = ["purchase", "xsip", "redemption", "switch", "stp", "swp"];
const WHO: Who[] = ["firm", "client", "nse"];
const DEFAULT_ROWS = 50;
/** NSE's frequency words → the SIP book's (lib/metrics/sip-frequency). */
const PER: Record<string, string> = { MONTHLY: "monthly", WEEKLY: "weekly", FORTNIGHTLY: "fortnightly", QUARTERLY: "quarterly", "SEMI-ANNUAL": "half_yearly", ANNUAL: "yearly" };
/** "In progress" is read whole, so its groups are complete. */
const OPEN_LIMIT = 300;

const WHERE: Record<Exclude<View, "mandates">, SQL> = {
  // Accepted is not the end of a purchase or a redemption: the money and the units still have to move.
  waiting: sql`(${nseOrders.status} IN ('submitting', 'unknown', 'placed')
    OR (${nseOrders.status} = 'accepted' AND ${nseOrders.createdAt} > now() - interval '15 days'
        AND ((${nseOrders.kind} = 'purchase' AND ${nseOrders.allottedUnits} IS NULL) OR (${nseOrders.kind} = 'redemption' AND ${nseOrders.payoutOn} IS NULL))))`,
  sips: sql`(${nseOrders.kind} IN ('xsip', 'stp', 'swp') AND ${nseOrders.status} = 'accepted')`,
  problems: sql`(${nseOrders.status} IN ('rejected', 'invalid') AND ${nseOrders.createdAt} > now() - interval '30 days')`,
  all: sql`TRUE`,
};

export default async function NseOrdersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const session = await requireSession();
  const PAGE = await rowsPerPage("nse-orders", DEFAULT_ROWS);
  requireInvestorView(session);
  const sp = await searchParams;
  const view: View = (VIEWS as readonly string[]).includes(one(sp.view)) ? (one(sp.view) as View) : "waiting";
  const q = one(sp.q).trim().slice(0, 80);
  const kind = KINDS.includes(one(sp.kind)) ? one(sp.kind) : "";
  const who = view === "waiting" && WHO.includes(one(sp.who) as Who) ? (one(sp.who) as Who) : null;
  const page = Math.max(1, Math.floor(Number(one(sp.page))) || 1);
  const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;

  const i = alias(investors, "i");
  const data = await withTenant(session.tenantId, async (tx) => {
    const scope = await investorScopeSql(tx, session, "i");
    const state = await getNseState(tx, session.tenantId);
    const ofOrder = and(eq(nseOrders.tenantId, session.tenantId), scope);
    const ofMandate = and(eq(nseMandates.tenantId, session.tenantId), scope);
    const join = and(eq(i.id, nseOrders.investorId), eq(i.tenantId, nseOrders.tenantId));
    const joinM = and(eq(i.id, nseMandates.investorId), eq(i.tenantId, nseMandates.tenantId));
    const searchOrder = and(
      q ? sql`(${i.name} ILIKE ${like} OR ${nseOrders.clientCode} ILIKE ${like} OR ${nseOrders.schemeName} ILIKE ${like} OR ${nseOrders.exchangeRef} ILIKE ${like})` : undefined,
      kind ? eq(nseOrders.kind, kind as "purchase") : undefined
    );
    const searchMandate = q ? sql`(${i.name} ILIKE ${like} OR ${nseMandates.clientCode} ILIKE ${like} OR ${nseMandates.mandateId} ILIKE ${like})` : undefined;

    // Tab counts follow the search, so an empty tab says so before it is opened.
    const [c] = await tx
      .select({
        waiting: sql<number>`count(*) FILTER (WHERE ${WHERE.waiting})::int`,
        sips: sql<number>`count(*) FILTER (WHERE ${WHERE.sips})::int`,
        problems: sql<number>`count(*) FILTER (WHERE ${WHERE.problems})::int`,
        all: sql<number>`count(*)::int`,
      })
      .from(nseOrders)
      .innerJoin(i, join)
      .where(and(ofOrder, searchOrder));
    const [m] = await tx.select({ n: count() }).from(nseMandates).innerJoin(i, joinM).where(and(ofMandate, searchMandate));
    const counts = { waiting: c?.waiting ?? 0, sips: c?.sips ?? 0, problems: c?.problems ?? 0, all: c?.all ?? 0, mandates: Number(m?.n ?? 0) };

    // The tiles: who each open order waits for is read from the order (orderJourney), not stored.
    const open = await tx
      .select({
        kind: nseOrders.kind,
        status: nseOrders.status,
        amount: nseOrders.amount,
        exchangeRef: nseOrders.exchangeRef,
        paymentStatus: nseOrders.paymentStatus,
        paymentLink: nseOrders.paymentLink,
        allottedUnits: nseOrders.allottedUnits,
        payoutOn: nseOrders.payoutOn,
        placedAt: nseOrders.placedAt,
        createdAt: nseOrders.createdAt,
        lifecycle: nseOrders.lifecycle,
      })
      .from(nseOrders)
      .innerJoin(i, join)
      .where(and(ofOrder, searchOrder, WHERE.waiting))
      .orderBy(desc(nseOrders.createdAt))
      .limit(OPEN_LIMIT);
    const sips = await tx
      .select({ frequency: nseOrders.frequency, n: count(), amount: sql<string>`COALESCE(SUM(${nseOrders.amount}), 0)` })
      .from(nseOrders)
      .innerJoin(i, join)
      .where(and(ofOrder, searchOrder, eq(nseOrders.kind, "xsip"), eq(nseOrders.status, "accepted")))
      .groupBy(nseOrders.frequency);
    const summary: NseSummary = { firm: { n: 0, amount: 0, byUnits: 0 }, client: { n: 0, amount: 0, byUnits: 0 }, nse: { n: 0, amount: 0, byUnits: 0 }, sips: { n: 0, amount: 0, byUnits: 0 } };
    for (const o of open) {
      const g = summary[orderJourney(o).waitingOn ?? "nse"];
      g.n += 1;
      if (o.amount == null) g.byUnits += 1;
      else g.amount += Number(o.amount);
    }
    for (const x of sips) {
      summary.sips.n += Number(x.n);
      summary.sips.amount += monthlySipAmount(x.amount, PER[x.frequency ?? "MONTHLY"]);
    }

    const canTransact = state.connected && state.transactions && mayTransactOnNse(session);
    const act = (r: { rmId: string | null; branchId: string | null }) => canTransact && mayEditClient(session, r);
    const client = { clientId: i.id, clientName: i.name, rmId: i.rmId, branchId: i.branchId };
    const offset = view === "waiting" ? 0 : (page - 1) * PAGE;

    if (view === "mandates") {
      const rows = await tx
        .select({ ...MANDATE_COLUMNS, ...client })
        .from(nseMandates)
        .innerJoin(i, joinM)
        .where(and(ofMandate, searchMandate))
        .orderBy(sql`(${nseMandates.status} IN ('pending', 'submitting', 'unknown')) DESC`, desc(nseMandates.createdAt))
        .limit(PAGE)
        .offset(offset);
      return { state, counts, summary, orders: [], mandates: rows.map(({ rmId, branchId, ...r }) => ({ ...r, canAct: act({ rmId, branchId }) })) };
    }
    // Plans NSE has not reported a paid instalment on for the longest come first.
    const order = view === "sips" ? [sql`(${nseOrders.pausedFrom} IS NULL) DESC`, sql`COALESCE(${nseOrders.lastPaidDate}, ${nseOrders.startDate}) ASC NULLS LAST`] : [desc(nseOrders.createdAt)];
    const rows = await tx
      .select({ ...ORDER_COLUMNS, ...client })
      .from(nseOrders)
      .innerJoin(i, join)
      .leftJoin(users, eq(users.id, nseOrders.placedBy))
      .where(and(ofOrder, searchOrder, WHERE[view]))
      .orderBy(...order)
      .limit(view === "waiting" ? OPEN_LIMIT : PAGE)
      .offset(offset);
    return { state, counts, summary, orders: rows.map(({ rmId, branchId, ...r }) => ({ ...r, canAct: act({ rmId, branchId }) })), mandates: [] };
  });

  const owner = session.roles.includes("owner");
  const on = data.state.connected && data.state.transactions;
  const total = data.counts[view];
  const anything = Object.values(data.counts).some((n) => n > 0) || !!q || !!kind;

  return (
    <div className="space-y-4">
      <PageHeaderCard
        title="NSE Orders"
        actions={
          owner && on ? (
            <Link href="/dashboard/nse-orders/link-clients" className={buttonClass("secondary")}>
              Link client codes
            </Link>
          ) : undefined
        }
      />
      {!anything ? (
        <EmptyState
          title={on ? "No NSE orders yet" : "NSE orders are not switched on"}
          description={on ? "Open a client and pick Buy or SIP in their NSE section." : owner ? "Connect the firm's NSE account and switch on Orders." : "The firm owner connects NSE in Settings."}
          primary={on ? { href: "/dashboard/investors", label: "Open clients" } : owner ? { href: "/dashboard/settings/integrations", label: "Set up NSE" } : undefined}
        />
      ) : (
        <>
          <NseOrdersBoard
            view={view}
            who={who}
            summary={data.summary}
            q={q}
            kind={kind}
            counts={data.counts}
            // Dates cross to the browser as text, as they do from the API the client page reads.
            orders={JSON.parse(JSON.stringify(data.orders)) as BoardOrder[]}
            mandates={JSON.parse(JSON.stringify(data.mandates)) as BoardMandate[]}
            cut={view === "waiting" && total > OPEN_LIMIT ? OPEN_LIMIT : null}
          />
          {view !== "waiting" && <Pager page={page} totalPages={Math.ceil(total / PAGE)} total={total} pageSize={PAGE} rows={{ list: "nse-orders", fallback: DEFAULT_ROWS }} />}
        </>
      )}
    </div>
  );
}
