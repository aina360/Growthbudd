/**
 * migrate:all — the single source of truth for applying the hand-written
 * SQL migrations under drizzle/migrations/*.sql.
 *
 * Why this exists: the repo accumulated ~30 numbered SQL files (RLS,
 * perf indexes, every feature table since 0001) that were applied
 * one-by-one via scripts/apply-migration.ts with NO record of what ran.
 * A fresh DB rebuild had no way to know the correct order or what was
 * already applied. This runner fixes that:
 *
 *   1. Ensures a `_applied_migrations` ledger table exists.
 *   2. Lists drizzle/migrations/*.sql sorted by filename (zero-padded
 *      numeric prefix → lexicographic == chronological).
 *   3. Applies each file NOT already in the ledger, inside its own
 *      transaction, then records { filename, checksum, applied_at }.
 *   4. If a file's checksum changed after it was applied, it WARNS (we
 *      never silently re-run — edit-after-apply is a mistake to surface).
 *
 * Idempotent: re-running applies only new files. Safe in CI + prod.
 *
 * Usage:
 *   npm run migrate:all                apply all pending
 *   npm run migrate:all -- --dry       list pending without applying
 *   npm run migrate:all -- --baseline  record pending files as applied WITHOUT
 *                                      running them — for adopting the ledger
 *                                      on a DB that was already migrated the
 *                                      old one-by-one way. Apply any genuinely
 *                                      new files first, then baseline.
 */

import "dotenv/config";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { splitStatements } from "./lib/sql-split";
import { normalizeTenantPolicies } from "./lib/rls-policies";

// This runner applies schema/RLS migrations cross-tenant, so it legitimately
// needs system (RLS-bypassing) DB access. withSystem() is gated by this flag;
// default it on for the migrator unless the operator explicitly disabled it.
// (Read at call-time inside withSystem, so setting it here is sufficient.)
process.env.ALLOW_SYSTEM_TX = process.env.ALLOW_SYSTEM_TX ?? "1";

// NOTE: db/client.ts is imported DYNAMICALLY inside main() (not here), because
// it picks its connection string at module-load time and prefers
// APP_DATABASE_URL — the restricted runtime role that lacks DDL. Migrations
// need DDL, so we force the privileged DATABASE_URL first, then import.

const MIGRATIONS_DIR = join(process.cwd(), "drizzle", "migrations");
const DRY = process.argv.includes("--dry");
/**
 * --baseline: adopt the ledger on a DB that is ALREADY migrated. Records every
 * on-disk migration as applied WITHOUT executing it. Use this exactly once when
 * introducing the ledger on an existing database (ours already had 0001-00xx
 * applied the old one-by-one way, and several early files aren't idempotent so
 * re-running them would error). After baselining, plain `migrate:all` applies
 * only genuinely-new files.
 */
const BASELINE = process.argv.includes("--baseline");

