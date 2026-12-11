/**
 * "Regular Plan, Growth option" — the one rule for a firm whose Scheme Master
 * holds only those (feature flag regularGrowthSchemesOnly).
 *
 * The JS check and the SQL fragment are twins: change both together
 * (tests/regular-growth-schemes.test.ts runs the same names through each rule's
 * word lists).
 *
 * Plan: a stored plan wins. With none, a name saying Direct is out, and so is a
 * listed ETF (bought on the exchange: no plan at all) — but not an ETF fund of
 * funds, which is an ordinary scheme.
 *
 * Option: read from the name, not the stored column alone. The AMFI sync once
 * marked every "Dividend Yield" fund as IDCW, so those two words are set aside
 * before looking for IDCW. A name that does not say Growth (or Cumulative)
 * counts only when someone set the Option to Growth.
 */

import { sql, type SQL } from "drizzle-orm";

export const REGULAR_GROWTH_FLAG = "regularGrowthSchemesOnly";

export const REGULAR_GROWTH_REFUSAL =
  "Your Scheme Master holds only Regular Plan, Growth option schemes. Set Plan to Regular and Option to Growth, or pick a different scheme.";

// Each pattern is written once and used by both the JS check and Postgres,
// whose word boundaries are \m and \M where JS has \b.
const DIVIDEND_YIELD = String.raw`dividend[\s-]*yield`;
const IDCW_WORDS = String.raw`idcw|dividend|payout|reinvest|income\s+distribution|bonus|\bdiv\b`;
const GROWTH_WORDS = String.raw`growth|cumulative|\bgr\b`;
const DIRECT_WORDS = String.raw`\b(direct|dir)\b`;
const ETF_NAME = String.raw`\betf\b`;
const ETF_CATEGORY = String.raw`\betfs?\b`;
const FUND_OF_FUNDS = String.raw`fof|fund[\s-]+of[\s-]+funds?`;

const js = (p: string) => new RegExp(p, "i");
/** The same pattern as a Postgres regex literal (bound as a parameter). */
const pg = (p: string) => {
  let open = true;
  return p.replace(/\\b/g, () => {
    const out = open ? String.raw`\m` : String.raw`\M`;
    open = !open;
    return out;
  });
};

export type SchemeFacts = {
  schemeName: string;
  plan?: string | null;
  option?: string | null;
  category?: string | null;
};

export function isRegularGrowth(s: SchemeFacts): boolean {
  const name = s.schemeName ?? "";

  if (s.plan === "direct") return false;
  if (s.plan !== "regular") {
    if (js(DIRECT_WORDS).test(name)) return false;
    const listedEtf = (js(ETF_NAME).test(name) || js(ETF_CATEGORY).test(s.category ?? "")) && !js(FUND_OF_FUNDS).test(name);
    if (listedEtf) return false;
  }

  const bare = name.replace(new RegExp(DIVIDEND_YIELD, "gi"), " ");
  if (js(IDCW_WORDS).test(bare)) return false;
  if ((s.option ?? "").startsWith("idcw") && !js(DIVIDEND_YIELD).test(name)) return false;
  return js(GROWTH_WORDS).test(bare) || s.option === "growth";
}

/** The same rule over SQL expressions. Pass sql`NULL::text` where a source has no such column. */
export function regularGrowthSql(name: SQL, plan: SQL, option: SQL, category: SQL): SQL {
  const bare = sql`regexp_replace(${name}, ${DIVIDEND_YIELD}, ' ', 'gi')`;
  return sql`(
    (CASE
       WHEN ${plan} = 'direct' THEN false
       WHEN ${plan} = 'regular' THEN true
       WHEN ${name} ~* ${pg(DIRECT_WORDS)} THEN false
       WHEN (${name} ~* ${pg(ETF_NAME)} OR COALESCE(${category}, '') ~* ${pg(ETF_CATEGORY)})
            AND ${name} !~* ${FUND_OF_FUNDS} THEN false
       ELSE true
     END)
    AND ${bare} !~* ${pg(IDCW_WORDS)}
    AND NOT (COALESCE(${option}, '') LIKE 'idcw%' AND ${name} !~* ${DIVIDEND_YIELD})
    AND (${bare} ~* ${pg(GROWTH_WORDS)} OR COALESCE(${option}, '') = 'growth')
  )`;
}

/** The rule over a scheme_master row under the given table alias. */
export function regularGrowthMasterSql(alias = "s"): SQL {
  const col = (c: string) => sql.raw(`${alias}.${c}`);
  return regularGrowthSql(
    col("scheme_name"),
    col("plan"),
    col('"option"'),
    sql`COALESCE(${col("category")}, ${col("sub_category")})`,
  );
}

// ---------------------------------------------------------------------------
// Direct plans hidden (2026-12-11, Ahpal): the lighter rule of the two. Only
// Direct plans are left out; IDCW options and ETFs stay. Same word list as above.
// ---------------------------------------------------------------------------

export const HIDE_DIRECT_FLAG = "hideDirectSchemes";

export const HIDE_DIRECT_REFUSAL =
  "Your Scheme Master does not hold Direct plans. Set Plan to Regular, or pick a different scheme.";

/** A stored plan wins; with none, a name saying Direct. */
export function isDirectScheme(s: SchemeFacts): boolean {
  if (s.plan === "direct") return true;
  if (s.plan === "regular") return false;
  return js(DIRECT_WORDS).test(s.schemeName ?? "");
}

/** SQL twin of `!isDirectScheme`. Pass sql`NULL::text` where a source has no plan column. */
export function notDirectSql(name: SQL, plan: SQL): SQL {
  return sql`(CASE
       WHEN ${plan} = 'direct' THEN true
       WHEN ${plan} = 'regular' THEN false
       ELSE ${name} ~* ${pg(DIRECT_WORDS)}
     END) IS NOT TRUE`;
}

export function notDirectMasterSql(alias = "s"): SQL {
  const col = (c: string) => sql.raw(`${alias}.${c}`);
  return notDirectSql(col("scheme_name"), col("plan"));
}

/** Which scheme rules apply to a firm (both off = every scheme is listed). */
export type SchemeRules = { regularGrowth: boolean; hideDirect: boolean };

/** Every rule the firm has on, over a scheme_master row; undefined when none. */
export function schemeRulesMasterSql(rules: SchemeRules, alias = "s"): SQL | undefined {
  const parts: SQL[] = [];
  if (rules.regularGrowth) parts.push(regularGrowthMasterSql(alias));
  if (rules.hideDirect) parts.push(notDirectMasterSql(alias));
  return parts.length ? sql.join(parts, sql` AND `) : undefined;
}

/** The same over a source without plan / option columns (AMFI names, the NAV master). */
export function schemeRulesNameSql(rules: SchemeRules, name: SQL, category: SQL): SQL | undefined {
  const parts: SQL[] = [];
  if (rules.regularGrowth) parts.push(regularGrowthSql(name, sql`NULL::text`, sql`NULL::text`, category));
  if (rules.hideDirect) parts.push(notDirectSql(name, sql`NULL::text`));
  return parts.length ? sql.join(parts, sql` AND `) : undefined;
}

/** The refusal for a scheme the firm's rules leave out, or null when it is allowed. */
export function schemeRulesRefusal(rules: SchemeRules, s: SchemeFacts): string | null {
  if (rules.regularGrowth && !isRegularGrowth(s)) return REGULAR_GROWTH_REFUSAL;
  if (rules.hideDirect && isDirectScheme(s)) return HIDE_DIRECT_REFUSAL;
  return null;
}
