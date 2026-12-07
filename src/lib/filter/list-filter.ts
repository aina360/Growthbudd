/**
 * Zoho-style "Advanced filter" on the Clients and Tasks lists (Investment
 * Options, 2026-12-07: "filters must be added in client and task module as
 * per Zoho CRM"). Firm flag `advancedListFilter`.
 *
 * The filter is the reports' Filter AST (lib/filter/ast) carried in the URL
 * as base64url JSON (`?adv=`), compiled by the same catalog-checked compiler —
 * fields come only from the catalog and every value is a bound parameter.
 * It only ever NARROWS the list: the page's own access scope still applies.
 */
import { sql, type SQL } from "drizzle-orm";
import { countConditions, decodeAdv } from "./list-filter-codec";
import { bindCompiled, compileToSql } from "./compiler";
import { getCatalog } from "./catalog";

export { ADVANCED_LIST_FILTER_FLAG, encodeAdv, decodeAdv, countConditions } from "./list-filter-codec";

/**
 * `idCol IN (rows of the subject's table matching the filter)`, or null when
 * the filter is absent, empty or invalid (the list is then unfiltered by it).
 */
export function advancedFilterSql(raw: string | null | undefined, subject: "investor" | "task", tenantId: string, idCol: SQL): SQL | null {
  const ast = decodeAdv(raw);
  if (!ast || countConditions(ast) === 0) return null;
  const cat = getCatalog(subject);
  const where = compileToSql(ast, subject);
  const params: unknown[] = [...where.params, tenantId];
  const text = `SELECT ${cat.alias}.id FROM ${cat.table} ${cat.alias} WHERE ${cat.alias}.tenant_id = $${params.length}::uuid AND (${where.sql})`;
  return sql`${idCol} IN (${bindCompiled(text, params)})`;
}
