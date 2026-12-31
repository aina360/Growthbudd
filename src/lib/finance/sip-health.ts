/**
 * SIP Health pack + EFFORTS snapshot (Finowise MIS ideas). SERVER-ONLY.
 *
 * SIP Health (firm-level, for a month):
 *   - Live SIP (₹ + count of SIPs) is the SIP book every dashboard shows (getSipBook)
 *   - Net SIP = Fresh − Stopped (fresh = new SIP business this month; stopped =
 *     sip_stop entries this month), from business entries
 *   - SIP Maturing this month (count + ₹) from sips.end_date
 *   - SIP Bounced/Rejected this month (count + ₹) from SIP transactions
 *
 * Fresh, stopped and maturing SIPs are monthly equivalents, like the live SIP
 * they are set against: a ₹500 daily SIP is not ₹500 a month. Bounced is the
 * money that did not come in, so it is the debits as they were.
 *
 * EFFORTS snapshot (actuals this month): new leads + review meetings/tasks done.
 *
 * `branchId` narrows every figure to one branch: a client fact follows the
 * client's branch; a business entry the client's branch, else the booking
 * RM's; a lead its own branch; a task its assignee's branch. Timestamps are
 * read in India calendar days.
 */

import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { monthBounds } from "@/lib/reports/board/periods";
import { entryInBranch, tsInIndiaDays } from "@/lib/reports/board/sql";
import { getSipBook, sipMonthlySql } from "@/lib/metrics/sip";

const n = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

export type SipHealth = {
  period: string;
  liveSip: { amount: number; count: number };
  fresh: { amount: number; count: number };
  /** Fresh SIP split: new-to-firm clients vs existing clients (₹). */
  freshNew: number;
  freshExisting: number;
  stopped: { amount: number; count: number };
  netSip: number;
  maturing: { amount: number; count: number };
  bounced: { amount: number; count: number };
  efforts: { newLeads: number; tasksCompleted: number; reviewsDone: number };
};

type Row = Record<string, unknown>;

async function one(tx: Tx, q: SQL): Promise<Row> {
  const res = await tx.execute(q);
  return (res.rows[0] as Row | undefined) ?? {};
}

export async function loadSipHealth(tx: Tx, period: string, opts: { tenantId: string; branchId?: string | null }): Promise<SipHealth> {
  const { start, end } = monthBounds(period);
  const b = opts.branchId ?? null;
  const entryBranch = b ? sql`AND ${entryInBranch(b)}` : sql``;
  const viaClient = (col: string) =>
    b ? sql`AND EXISTS (SELECT 1 FROM investors sh_i WHERE sh_i.id = ${sql.raw(col)} AND sh_i.branch_id = ${b})` : sql``;

  const live = await getSipBook(tx, { tenantId: opts.tenantId, ...(b ? { branchIds: [b] } : {}) });

  const monthly = sipMonthlySql("bel");
  const fresh = await one(tx, sql`
    SELECT COALESCE(SUM(${monthly}),0)::numeric AS amt, COUNT(*)::int AS cnt
      FROM business_entries be JOIN business_entry_lines bel ON bel.entry_id = be.id
     WHERE bel.txn_type IN ('sip','sip_topup') AND be.status IN ('confirmed','emailed')
       AND be.business_date >= ${start} AND be.business_date < ${end}
       ${entryBranch}
  `);

  // Fresh SIP split: new-to-firm (no prior SIP business) vs existing client.
  const freshSplit = await one(tx, sql`
    SELECT
      COALESCE(SUM(${monthly}) FILTER (WHERE NOT EXISTS (
        SELECT 1 FROM business_entries be2 JOIN business_entry_lines bel2 ON bel2.entry_id = be2.id
         WHERE be2.investor_id = be.investor_id AND bel2.txn_type IN ('sip','sip_topup') AND be2.business_date < ${start}
      )), 0)::numeric AS new_amt,
      COALESCE(SUM(${monthly}) FILTER (WHERE EXISTS (
        SELECT 1 FROM business_entries be2 JOIN business_entry_lines bel2 ON bel2.entry_id = be2.id
         WHERE be2.investor_id = be.investor_id AND bel2.txn_type IN ('sip','sip_topup') AND be2.business_date < ${start}
      )), 0)::numeric AS existing_amt
      FROM business_entries be JOIN business_entry_lines bel ON bel.entry_id = be.id
     WHERE bel.txn_type IN ('sip','sip_topup') AND be.status IN ('confirmed','emailed')
       AND be.business_date >= ${start} AND be.business_date < ${end}
       ${entryBranch}
  `);

  const stopped = await one(tx, sql`
    SELECT COALESCE(SUM(${monthly}),0)::numeric AS amt, COUNT(*)::int AS cnt
      FROM business_entries be JOIN business_entry_lines bel ON bel.entry_id = be.id
     WHERE bel.txn_type = 'sip_stop' AND be.status IN ('confirmed','emailed')
       AND be.business_date >= ${start} AND be.business_date < ${end}
       ${entryBranch}
  `);

  const maturing = await one(tx, sql`
    SELECT COALESCE(SUM(${sipMonthlySql("sips")}),0)::numeric AS amt, COUNT(*)::int AS cnt
      FROM sips
     WHERE end_date >= ${start} AND end_date < ${end}
       ${viaClient("sips.investor_id")}
  `);

  const bounced = await one(tx, sql`
    SELECT COALESCE(SUM(amount),0)::numeric AS amt, COUNT(*)::int AS cnt
      FROM transactions
     WHERE type = 'sip' AND status = 'rejected'
       AND order_date >= ${start} AND order_date < ${end}
       ${viaClient("transactions.investor_id")}
  `);

  // EFFORTS (actuals). Wrapped so a missing optional table never breaks the report.
  let newLeads = 0;
  let tasksCompleted = 0;
  let reviewsDone = 0;
  try {
    const createdInMonth = tsInIndiaDays(sql.raw("created_at"), start, end);
    const leadBranch = b ? sql`AND branch_id = ${b}` : sql``;
    const l = await one(tx, sql`SELECT COUNT(*)::int AS c FROM leads WHERE ${createdInMonth} ${leadBranch}`);
    newLeads = n(l.c);
  } catch {
    /* leads table optional */
  }
  try {
    const completedInMonth = tsInIndiaDays(sql.raw("tasks.completed_at"), start, end);
    const taskBranch = b
      ? sql`AND EXISTS (SELECT 1 FROM users sh_u WHERE sh_u.id = tasks.assignee_id AND sh_u.branch_id = ${b})`
      : sql``;
    const t = await one(tx, sql`
      SELECT COUNT(*)::int AS c,
             COUNT(*) FILTER (WHERE type IN ('review_meeting','review'))::int AS r
        FROM tasks WHERE status = 'completed' AND ${completedInMonth} ${taskBranch}`);
    tasksCompleted = n(t.c);
    reviewsDone = n(t.r);
  } catch {
    /* tasks optional */
  }

  return {
    period,
    liveSip: { amount: live.monthly, count: live.sips },
    fresh: { amount: n(fresh.amt), count: n(fresh.cnt) },
    freshNew: n(freshSplit.new_amt),
    freshExisting: n(freshSplit.existing_amt),
    stopped: { amount: n(stopped.amt), count: n(stopped.cnt) },
    netSip: n(fresh.amt) - n(stopped.amt),
    maturing: { amount: n(maturing.amt), count: n(maturing.cnt) },
    bounced: { amount: n(bounced.amt), count: n(bounced.cnt) },
    efforts: { newLeads, tasksCompleted, reviewsDone },
  };
}
