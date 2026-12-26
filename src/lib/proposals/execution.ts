/**
 * Did the client actually invest what they accepted?
 *
 * Accepted proposals are matched to the purchases that follow in the RTA feed,
 * so "Executed" is a fact rather than a status someone remembered to set, and
 * "₹ proposed vs ₹ invested" becomes a number for the first time.
 *
 * Rules, kept deliberately plain so an RM can check one by hand:
 *  - Only ACCEPTED lines count (a partly accepted proposal's untaken lines are
 *    not expected to be executed).
 *  - Only new money: SIP and lumpsum mutual-fund lines, matched to successful
 *    inflow transactions of type purchase / sip / lumpsum. SWP and STP move
 *    money already invested; insurance and PMS are not in the RTA feed.
 *  - The window is acceptance (less a day's grace — clients often invest the
 *    same day the RM records it) through one year, the same first-year basis
 *    every proposal value in the CRM uses.
 *  - A purchase counts toward at most one line.
 *  - A family proposal's line is matched to the member it names.
 *  - A change to the portfolio (redeem, switch, redeem & repurchase, stop a
 *    SIP) is DONE when the money left the scheme, or the SIP stopped. It is
 *    never "invested": that money was already with the firm. A repurchase's
 *    purchase is `moved`, so it cannot settle a new SIP or lumpsum line twice.
 *  - A changed SIP is done when the SIP carries the new amount (or day), or an
 *    instalment of the new amount is debited. Only the EXTRA of a SIP that went
 *    up is new money.
 *
 * Scheme names are compared by their significant words, tolerating the
 * registrar's spelling ("NIPPON INDIA SMALL CAP FUND-GROWTH PLAN") against the
 * proposal's ("Nippon India Small Cap Fund - Growth") and abbreviations
 * ("ICICI Pru" / "ICICI Prudential"). Codes are not used: the RTA feed carries
 * the registrar's product codes, which do not match AMFI's (see
 * lib/finance/scheme-match.ts).
 */

import { sql } from "drizzle-orm";
import { normSchemeName } from "@/lib/finance/scheme-match";
import { goesInto, isLeaving, isPortfolioChange, itemMonthly, itemOneTime, itemSipRaised, recommendationType } from "./items";
import { lineMemberIds } from "./members-core";
import { PROPOSAL_PORTFOLIO_FLAG } from "./portfolio-flag";
import { createNotification } from "@/lib/notifications/create";

type Tx = any;

/** Words that don't distinguish one scheme from another. */
const NOISE = new Set([
  "fund", "plan", "option", "opt", "growth", "regular", "direct", "reg", "dir", "gr", "idcw",
  "dividend", "div", "payout", "reinvestment", "the", "of", "and", "scheme", "mutual", "mf",
]);

function significant(name: string | null | undefined): string[] {
  return normSchemeName(name).split(" ").filter((w) => w && !NOISE.has(w));
}

const tokenEq = (a: string, b: string) =>
  a === b || (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)));

/** Same scheme? Every significant word of the shorter name appears in the other. */
export function schemeMatches(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = significant(a), y = significant(b);
  if (x.length < 2 || y.length < 2) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((w) => long.some((v) => tokenEq(w, v)));
}

export type ExecutionLine = { index: number; schemeName: string; proposed: number; invested: number; transactionIds: string[]; /** A portfolio change: has it happened? */ done?: boolean; /** ₹ that landed in the new scheme. */ moved?: number };

/** First-year proposed money for one accepted line. */
function lineProposed(item: any): number {
  return (itemOneTime(item) ?? 0) + (itemMonthly(item) ?? itemSipRaised(item) ?? 0) * 12;
}

type Txn = {
  id: string; scheme_name: string | null; amount: string | number; order_date: string;
  /** Absent = the proposal's own client, buying. */
  investor_id?: string | null; outflow?: boolean; type?: string;
};
export type StoppedSip = { id: string; stopped_on: string | null };
/** A SIP a "Change SIP" line names, as it runs today. */
export type SipNow = { id: string; amount: string | number; day: string | null };

