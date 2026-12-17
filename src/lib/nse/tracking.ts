/**
 * What happened after NSE accepted an order (migration 0363), read from NSE's
 * reports and written onto the order:
 *   SIP        next instalment due, instalments paid, amount paid, last paid
 *              (XSIP_INST_DUE_REPORT); a pause ends after its two instalments
 *   purchase   units allotted, NAV, amount, folio (ALLOTMENT_STATEMENT)
 *   redemption money paid out, when and how (REDEMPTION_PAYOUT_NON_DEMAT)
 * Runs with the 30-minute NSE sync (each order at most every 3 hours) and on
 * a client's "Check status". NSE calls never run inside a DB transaction.
 */
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { nseOrders } from "@/db/schema/nse";
import { getNseOrderSettings } from "@/lib/kyc/credentials";
import { nsePost, type NseCredentials } from "@/lib/kyc/nse-client";
import {
  NSE_PATHS,
  addDaysIso,
  allotmentFromReport,
  allotmentPayload,
  indiaTodayIso,
  instalmentFromReport,
  instalmentsPayload,
  payoutFromReport,
  payoutPayload,
  periodDays,
  readReport,
  windows30,
} from "./payloads";
import type { OrderRow } from "./service";

const SYS = { roles: ["system"] };
const RETRACK_HOURS = 3;
/** How far back an allotment or pay-out is still looked for. */
const LOOKBACK_DAYS = 45;

const isoOf = (d: Date | string | null) => (d == null ? null : typeof d === "string" ? d.slice(0, 10) : new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10));
const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** Orders with something still to learn about. */
async function ordersToTrack(tenantId: string, onlyInvestor: string | undefined, force: boolean): Promise<OrderRow[]> {
  const since = new Date(Date.now() - LOOKBACK_DAYS * 86400_000);
  const stale = new Date(Date.now() - RETRACK_HOURS * 3600_000);
  return withTenant(
    tenantId,
    (tx) =>
      tx
        .select()
        .from(nseOrders)
        .where(
          and(
            eq(nseOrders.tenantId, tenantId),
            isNotNull(nseOrders.exchangeRef),
            onlyInvestor ? eq(nseOrders.investorId, onlyInvestor) : undefined,
            force ? undefined : or(isNull(nseOrders.trackedAt), lt(nseOrders.trackedAt, stale)),
            or(
              and(eq(nseOrders.kind, "xsip"), eq(nseOrders.status, "accepted")),
              and(eq(nseOrders.kind, "purchase"), inArray(nseOrders.status, ["placed", "accepted"]), isNull(nseOrders.allottedUnits), sql`${nseOrders.placedAt} >= ${since}`),
              and(eq(nseOrders.kind, "redemption"), inArray(nseOrders.status, ["placed", "accepted"]), isNull(nseOrders.payoutOn), sql`${nseOrders.placedAt} >= ${since}`)
            )
          )
        )
        .limit(500),
    SYS
  );
}

type Patch = Partial<typeof nseOrders.$inferInsert>;

async function readSips(creds: NseCredentials, sips: OrderRow[], today: string, out: Map<string, Patch>) {
  for (const group of chunks(sips, 50)) {
    const r = await nsePost(creds, NSE_PATHS.xsipInstDue, instalmentsPayload(group.map((o) => o.exchangeRef!)));
    if (!r.ok) continue;
    const rep = readReport(r.body);
    if (!rep.ok) continue;
    for (const o of group) {
      const row = rep.rows.map(instalmentFromReport).find((f) => f?.regNo === o.exchangeRef);
      const patch: Patch = { ...out.get(o.id) };
      if (row) {
        patch.nextDueDate = row.nextDue;
        if (row.paid != null) patch.instalmentsPaid = row.paid;
        if (row.amountPaid != null) patch.amountPaid = String(row.amountPaid);
        if (row.lastPaid) patch.lastPaidDate = row.lastPaid;
      }
      // A pause skips two instalments; after them the SIP runs again on its own.
      if (o.pausedFrom && o.frequency && addDaysIso(o.pausedFrom, periodDays(o.frequency) * 2) < today) patch.pausedFrom = null;
      out.set(o.id, patch);
    }
  }
}

