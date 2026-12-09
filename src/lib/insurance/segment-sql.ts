/**
 * The SQL twins of segment.ts. A null side is "both" — the condition is TRUE —
 * so a caller can always AND these in.
 */

import { sql, type SQL } from "drizzle-orm";
import { LIFE_TYPES, type Segment } from "./segment";

const lifeList = () => sql.join(LIFE_TYPES.map((t) => sql`${t}`), sql`, `);

/** A policy on that side, by its policy_type column. General takes every non-life type. */
export function segmentTypeSql(policyType: SQL, s: Segment | null): SQL {
  if (!s) return sql`TRUE`;
  return s === "life"
    ? sql`COALESCE(${policyType}, '') IN (${lifeList()})`
    : sql`COALESCE(${policyType}, '') NOT IN (${lifeList()})`;
}

/**
 * A claim on that side, by the policy it is linked to. A claim with no linked
 * policy is on the General side.
 */
export function claimSegmentSql(policyId: SQL, tenantId: string, s: Segment | null): SQL {
  if (!s) return sql`TRUE`;
  const lifePolicy = sql`EXISTS (SELECT 1 FROM insurance_policies seg_p
    WHERE seg_p.id = ${policyId} AND seg_p.tenant_id = ${tenantId}::uuid AND seg_p.policy_type IN (${lifeList()}))`;
  return s === "life" ? lifePolicy : sql`NOT ${lifePolicy}`;
}

/**
 * A commission entry on that side. The policy it names decides (its link, else
 * its policy number); with no such policy, the side it was recorded from; with
 * neither, General. `alias` is the entries table's name in the query — a literal
 * from the caller, never user input.
 */
export function commissionSegmentSql(alias: "ce" | "insurance_commission_entries", s: Segment | null): SQL {
  if (!s) return sql`TRUE`;
  const col = (c: string) => sql.raw(`${alias}.${c}`);
  return sql`COALESCE(
    (SELECT CASE WHEN seg_p.policy_type IN (${lifeList()}) THEN 'life' ELSE 'general' END
       FROM insurance_policies seg_p
      WHERE seg_p.tenant_id = ${col("tenant_id")}
        AND (seg_p.id = ${col("policy_id")}
             OR (${col("policy_id")} IS NULL AND NULLIF(btrim(${col("policy_number")}), '') IS NOT NULL
                 AND lower(btrim(seg_p.policy_number)) = lower(btrim(${col("policy_number")}))))
      ORDER BY seg_p.created_at DESC LIMIT 1),
    ${col("meta")}->>'segment',
    'general') = ${s}`;
}
