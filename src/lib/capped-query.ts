/**
 * A query the page can live without (a count, a dropdown's values), under its
 * own short time limit. Too slow, or failed: null, and the page's transaction
 * carries on as if it had never been asked — one slow figure must never take
 * the whole page down.
 */

import { sql, type SQL } from "drizzle-orm";

export async function runCapped<T = Record<string, unknown>>(tx: any, label: string, query: SQL, maxMs: number): Promise<T[] | null> {
  const before = (await tx.execute(sql`SELECT current_setting('statement_timeout') AS v`)).rows[0]?.v ?? "30s";
  await tx.execute(sql`SAVEPOINT capped_query`);
  try {
    await tx.execute(sql`SELECT set_config('statement_timeout', ${String(maxMs)}, true)`);
    const res = await tx.execute(query);
    await tx.execute(sql`SELECT set_config('statement_timeout', ${before}, true)`);
    await tx.execute(sql`RELEASE SAVEPOINT capped_query`);
    return res.rows;
  } catch (err) {
    // Also puts the time limit back.
    await tx.execute(sql`ROLLBACK TO SAVEPOINT capped_query`);
    const cause = (err as { cause?: { message?: string } })?.cause?.message;
    console.error(`[capped-query] ${label}: not loaded`, cause ?? (err as Error)?.message);
    return null;
  }
}