/** Orders grouped so each NSE call stays inside one 30-day window and 50 ids. */
function byWindow(orders: OrderRow[], today: string): Array<{ from: string; to: string; orders: OrderRow[] }> {
  const dated = orders.map((o) => ({ o, d: isoOf(o.placedAt ?? o.createdAt) ?? today })).sort((a, b) => (a.d < b.d ? -1 : 1));
  const out: Array<{ from: string; to: string; orders: OrderRow[] }> = [];
  for (const { o, d } of dated) {
    const last = out[out.length - 1];
    if (last && last.orders.length < 50 && d <= last.to) last.orders.push(o);
    else {
      const [from, to] = windows30(addDaysIso(d, -1), today)[0] ?? [d, today];
      out.push({ from, to, orders: [o] });
    }
  }
  return out;
}

async function readAllotments(creds: NseCredentials, buys: OrderRow[], today: string, out: Map<string, Patch>) {
  for (const w of byWindow(buys, today)) {
    const r = await nsePost(creds, NSE_PATHS.allotment, allotmentPayload(w.orders.map((o) => o.exchangeRef!), w.from, w.to), 60_000);
    if (!r.ok) continue;
    const rep = readReport(r.body);
    if (!rep.ok) continue;
    const facts = rep.rows.map(allotmentFromReport).filter((f) => !!f);
    for (const o of w.orders) {
      const f = facts.find((x) => x.orderNo === o.exchangeRef);
      const patch: Patch = { ...out.get(o.id) };
      if (f) {
        patch.allottedUnits = String(f.units);
        patch.allottedNav = f.nav != null ? String(f.nav) : null;
        patch.allottedAmount = f.amount != null ? String(f.amount) : null;
        patch.allottedOn = f.on;
        patch.allottedFolio = f.folio;
        if (f.folio && !o.folioNo) patch.folioNo = f.folio;
      }
      out.set(o.id, patch);
    }
  }
}

async function readPayouts(creds: NseCredentials, sells: OrderRow[], today: string, out: Map<string, Patch>) {
  for (const w of byWindow(sells, today)) {
    const r = await nsePost(creds, NSE_PATHS.redemptionPayout, payoutPayload(w.orders.map((o) => o.exchangeRef!), w.from, w.to), 60_000);
    if (!r.ok) continue;
    const rep = readReport(r.body);
    if (!rep.ok) continue;
    const facts = rep.rows.map(payoutFromReport).filter((f) => !!f);
    for (const o of w.orders) {
      const f = facts.find((x) => x.orderId === o.exchangeRef);
      const patch: Patch = { ...out.get(o.id) };
      if (f) {
        patch.payoutAmount = f.amount != null ? String(f.amount) : null;
        patch.payoutOn = f.on;
        patch.payoutStatus = f.status;
        patch.payoutMode = f.mode;
      }
      out.set(o.id, patch);
    }
  }
}

/** Read NSE's reports for a firm's (or one client's) orders and record what they say. */
export async function trackOrders(tenantId: string, opts: { onlyInvestor?: string; force?: boolean } = {}): Promise<{ checked: number; updated: number }> {
  const creds = await withTenant(tenantId, (tx) => getNseOrderSettings(tx, tenantId), SYS);
  if (!creds) return { checked: 0, updated: 0 };
  const orders = await ordersToTrack(tenantId, opts.onlyInvestor, !!opts.force);
  if (!orders.length) return { checked: 0, updated: 0 };
  const today = indiaTodayIso();
  const patches = new Map<string, Patch>();
  await readSips(creds, orders.filter((o) => o.kind === "xsip"), today, patches);
  await readAllotments(creds, orders.filter((o) => o.kind === "purchase"), today, patches);
  await readPayouts(creds, orders.filter((o) => o.kind === "redemption"), today, patches);

  let updated = 0;
  await withTenant(
    tenantId,
    async (tx) => {
      const now = new Date();
      for (const o of orders) {
        const p = patches.get(o.id) ?? {};
        if (Object.keys(p).length) updated++;
        await tx
          .update(nseOrders)
          .set({ ...p, trackedAt: now, updatedAt: Object.keys(p).length ? now : o.updatedAt })
          .where(and(eq(nseOrders.id, o.id), eq(nseOrders.tenantId, tenantId)));
      }
    },
    SYS
  );
  return { checked: orders.length, updated };
}
