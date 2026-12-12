/**
 * Embeds a user-built FilterAST (the "Advanced filter" popover) into a list
 * page's EXISTING Drizzle query as one more WHERE condition.
 *
 * A list page already queries its subject table under Drizzle's own default
 * alias (the table name, e.g. `investors`), while the filter catalog compiles
 * SQL against ITS OWN alias (e.g. `inv`) via compileToSelect's own `FROM
 * investors inv`. The two can't share a FROM clause, so instead of rewriting
 * every list query to the catalog's alias, the compiled predicate is wrapped
 * in a correlated EXISTS against the same table, joined back to the host row
 * by primary key — cheap (an index-only PK lookup) and keeps every list
 * page's existing query untouched.
 */

import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { compileToSql, bindCompiled } from "./compiler";
import { getCatalog } from "./catalog";
import type { FilterAST } from "./ast";
import { astDepth, MAX_AST_DEPTH } from "./ast";
import { ADVANCED_FILTER_PARAM, decodeAdvancedFilter } from "./url-ast";

/**
 * @param ast          A validated FilterAST (already parsed by decodeAdvancedFilter).
 * @param subject      Catalog subject key, e.g. "investor", "lead", "task".
 * @param hostIdColumn The host query's primary-key column for that same table
 *                     (e.g. `investors.id`), so the EXISTS correlates to it.
 */
export function astExistsCondition(ast: FilterAST, subject: string, hostIdColumn: SQL | any): SQL {
  if (astDepth(ast) > MAX_AST_DEPTH) {
    throw new Error(`Advanced filter is nested too deeply (max ${MAX_AST_DEPTH} levels)`);
  }
  const cat = getCatalog(subject);
  let compiled: ReturnType<typeof compileToSql>;
  try {
    compiled = compileToSql(ast, subject);
  } catch (err) {
    // A condition the catalog no longer knows (an old saved link, a hand-edited
    // URL) shows no rows rather than failing the page.
    console.warn(`[advanced-filter] ${subject}: ${(err as Error).message}`);
    return sql`FALSE`;
  }
  const { sql: where, params } = compiled;
  // The catalog's field SQL is hardcoded against its own alias (e.g. "sr.status"
  // for service_request — see catalog.ts). A host page that happens to alias
  // the SAME table with the SAME letters (the service-requests page's raw SQL
  // also uses "sr") would otherwise make `sr.id = sr.id` inside this EXISTS
  // resolve BOTH sides to the subquery's own row — always true, not correlated
  // to the host row at all. Renaming to a reservation-only alias here removes
  // that coincidence for every subject, not just the ones known to collide today.
  const freshAlias = `${cat.alias}_af`;
  const rewritten = where.replace(new RegExp(`\\b${cat.alias}\\.`, "g"), `${freshAlias}.`);
  const bound = bindCompiled(rewritten, params);
  return sql`EXISTS (SELECT 1 FROM ${sql.raw(cat.table)} ${sql.raw(freshAlias)} WHERE ${sql.raw(freshAlias)}.id = ${hostIdColumn} AND ${bound})`;
}

/**
 * The Advanced filter (?af=) read from a request's query string, as zero or one
 * conditions — for export modules and APIs that rebuild a list page's WHERE
 * from the same URL. `hostId` is the host query's primary-key expression.
 */
export function advancedFilterConds(params: URLSearchParams, subject: string, hostId: string): SQL[] {
  const ast = decodeAdvancedFilter(params.get(ADVANCED_FILTER_PARAM));
  return ast ? [astExistsCondition(ast, subject, sql.raw(hostId))] : [];
}