function checksum(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

async function main() {
  // Migrations need DDL — always connect as the privileged role (DATABASE_URL),
  // even when APP_DATABASE_URL (the restricted runtime role) is also set. Point
  // the shared client at the master URL BEFORE importing it (it reads the
  // connection string at module load).
  if (process.env.DATABASE_URL) process.env.APP_DATABASE_URL = process.env.DATABASE_URL;
  const { withSystem, pool } = await import("../src/db/client");

  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort(); // zero-padded numeric prefixes sort chronologically

  await withSystem(async (tx) => {
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS _applied_migrations (
        filename text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
  });

  const appliedRows = await withSystem(async (tx) =>
    (
      await tx.execute(sql`SELECT filename, checksum FROM _applied_migrations`)
    ).rows as Array<{ filename: string; checksum: string }>
  );
  const applied = new Map(appliedRows.map((r) => [r.filename, r.checksum]));

  const pending: string[] = [];
  const drifted: string[] = [];
  for (const f of files) {
    const text = readFileSync(join(MIGRATIONS_DIR, f), "utf8");
    const cs = checksum(text);
    if (!applied.has(f)) {
      pending.push(f);
    } else if (applied.get(f) !== cs) {
      drifted.push(f);
    }
  }

  if (drifted.length) {
    console.warn(
      `[migrate] ⚠ ${drifted.length} already-applied file(s) changed on disk (NOT re-run):`
    );
    for (const f of drifted) console.warn(`    ~ ${f}`);
    console.warn(
      "    If a change is intentional, add a NEW migration instead of editing an applied one."
    );
  }

  // Bootstrap gate. A file whose header carries
  //     -- migrate:skip-if-table-exists <table>
  // recreates schema that existing databases got from `drizzle-kit push`
  // (0000_base_schema.sql → tenants, 0044a_financial_plans.sql → financial_plans).
  // Where that table already exists (production, every dev DB) record the file
  // as applied WITHOUT executing it — the SQL is guarded anyway, but a later
  // migration may have dropped a constraint it would otherwise re-add. Only an
  // empty database actually runs it.
  for (const f of [...pending]) {
    const text = readFileSync(join(MIGRATIONS_DIR, f), "utf8");
    const m = text.slice(0, 2000).match(/^--\s*migrate:skip-if-table-exists\s+([a-z_][a-z0-9_]*)\s*$/m);
    if (!m) continue;
    const table = m[1];
    const exists = await withSystem(async (tx) => {
      const r = await tx.execute(sql`SELECT to_regclass(${"public." + table}) IS NOT NULL AS ok`);
      return Boolean((r.rows[0] as { ok?: boolean } | undefined)?.ok);
    });
    if (!exists) continue;
    if (!DRY) {
      const cs = checksum(text);
      await withSystem(async (tx) => {
        await tx.execute(sql`
          INSERT INTO _applied_migrations (filename, checksum)
          VALUES (${f}, ${cs})
          ON CONFLICT (filename) DO NOTHING
        `);
      });
    }
    console.log(
      `[migrate] ${f}: ${table} already exists — ${DRY ? "would be" : ""} recorded as applied without executing.`
    );
    pending.splice(pending.indexOf(f), 1);
  }

  // After every run (also when nothing is pending, so a table that could not be converted last time is
  // retried): give every standard tenant_isolation policy the index-friendly shape (migration 0335).
  // Never fatal — the old shape is just as correct, only slower — and RLS_NORMALIZE=0 turns it off.
  const normalizePolicies = async () => {
    if (DRY || BASELINE || process.env.RLS_NORMALIZE === "0") return;
    const client = await pool.connect();
    try {
      const r = await normalizeTenantPolicies(client, { log: console.log });
      for (const f of r.failed) console.warn(`[rls] ⚠ could not convert ${f.table}: ${f.error} (will retry next run)`);
    } catch (e: any) {
      console.warn(`[rls] ⚠ policy normalisation skipped: ${e?.message ?? e}`);
    } finally {
      client.release();
    }
  };

  if (pending.length === 0) {
    console.log("[migrate] up to date — nothing to apply.");
    await normalizePolicies();
    process.exit(0);
  }

  // --baseline: record pending files as applied WITHOUT running them. For
  // adopting the ledger on an already-migrated DB. (Apply any genuinely-new
  // files the normal way FIRST, then baseline — never baseline a file whose
  // SQL hasn't actually run against this database.)
  if (BASELINE) {
    console.log(`[migrate] --baseline: recording ${pending.length} file(s) as applied WITHOUT executing:`);
    for (const f of pending) {
      const text = readFileSync(join(MIGRATIONS_DIR, f), "utf8");
      const cs = checksum(text);
      await withSystem(async (tx) => {
        await tx.execute(sql`
          INSERT INTO _applied_migrations (filename, checksum)
          VALUES (${f}, ${cs})
          ON CONFLICT (filename) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = now()
        `);
      });
      console.log(`    = ${f}`);
    }
    console.log(`[migrate] baseline complete — ledger now tracks ${pending.length} file(s).`);
    process.exit(0);
  }

  console.log(`[migrate] ${pending.length} pending:`);
  for (const f of pending) console.log(`    + ${f}`);

  if (DRY) {
    console.log("[migrate] --dry: not applying.");
    process.exit(0);
  }

  for (const f of pending) {
    const text = readFileSync(join(MIGRATIONS_DIR, f), "utf8");
    const cs = checksum(text);
    process.stdout.write(`[migrate] applying ${f} … `);
    // Run the file on a RAW pg client, not through drizzle.
    //
    // drizzle's execute() goes down node-postgres' EXTENDED query protocol,
    // and that protocol permits exactly one statement per message — so a file
    // with two statements fails, whatever they are. Verified: even
    // "CREATE TABLE a (id int); CREATE TABLE b (id int);" is rejected. Every
    // migration here is multi-statement, which is why this runner has never
    // been able to apply one and why CI's "Migrate · RLS coverage" job has
    // never gone green. It went unnoticed because production's history was
    // adopted with --baseline (recorded, never executed).
    //
    // client.query(string) uses the SIMPLE protocol, which is what psql uses
    // and what multi-statement SQL requires. Errors also arrive intact instead
    // of being truncated into drizzle's "Failed query: …" wrapper.
    //
    // A file whose header carries
    //     -- migrate:no-transaction
    // is applied statement by statement with NO surrounding transaction. Some
    // statements simply cannot run inside one — `CREATE INDEX CONCURRENTLY`
    // being the case that forced this — and a multi-statement simple query is
    // itself an implicit transaction, so the statements must also be sent
    // separately. Such a file gives up all-or-nothing: it MUST be written so a
    // re-run after a partial failure is safe (IF NOT EXISTS, and clean up
    // anything a failed attempt leaves behind).
    // Scanned over the whole file, not just the header: the marker changes how
    // the file is APPLIED, so missing it because a header ran long would fail in
    // a way that reads like a SQL bug.
    const noTx = /^--\s*migrate:no-transaction\s*$/m.test(text);
    const client = await pool.connect();
    try {
      if (noTx) {
        await client.query("SELECT set_config('app.is_platform_admin', 'true', false)");
        for (const stmt of splitStatements(text)) await client.query(stmt);
      } else {
        await client.query("BEGIN");
        // Mirror withSystem(): the platform-admin branch of every RLS policy.
        await client.query("SELECT set_config('app.is_platform_admin', 'true', true)");
        await client.query(text);
      }
      await client.query(
        `INSERT INTO _applied_migrations (filename, checksum)
         VALUES ($1, $2)
         ON CONFLICT (filename) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = now()`,
        [f, cs]
      );
      if (!noTx) await client.query("COMMIT");
      console.log("ok");
    } catch (err: any) {
      await client.query("ROLLBACK").catch(() => {});
      console.log("FAILED");
      // Postgres reports the position; surface it so the failing statement is
      // findable rather than guessed at.
      console.error(`  ${err?.message ?? err}`);
      if (err?.position) console.error(`  at character ${err.position}`);
      if (err?.detail) console.error(`  detail: ${err.detail}`);
      if (err?.hint) console.error(`  hint: ${err.hint}`);
      process.exit(1);
    } finally {
      client.release();
    }
  }
  await normalizePolicies();
  console.log(`[migrate] done — applied ${pending.length} migration(s).`);
  process.exit(0);
}

main().catch((err) => {
  console.error("[migrate] fatal:", err?.message ?? err);
  process.exit(1);
});
