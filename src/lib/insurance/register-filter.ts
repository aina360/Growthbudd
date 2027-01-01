/**
 * The policy list's product, renewal, client and loss filters, read from its
 * address once for the page (PolicyRegister) and for its Export, so the file
 * holds the rows on screen. Aliases: p = policy, i = its client.
 */

import { sql, type SQL } from "drizzle-orm";
import { inList } from "@/lib/insurance/book";
import { productOf, PRODUCTS } from "@/lib/insurance/policy-care/core";
import { clientRecordWhere, hasClientFilter, listClientScope } from "@/lib/metrics";

type Params = Record<string, string | undefined>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CTYPES = ["corporate", "individual", "family", "head", "member"];
const KEEPS = ["renews", "not_renewed", "not_with_us"];

/** `care`: the firm has product names and renewal outcomes on a policy (lib/insurance/policy-care). */
export function registerExtra(sp: Params, care: boolean) {
  return {
    products: care ? (sp.prod ?? "").split(",").filter((v) => PRODUCTS.some((x) => x.label === v)) : [],
    keep: care && KEEPS.includes(sp.keep ?? "") ? sp.keep! : null,
    investor: sp.investor && UUID.test(sp.investor) ? sp.investor : null,
    // The Insurance dashboard's client type, lead source, industry and loss reason (its polWhere).
    ctype: CTYPES.includes(sp.ctype ?? "") ? sp.ctype! : null,
    source: (sp.lsrc ?? "").trim().slice(0, 80) || null,
    industry: (sp.ind ?? "").trim().slice(0, 120) || null,
    loss: (sp.loss ?? "").trim().slice(0, 200) || null,
  };
}

export function registerExtraConds(sp: Params, tenantId: string, care: boolean): SQL[] {
  const x = registerExtra(sp, care), conds: SQL[] = [];
  // One client's policies (the client page's Related List links here). Only narrows.
  if (x.investor) conds.push(sql`p.investor_id = ${x.investor}::uuid`);
  if (x.products.length) {
    const names = x.products.map((v) => v.toLowerCase());
    // A policy with no name of its own goes by its type's.
    const types = [...new Set(PRODUCTS.map((y) => y.type))].filter((t) => x.products.includes(productOf(t, null)));
    conds.push(sql`(lower(btrim(p.details->>'product')) IN (${inList(names)})${types.length ? sql` OR (NULLIF(btrim(p.details->>'product'), '') IS NULL AND p.policy_type IN (${inList(types)}))` : sql``})`);
  }
  if (x.keep === "renews") conds.push(sql`p.renews_here`);
  if (x.keep === "not_renewed") conds.push(sql`p.renewal_outcome IS NOT NULL`);
  if (x.keep === "not_with_us") conds.push(sql`lower(btrim(p.details->>'withUs')) IN ('no', 'false')`);
  // The Owner Dashboard's client filters, on the policy's client. `segment`
  // is Life / General here, so segment and category have names of their own.
  const clientScope = listClientScope(tenantId, sp, { rm: "crm", branch: "cbranch", segment: "cseg", category: "ccat" });
  if (hasClientFilter(clientScope) || sp.crm || sp.cbranch) conds.push(sql`i.id IS NOT NULL AND ${clientRecordWhere(clientScope, "i")}`);
  if (x.ctype) {
    const corporate = sql`i.investor_category IN ('corporate', 'company', 'llp', 'partnership', 'aop_boi')`;
    const head = sql`i.id IN (SELECT f.primary_investor_id FROM families f WHERE f.tenant_id = ${tenantId}::uuid AND f.primary_investor_id IS NOT NULL)`;
    const kind = sql`CASE WHEN ${corporate} THEN 'corporate' WHEN ${head} THEN 'head' WHEN i.family_id IS NOT NULL THEN 'member' ELSE 'individual' END`;
    conds.push(x.ctype === "family" ? sql`${kind} IN ('head', 'member')` : sql`${kind} = ${x.ctype}`);
  }
  if (x.source) {
    const src = sql`(SELECT l.source FROM leads l WHERE l.tenant_id = ${tenantId}::uuid AND l.converted_investor_id = i.id
                      ORDER BY l.converted_at DESC NULLS LAST LIMIT 1)`;
    conds.push(x.source === "none" ? sql`${src} IS NULL` : sql`${src} = ${x.source}`);
  }
  if (x.industry) conds.push(x.industry === "none" ? sql`NULLIF(btrim(i.occupation), '') IS NULL` : sql`lower(btrim(i.occupation)) = ${x.industry.toLowerCase()}`);
  if (x.loss) conds.push(x.loss === "none" ? sql`NULLIF(btrim(p.lapse_reason), '') IS NULL` : sql`lower(btrim(p.lapse_reason)) = ${x.loss.toLowerCase()}`);
  return conds;
}
