/**
 * The two figures the Transactions page shows beside its rows: how many match,
 * and the fund houses in the AMC filter. Both once read the firm's whole ledger
 * — every transaction joined to its client — on every open, and at a firm with
 * lakhs of transactions that ran past the 30 second limit and the page failed
 * (Ahpal, 2027-01-02). They are capped now: too slow leaves the figure out.
 */

import { sql, type SQL } from "drizzle-orm";
import { runCapped } from "@/lib/capped-query";
import { clientFilterFromParams } from "@/lib/dashboard/my/window";
import { ADVANCED_FILTER_PARAM } from "@/lib/filter/url-ast";
import { buildTransactionConditions, transactionClientCondition, type TxListParams } from "./list-filters";

const MAX_MS = 5_000;
const CLIENT_KEYS = ["q", "rm", "branch", "segment", "category", "fam", "tag", "src", ADVANCED_FILTER_PARAM];

/** Nothing chosen looks at the client: only the live-client rule applies to them. */
export function onlyLiveClientRule(sp: TxListParams): boolean {
  return CLIENT_KEYS.every((k) => (sp[k] ?? "").trim() === "") && !clientFilterFromParams(sp as Record<string, string | undefined>);
}

/**
 * Rows matching the page's filters, or null when it takes too long to say.
 * With no client filter it is the ledger's count (answered from an index) less
 * the rows of the few clients in Trash or merged away, never a join of every
 * transaction to its client.
 */
export async function countTransactions(tx: any, sp: TxListParams, tenantId: string, scope?: SQL): Promise<number | null> {
  const own = sql.join([sql`transactions.tenant_id = ${tenantId}::uuid`, ...buildTransactionConditions(sp)], sql` AND `);
  const client = transactionClientCondition(sp, tenantId);
  const query = !scope && onlyLiveClientRule(sp)
    ? sql`
        WITH hidden AS MATERIALIZED (
          SELECT id FROM investors WHERE tenant_id = ${tenantId}::uuid AND (deleted_at IS NOT NULL OR merged_into_id IS NOT NULL)
        )
        SELECT (SELECT count(*) FROM transactions WHERE ${own})
             - (SELECT COALESCE(sum(h.n), 0) FROM hidden
                 CROSS JOIN LATERAL (SELECT count(*) AS n FROM transactions WHERE transactions.investor_id = hidden.id AND ${own} OFFSET 0) h) AS n`
    : sql`
        SELECT count(*) AS n FROM transactions JOIN investors ON investors.id = transactions.investor_id
         WHERE ${own} AND ${client} AND ${scope ?? sql`TRUE`}`;
  const rows = await runCapped<{ n: string }>(tx, "transactions count", query, MAX_MS);
  return rows ? Number(rows[0]?.n ?? 0) : null;
}

/**
 * The firm's fund houses, A to Z: one index step per name
 * (transactions_tenant_amc_idx), not a read of every row.
 */
export async function loadAmcNames(tx: any, tenantId: string): Promise<string[]> {
  const next = (after: SQL) => sql`(SELECT t.amc_name FROM transactions t
    WHERE t.tenant_id = ${tenantId}::uuid AND t.amc_name > ${after} ORDER BY t.amc_name LIMIT 1)`;
  const rows = await runCapped<{ v: string }>(tx, "transactions AMC list", sql`
    WITH RECURSIVE a(v, n) AS (
      SELECT ${next(sql`''`)}, 1
      UNION ALL
      SELECT ${next(sql`a.v`)}, a.n + 1 FROM a WHERE a.v IS NOT NULL AND a.n < 200
    )
    SELECT v FROM a WHERE v IS NOT NULL`, MAX_MS);
  return (rows ?? []).map((r) => r.v);
}
