/**
 * Read-only database health / slowness check.
 *   docker exec app-worker-1 npx tsx scripts/perf-diagnose.ts
 * Prints: connections, cache hit ratio, slowest queries (pg_stat_statements, normalised - no values),
 * tables read by full scans, bloat, and anything waiting on a lock. Changes nothing, prints no data rows.
 */
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.APP_DATABASE_URL || process.env.DATABASE_URL, max: 1 });
const q = async (title: string, text: string) => {
  console.log(`\n== ${title}`);
  try {
    const r = await pool.query(text);
    if (!r.rows.length) { console.log("   (none)"); return; }
    for (const row of r.rows) console.log("   " + Object.values(row).map((v) => String(v ?? "").replace(/\s+/g, " ")).join(" | "));
  } catch (e) {
    console.log(`   not available: ${(e as Error).message.slice(0, 140)}`);
  }
};

async function main() {
  await q("server (version | size | connections now | max connections)", `
    SELECT version(), pg_size_pretty(pg_database_size(current_database())),
      (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()),
      current_setting('max_connections')`);
  await q("connections by state (state | count)", `
    SELECT coalesce(state,'?'), count(*) FROM pg_stat_activity WHERE datname = current_database() GROUP BY 1 ORDER BY 2 DESC`);
  await q("cache hit ratio, % (should be above 99)", `
    SELECT round(100.0 * sum(blks_hit) / nullif(sum(blks_hit) + sum(blks_read), 0), 2) FROM pg_stat_database WHERE datname = current_database()`);
  await q("slowest by TOTAL time (calls | mean ms | total s | rows | query)", `
    SELECT calls, round(mean_exec_time::numeric, 1), round((total_exec_time / 1000)::numeric, 1), rows, left(query, 170)
    FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
    ORDER BY total_exec_time DESC LIMIT 15`);
  await q("slowest by MEAN time, 20+ calls (calls | mean ms | max ms | query)", `
    SELECT calls, round(mean_exec_time::numeric, 1), round(max_exec_time::numeric, 0), left(query, 170)
    FROM pg_stat_statements WHERE calls >= 20 AND dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
    ORDER BY mean_exec_time DESC LIMIT 15`);
  await q("tables read by full scans (table | rows | seq scans | rows read by seq | index scans | size)", `
    SELECT relname, n_live_tup, seq_scan, seq_tup_read, coalesce(idx_scan, 0), pg_size_pretty(pg_total_relation_size(relid))
    FROM pg_stat_user_tables WHERE seq_scan > 100 AND n_live_tup > 5000 ORDER BY seq_tup_read DESC LIMIT 15`);
  await q("biggest tables (table | rows | size)", `
    SELECT relname, n_live_tup, pg_size_pretty(pg_total_relation_size(relid)) FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 12`);
  await q("dead rows / bloat (table | live | dead | last autovacuum)", `
    SELECT relname, n_live_tup, n_dead_tup, last_autovacuum FROM pg_stat_user_tables WHERE n_dead_tup > 10000 ORDER BY n_dead_tup DESC LIMIT 10`);
  await q("running longer than 5 s right now (state | seconds | query)", `
    SELECT state, round(extract(epoch FROM now() - query_start)::numeric), left(query, 150)
    FROM pg_stat_activity WHERE datname = current_database() AND state <> 'idle' AND pid <> pg_backend_pid()
      AND now() - query_start > interval '5 seconds' ORDER BY query_start LIMIT 10`);
  await q("waiting on a lock", `
    SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
