/**
 * Moves every standard tenant_isolation policy to the index-friendly shape (migration 0334), one table
 * at a time. Each ALTER POLICY runs in its own (auto-commit) transaction under a short lock_timeout, so
 * a busy table can never hold up a deploy and a half-finished run leaves every table with a complete,
 * working policy (the old and the new shape expose exactly the same rows). Safe to re-run: a table that
 * is already converted, and any bespoke policy, is left alone.
 *
 * Used by scripts/migrate-all.ts after every run, and by scripts/rls-normalize.ts (--revert, --dry).
 */
import type { PoolClient } from "pg";

export type NormalizeResult = {
  available: boolean;
  changed: string[];
  alreadyDone: number;
  other: string[];
  /** tenant_id nullable or without a foreign key to tenants: the new shape could show an admin different rows */
  ineligible: string[];
  failed: Array<{ table: string; error: string }>;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function normalizeTenantPolicies(
  client: PoolClient,
  opts: { revert?: boolean; dry?: boolean; log?: (line: string) => void } = {}
): Promise<NormalizeResult> {
  const log = opts.log ?? (() => {});
  const toNew = !opts.revert;
  const out: NormalizeResult = { available: true, changed: [], alreadyDone: 0, other: [], ineligible: [], failed: [] };

  const has = await client.query(
    "SELECT to_regprocedure('app_set_tenant_policy(regclass,boolean)') IS NOT NULL AS ok"
  );
  if (!has.rows[0]?.ok) {
    out.available = false;
    return out;
  }

  const tables = (
    await client.query(
      "SELECT t::text AS t, app_tenant_policy_shape(t) AS shape FROM app_tenant_policy_tables() t"
    )
  ).rows as Array<{ t: string; shape: string }>;

  const from = toNew ? "old" : "new";
  const to = toNew ? "new" : "old";
  for (const { t, shape } of tables) {
    if (shape === to) {
      out.alreadyDone++;
      continue;
    }
    if (shape !== from) {
      out.other.push(t);
      continue;
    }
    if (toNew) {
      const ok = (await client.query("SELECT app_tenant_policy_eligible($1::regclass) AS ok", [t])).rows[0]?.ok;
      if (!ok) {
        out.ineligible.push(t);
        continue;
      }
    }
    if (opts.dry) {
      out.changed.push(t);
      continue;
    }
    let done = false;
    let lastErr = "";
    for (let attempt = 1; attempt <= 3 && !done; attempt++) {
      try {
        await client.query("SET lock_timeout = '5s'");
        await client.query("SELECT app_set_tenant_policy($1::regclass, $2)", [t, toNew]);
        out.changed.push(t);
        done = true;
      } catch (e: any) {
        lastErr = String(e?.message ?? e);
        // 55P03 = lock_not_available: the table is busy; wait and retry. Anything else will not get better.
        if (e?.code !== "55P03") break;
        await sleep(1000 * attempt);
      }
    }
    if (!done) out.failed.push({ table: t, error: lastErr });
  }
  await client.query("RESET lock_timeout").catch(() => {});
  log(
    `[rls] tenant policies → ${to}: ${out.changed.length} ${opts.dry ? "would change" : "changed"}, ` +
      `${out.alreadyDone} already ${to}, ${out.other.length} bespoke + ${out.ineligible.length} without NOT NULL/FK tenant_id (left alone), ` +
      `${out.failed.length} failed`
  );
  return out;
}