/** Pure: assign each purchase to at most one accepted line. */
export function matchLines(products: any[], acceptedItems: number[] | null, txns: Txn[], stopped: StoppedSip[] = [], sipsNow: SipNow[] = []): ExecutionLine[] {
  const accepted = acceptedItems ?? products.map((_, i) => i);
  const lines: ExecutionLine[] = [];
  const used = new Set<string>();
  const theirs = (it: any, t: Txn) => !it.memberId || !t.investor_id || t.investor_id === it.memberId;
  // Changes first: a repurchase takes its own purchase (the same money, within
  // 5%), so what is left is new money for the SIP and lumpsum lines.
  for (const i of accepted) {
    const it = products[i];
    const rt = recommendationType(it);
    if (it?.kind !== "mf" || !isPortfolioChange(rt)) continue;
    const line: ExecutionLine = { index: i, schemeName: String(it.schemeName ?? ""), proposed: 0, invested: 0, transactionIds: [], done: false };
    if (rt === "sip_stop") line.done = stopped.some((s) => s.id === it.sipId);
    if (rt === "sip_change") {
      const was = Number(it.sipAmount) || 0, now = Number(it.newSipAmount) || was;
      const s = sipsNow.find((x) => x.id === it.sipId);
      line.proposed = lineProposed(it);
      line.done = !!s && Number(s.amount) === now && (!it.sipDay || Number(it.sipDay) === Number(it.sipDayNow) || Number(s.day) === Number(it.sipDay));
      if (now !== was) {
        for (const t of txns) {
          if (t.outflow || t.type !== "sip" || used.has(t.id) || !theirs(it, t) || !schemeMatches(it.schemeName, t.scheme_name)) continue;
          // The registrar's amount is short by the stamp duty.
          if (Math.abs(Number(t.amount ?? 0) - now) > now * 0.001) continue;
          used.add(t.id);
          line.transactionIds.push(t.id);
          if (now > was) line.invested += now - was;
        }
        if (line.transactionIds.length) line.done = true;
      }
    }
    if (isLeaving(rt)) {
      const out = txns.filter((t) => t.outflow && !used.has(t.id) && theirs(it, t) && schemeMatches(it.schemeName, t.scheme_name));
      // All units may leave as several rows; an amount as one.
      const took = it.allUnits ? out : out.slice(0, 1);
      for (const t of took) { used.add(t.id); line.transactionIds.push(t.id); }
      line.done = took.length > 0;
      if (line.done && goesInto(rt)) {
        const paid = took.reduce((s, t) => s + Number(t.amount ?? 0), 0);
        const into = txns.find((t) => !t.outflow && t.type !== "sip" && !used.has(t.id) && theirs(it, t) && schemeMatches(it.toSchemeName, t.scheme_name)
          && Math.abs(Number(t.amount ?? 0) - paid) <= paid * 0.05);
        if (into) { used.add(into.id); line.transactionIds.push(into.id); line.moved = Number(into.amount ?? 0); }
        // Redeemed is half of it: it is done when the new scheme is bought.
        else if (rt === "redeem_repurchase") line.done = false;
      }
    }
    lines.push(line);
  }
  for (const i of accepted) {
    const it = products[i];
    if (it?.kind !== "mf") continue;
    const rt = recommendationType(it);
    if (rt !== "sip" && rt !== "lumpsum") continue;
    const line: ExecutionLine = { index: i, schemeName: String(it.schemeName ?? ""), proposed: lineProposed(it), invested: 0, transactionIds: [] };
    for (const t of txns) {
      if (t.outflow || used.has(t.id) || !theirs(it, t) || !schemeMatches(it.schemeName, t.scheme_name)) continue;
      used.add(t.id);
      line.invested += Number(t.amount ?? 0);
      line.transactionIds.push(t.id);
    }
    lines.push(line);
  }
  return lines.sort((a, b) => a.index - b.index);
}

/**
 * Match every recently accepted proposal in one firm. Idempotent: re-running
 * recomputes the same figures. Returns counts for the nightly report.
 */
