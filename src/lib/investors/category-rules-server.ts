/**
 * Automatic client categories — loading the rule and grading the book.
 * The rule itself (who is graded, on what, first match wins) is in
 * category-rules.ts. Pass a transaction opened with withTenant.
 */

import { sql, type SQL } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { aliveClient } from "@/lib/metrics/scope";
import { loadCategoryRows } from "./client-categories-server";
import { categoryLadder, readCategoryRule, stepUsable, type CategoryRule, type LadderStep } from "./category-rules";

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];

export async function loadCategoryRule(tx: Tx, tenantId: string): Promise<CategoryRule> {
  const r = await tx.execute(sql`SELECT family_settings -> 'categoryRule' AS rule FROM tenants WHERE id = ${tenantId}::uuid`);
  return readCategoryRule((r.rows[0] as { rule?: unknown } | undefined)?.rule);
}

/** Stored beside the family settings, without touching them. */
export async function saveCategoryRule(tx: Tx, tenantId: string, rule: CategoryRule): Promise<void> {
  await tx.execute(sql`
    UPDATE tenants
       SET family_settings = coalesce(family_settings, '{}'::jsonb) || jsonb_build_object('categoryRule', ${JSON.stringify(rule)}::jsonb),
           updated_at = now()
     WHERE id = ${tenantId}::uuid`);
}

/** True when the firm grades clients automatically (the forms then show the category read-only). */
export async function categoryIsAuto(tx: Tx, tenantId: string): Promise<boolean> {
  return (await loadCategoryRule(tx, tenantId)).enabled;
}

/** CASE … END giving the category for household figures h.aum / h.sip. */
function caseSql(ladder: LadderStep[]): SQL {
  const last = ladder[ladder.length - 1];
  const whens = ladder
    .filter((s) => !s.catchAll && stepUsable(s))
    .map((s) => {
      const conds: SQL[] = [];
      if (s.minAum !== null) conds.push(sql`h.aum >= ${s.minAum}::numeric`);
      if (s.minSip !== null) conds.push(sql`h.sip >= ${s.minSip}::numeric`);
      return sql`WHEN ${sql.join(conds, sql` OR `)} THEN ${s.code}::text`;
    });
  return whens.length ? sql`CASE ${sql.join(whens, sql` `)} ELSE ${last.code}::text END` : sql`${last.code}::text`;
}

/**
 * The graded households: a family head with the family's live total, or a
 * client in no family with their own. Members are not in it. `investorIds`
 * narrows it to the households those clients belong to.
 */
function gradedSql(tenantId: string, ladder: LadderStep[], investorIds?: string[]): SQL {
  // drizzle spreads a JS array into a parameter list, so build ARRAY[…] by hand.
  const ids = investorIds?.length ? sql`ARRAY[${sql.join(investorIds.map((id) => sql`${id}`), sql`, `)}]::uuid[]` : null;
  const scope = ids
    ? sql`AND (i.id = ANY(${ids})
              OR i.family_id IN (SELECT s.family_id FROM investors s WHERE s.id = ANY(${ids}) AND s.family_id IS NOT NULL))`
    : sql``;
  return sql`
    fam AS (
      SELECT m.family_id, sum(coalesce(m.aum, 0)) AS aum, sum(coalesce(m.active_sip_amount, 0)) AS sip
        FROM investors m
       WHERE m.tenant_id = ${tenantId}::uuid AND m.family_id IS NOT NULL AND ${aliveClient("m")}
       GROUP BY m.family_id
    ),
    h AS (
      SELECT i.id, coalesce(upper(btrim(i.client_category)), '') AS old,
             CASE WHEN f.id IS NULL THEN coalesce(i.aum, 0) ELSE coalesce(fam.aum, 0) END AS aum,
             CASE WHEN f.id IS NULL THEN coalesce(i.active_sip_amount, 0) ELSE coalesce(fam.sip, 0) END AS sip
        FROM investors i
        LEFT JOIN families f ON f.id = i.family_id AND f.tenant_id = i.tenant_id
        LEFT JOIN fam ON fam.family_id = i.family_id
       WHERE i.tenant_id = ${tenantId}::uuid AND ${aliveClient("i")}
         AND (f.id IS NULL OR f.primary_investor_id = i.id)
         ${scope}
    ),
    t AS (SELECT h.id, h.old, ${caseSql(ladder)} AS cat FROM h)`;
}

export type CategoryPreview = {
  /** Graded clients per category under the rule. */
  counts: Record<string, number>;
  /** How many of them would change category. */
  changing: number;
  graded: number;
};

/** What the rule would do, changing nothing. */
export async function previewCategoryRule(tx: Tx, tenantId: string, rule: CategoryRule): Promise<CategoryPreview> {
  const ladder = categoryLadder(rule, await loadCategoryRows(tx));
  if (!ladder.length) return { counts: {}, changing: 0, graded: 0 };
  const r = await tx.execute(sql`
    WITH ${gradedSql(tenantId, ladder)}
    SELECT t.cat, count(*)::int AS n, count(*) FILTER (WHERE t.old <> t.cat)::int AS changing FROM t GROUP BY t.cat`);
  const counts: Record<string, number> = {};
  let changing = 0;
  let graded = 0;
  for (const row of r.rows as { cat: string; n: number; changing: number }[]) {
    counts[row.cat] = Number(row.n);
    changing += Number(row.changing);
    graded += Number(row.n);
  }
  return { counts, changing, graded };
}

/**
 * Grade the book (or the households of `investorIds`) when the firm has it
 * switched on. Each change shows in the client's history as a system change.
 * Returns how many clients changed category.
 */
export async function applyCategoryRules(tx: Tx, tenantId: string, opts: { investorIds?: string[]; rule?: CategoryRule } = {}): Promise<number> {
  const rule = opts.rule ?? (await loadCategoryRule(tx, tenantId));
  if (!rule.enabled) return 0;
  if (opts.investorIds && !opts.investorIds.length) return 0;
  const ladder = categoryLadder(rule, await loadCategoryRows(tx));
  if (ladder.length < 2) return 0;
  // Recorded in the client history as Automatic, not as whoever saved the rule
  // or the client: the history trigger reads app.user_id, so blank it for this
  // one statement and put it back.
  const who = ((await tx.execute(sql`SELECT current_setting('app.user_id', true) AS u`)).rows[0] as { u?: string | null } | undefined)?.u ?? "";
  if (who) await tx.execute(sql`SELECT set_config('app.user_id', '', true)`);
  try {
    const r = await tx.execute(sql`
      WITH ${gradedSql(tenantId, ladder, opts.investorIds)}
      UPDATE investors x SET client_category = t.cat, updated_at = now()
        FROM t
       WHERE x.id = t.id AND t.old <> t.cat
      RETURNING x.id`);
    return r.rows.length;
  } finally {
    if (who) await tx.execute(sql`SELECT set_config('app.user_id', ${who}, true)`);
  }
}

/** For the workers: grade one firm's book in its own transaction. */
export async function applyCategoryRulesForTenant(tenantId: string): Promise<number> {
  return withTenant(tenantId, (tx) => applyCategoryRules(tx, tenantId), { roles: ["system"] });
}
