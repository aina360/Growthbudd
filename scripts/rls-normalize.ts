/**
 * Convert (or revert) every standard tenant_isolation policy to the index-friendly shape.
 *
 *   npx tsx scripts/rls-normalize.ts            convert (what migrate:all does after every run)
 *   npx tsx scripts/rls-normalize.ts --dry      list what would change
 *   npx tsx scripts/rls-normalize.ts --revert   put every converted table back to the old shape
 *
 * Needs the privileged DATABASE_URL (the table owner). In production run it as a one-off under the
 * change lock: docker compose -f docker-compose.prod.yml run --rm migrate npx tsx scripts/rls-normalize.ts
 */
import "dotenv/config";
import pg from "pg";
import { normalizeTenantPolicies } from "./lib/rls-policies";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const pool = new pg.Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 10_000 });
  const client = await pool.connect();
  try {
    const revert = process.argv.includes("--revert");
    const dry = process.argv.includes("--dry");
    const r = await normalizeTenantPolicies(client, { revert, dry, log: console.log });
    if (!r.available) {
      console.error("[rls] migration 0334 is not applied yet (functions missing) — run migrate:all first.");
      process.exit(1);
    }
    for (const t of r.changed) console.log(`  ${dry ? "would change" : "changed"}: ${t}`);
    for (const t of r.other) console.log(`  bespoke policy, untouched: ${t}`);
    for (const t of r.ineligible) console.log(`  tenant_id nullable / no FK to tenants, untouched: ${t}`);
    for (const f of r.failed) console.error(`  FAILED ${f.table}: ${f.error}`);
    process.exit(r.failed.length ? 1 : 0);
  } finally {
    client.release();
    await pool.end();
  }
}
main().catch((e) => {
  console.error("[rls] fatal:", e?.message ?? e);
  process.exit(1);
});