export async function matchProposalExecutions(tx: Tx, tenantId: string): Promise<{ checked: number; executed: number; newlyExecuted: number }> {
  const proposals = (
    await tx.execute(sql`
      SELECT p.id, p.proposal_number, p.recipient_name, p.status, p.products, p.accepted_items,
             p.accepted_at, p.executed_at, p.prepared_by_user_id,
             COALESCE(p.investor_id, l.converted_investor_id) AS investor_id
        FROM proposals p
        LEFT JOIN leads l ON l.id = p.lead_id
       WHERE p.tenant_id = ${tenantId}::uuid
         AND p.status IN ('accepted', 'partially_approved', 'executed')
         AND p.accepted_at IS NOT NULL
         AND p.accepted_at > now() - interval '400 days'
    `)
  ).rows as Array<{
    id: string; proposal_number: string; recipient_name: string; status: string; products: any[];
    accepted_items: number[] | null; accepted_at: string; executed_at: string | null;
    prepared_by_user_id: string | null; investor_id: string | null;
  }>;

  const portfolioOn = (await tx.execute(sql`
    SELECT 1 FROM subscriptions WHERE tenant_id = ${tenantId}::uuid AND feature_flags_override ->> ${PROPOSAL_PORTFOLIO_FLAG} = 'true' LIMIT 1`)).rows.length > 0;

  let executed = 0, newlyExecuted = 0;
  for (const p of proposals) {
    const products = Array.isArray(p.products) ? p.products : [];
    // The client, and the family members the lines name. A lead not yet
    // converted has no folios, so nothing can have landed.
    const who = [...new Set([p.investor_id, ...lineMemberIds(products)].filter((x): x is string => !!x))];
    if (!who.length) continue;
    const txns = (
      await tx.execute(sql`
        SELECT id, scheme_name, amount, order_date::text AS order_date, investor_id, type, (direction = 'outflow') AS outflow
          FROM transactions
         WHERE tenant_id = ${tenantId}::uuid
           AND investor_id IN (${sql.join(who.map((id) => sql`${id}::uuid`), sql`, `)})
           AND ((direction = 'inflow' AND type IN ('purchase', 'sip', 'lumpsum'))
             OR (direction = 'outflow' AND type IN ('redemption', 'switch')))
           AND status IN ('processed', 'successful')
           AND order_date >= (${p.accepted_at}::timestamptz AT TIME ZONE 'Asia/Kolkata')::date - 1
           AND order_date <= (${p.accepted_at}::timestamptz AT TIME ZONE 'Asia/Kolkata')::date + 365
         ORDER BY order_date, id
      `)
    ).rows as Txn[];
    // A line without a member is the client's own.
    const named = products.map((it) => (it?.memberId || !p.investor_id ? it : { ...it, memberId: p.investor_id }));
    const sipIds = products.map((it) => it?.sipId).filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x));
    const stopped = sipIds.length
      ? ((await tx.execute(sql`
          SELECT id, end_date::text AS stopped_on FROM sips
           WHERE tenant_id = ${tenantId}::uuid AND id IN (${sql.join(sipIds.map((id) => sql`${id}::uuid`), sql`, `)})
             AND status IN ('stopped', 'completed', 'expired')`)).rows as StoppedSip[])
      : [];

    const sipsNow = sipIds.length && products.some((it) => recommendationType(it) === "sip_change")
      ? ((await tx.execute(sql`
          SELECT id, amount, sip_date AS day FROM sips
           WHERE tenant_id = ${tenantId}::uuid AND id IN (${sql.join(sipIds.map((id) => sql`${id}::uuid`), sql`, `)})
             AND status IN ('active', 'pending', 'paused')`)).rows as SipNow[])
      : [];

    const lines = matchLines(named, p.accepted_items, txns, stopped, sipsNow);
    const invested = lines.reduce((s, l) => s + l.invested, 0);
    // A proposal that only changes the portfolio is executed once every change
    // is done (firms with the portfolio changes on); new money, once any lands.
    const changes = lines.filter((l) => l.done !== undefined);
    const changed = portfolioOn && changes.length > 0 && changes.length === lines.length && changes.every((l) => l.done);
    if (invested <= 0 && !changed) continue;

    const firstTxn = txns.find((t) => lines.some((l) => l.transactionIds.includes(t.id)));
    await tx.execute(sql`
      UPDATE proposals
         SET status = 'executed',
             executed_amount = ${Math.round(invested * 100) / 100},
             executed_at = COALESCE(executed_at, ${firstTxn?.order_date ?? null}::date),
             execution = ${JSON.stringify({ matchedAt: new Date().toISOString(), lines })}::jsonb,
             updated_at = now()
       WHERE id = ${p.id}::uuid
    `);
    executed++;

    if (!p.executed_at) {
      newlyExecuted++;
      if (p.prepared_by_user_id) {
        await createNotification(tx, {
          tenantId,
          userId: p.prepared_by_user_id,
          kind: "proposal.executed",
          title: `${String(p.recipient_name ?? "").split(" ")[0] || "Your client"} ${invested > 0 ? "has invested" : "is all set"} — ${p.proposal_number} is executed`,
          body: invested > 0 ? `₹${Math.round(invested).toLocaleString("en-IN")} landed against the accepted recommendations.` : "Every change in the proposal shows in the registrar's data.",
          linkUrl: `/dashboard/proposals/${p.id}`,
          severity: "success",
          meta: { proposalId: p.id },
        });
      }
    }
  }
  return { checked: proposals.length, executed, newlyExecuted };
}
