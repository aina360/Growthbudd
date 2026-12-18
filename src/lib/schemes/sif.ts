/**
 * Specialised Investment Fund (SIF) strategies in the Scheme Master (2026-12-18).
 *
 * AMFI keeps SIF NAVs in their own file, `SIF_NAVAll.txt`, apart from the mutual-fund
 * list (`NAVAll.txt`) that fills `scheme_nav`. It has the same shape — section headers
 * ("Open Ended Schemes(Equity Oriented Investment Strategies - Equity Ex-Top 100
 * Long-Short Fund)"), an AMC line, then rows — but the scheme codes read "SIF-120", not
 * a number, and the columns carry Plan and Option.
 *
 * With the firm switch `sifSchemes` (Akshar Invest, ARN-110756), "Sync from AMFI" also
 * reads that file and files each strategy in the firm's own Scheme Master. The shared
 * `scheme_nav` table is NOT touched: it feeds valuation and the scheme pickers of every
 * firm, and a SIF must not appear there for a firm that never asked for it. So a SIF
 * has no NAV in the Scheme Master (the page shows none), only AMC, name, category, plan
 * and option. Firms' other scheme rules (Direct plans left out, Regular Growth only)
 * apply to it as to any scheme.
 */

import { sql } from "drizzle-orm";
import { parseNavAll, type NavRecord } from "@/lib/finance/nav-feed";
import { coarseSql, planSql } from "./classify";
import { schemeRulesRefusal, type SchemeRules } from "./regular-growth";

export const SIF_SCHEMES_FLAG = "sifSchemes";

export const SIF_NAVALL_URL =
  process.env.AMFI_SIF_NAVALL_URL ?? "https://portal.amfiindia.com/spages/SIF_NAVAll.txt";

/** AMFI's SIF scheme code: "SIF-" and a number. */
export function isSifCode(code: string): boolean {
  return /^SIF-\d+$/i.test(code.trim());
}

/** The SIF rows of a SIF_NAVAll.txt body. Pure. */
export function parseSifFeed(body: string): NavRecord[] {
  return parseNavAll(body).filter((r) => isSifCode(r.schemeCode));
}

/** Download AMFI's SIF list. Throws on a non-200 answer or a network failure. */
export async function fetchSifFeed(): Promise<string> {
  const res = await fetch(SIF_NAVALL_URL, {
    headers: { "user-agent": "mfd-platform/sif-feed" },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`AMFI SIF feed HTTP ${res.status}`);
  return await res.text();
}

/** What a firm's scheme rules leave in: Direct plans (or non-Regular-Growth) out, as for any scheme. */
export function sifForRules(records: NavRecord[], rules: SchemeRules): NavRecord[] {
  return records.filter((r) => !schemeRulesRefusal(rules, { schemeName: r.schemeName, category: r.schemeCategory }));
}

type Tx = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };

/**
 * File the SIF strategies in the firm's AMC and Scheme Master. Idempotent: a second run
 * updates in place. A category or plan someone set by hand is kept, as in the main sync.
 * Returns how many strategies were written.
 */
export async function upsertSifSchemes(tx: Tx, tenantId: string, records: NavRecord[]): Promise<number> {
  const rows = records.filter((r) => r.schemeName.trim());
  if (!rows.length) return 0;

  const amcs = [...new Set(rows.map((r) => (r.amcName ?? "").trim() || "Unknown"))];
  await tx.execute(sql`
    INSERT INTO amc_master (id, tenant_id, code, name, created_at, updated_at)
    SELECT gen_random_uuid(), ${tenantId}::uuid, a, a, now(), now()
    FROM unnest(ARRAY[${sql.join(amcs.map((a) => sql`${a}::text`), sql`, `)}]) AS a
    ON CONFLICT (tenant_id, code) DO NOTHING
  `);

  const BATCH = 200;
  for (let i = 0; i < rows.length; i += BATCH) {
    const values = sql.join(
      rows.slice(i, i + BATCH).map(
        (r) => sql`(${r.schemeCode}::text, ${(r.amcName ?? "").trim() || "Unknown"}::text, ${r.schemeName}::text, ${r.schemeCategory}::text, ${r.schemeType}::text)`,
      ),
      sql`, `,
    );
    await tx.execute(sql`
      INSERT INTO scheme_master
        (id, tenant_id, amc_code, scheme_code, scheme_name, category, sub_category,
         coarse_category, plan, "option", is_closed, is_active, created_at, updated_at)
      SELECT gen_random_uuid(), ${tenantId}::uuid, v.amc, v.code, v.name, v.category, v.category,
             ${coarseSql(sql`COALESCE(v.category, '')`, sql`v.name`)},
             ${planSql(sql`v.name`, sql`v.category`)},
             -- Same reading of the option as the main sync (lib/schemes: "Dividend Yield" is no payout).
             CASE WHEN v.name ILIKE '%reinvest%' THEN 'idcw_reinvest'
                  WHEN v.name ILIKE '%idcw%' OR v.name ILIKE '%payout%'
                    OR regexp_replace(v.name, 'dividend[ -]*yield', ' ', 'gi') ILIKE '%dividend%' THEN 'idcw_payout'
                  WHEN v.name ILIKE '%growth%' THEN 'growth' ELSE NULL END,
             (v.type IS NOT NULL AND v.type NOT ILIKE 'open%'),
             true, now(), now()
      FROM (VALUES ${values}) AS v(code, amc, name, category, type)
      ON CONFLICT (tenant_id, amc_code, scheme_code) DO UPDATE
        SET scheme_name = EXCLUDED.scheme_name,
            category = COALESCE(EXCLUDED.category, scheme_master.category),
            sub_category = COALESCE(EXCLUDED.sub_category, scheme_master.sub_category),
            coarse_category = CASE WHEN scheme_master.coarse_category IS NULL OR scheme_master.coarse_category = 'other'
                                   THEN EXCLUDED.coarse_category ELSE scheme_master.coarse_category END,
            plan = COALESCE(scheme_master.plan, EXCLUDED.plan),
            "option" = COALESCE(EXCLUDED."option", scheme_master."option"),
            is_closed = EXCLUDED.is_closed,
            updated_at = now()
    `);
  }
  return rows.length;
}
