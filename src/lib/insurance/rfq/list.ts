/** Every request the viewer can see (access follows the client): open ones, and those closed in the last year. */

import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { investorScopeSql } from "@/lib/investors/access";
import { ownBookSql, ownTypeSql } from "../staff-line";
import { riskOf } from "./form";
import type { RfqRow } from "./list-core";

export const LIST_MAX = 3000;
const num = (v: unknown) => (v == null ? null : Number(v));

export async function loadRfqRows(tx: Tx, s: SessionUser): Promise<RfqRow[]> {
  return rfqRows(tx, s.tenantId, sql`${await investorScopeSql(tx, s, "i")} AND ${ownTypeSql(s, sql`r.policy_type`)} AND ${ownBookSql(s, "opportunity", "o")} AND (o.status = 'open' OR COALESCE(o.won_at, o.lost_at, r.created_at) > now() - interval '1 year')`);
}

/** Every request ever raised for one client, whom the caller has already been allowed to open. */
export const loadClientRfqs = (tx: Tx, tenantId: string, investorId: string) => rfqRows(tx, tenantId, sql`o.investor_id = ${investorId}::uuid`);

async function rfqRows(tx: Tx, tenantId: string, which: SQL): Promise<RfqRow[]> {
  const rows = (await tx.execute(sql`
    SELECT r.opportunity_id, r.rfq_no, i.name AS client, r.policy_type, r.nature, r.sum_insured, r.priority, r.details, COALESCE(r.renewed_policy_id, r.renewal_of) AS policy_id, o.status, o.lost_reason, o.owner_id, u.name AS owner_name,
           COALESCE(bi.current_stage_key, 'identified') AS stage, (r.created_at AT TIME ZONE 'Asia/Kolkata')::date::text AS created_on,
           r.reply_by::text AS reply_by, r.quote_due_on::text AS quote_due_on, r.valid_till::text AS valid_till,
           (r.shared_at AT TIME ZONE 'Asia/Kolkata')::date::text AS shared_on, o.parked_at IS NOT NULL AS later,
           r.renewal_due_on::text AS renewal_due_on, p.policy_number AS old_no, o.step_details->'gi_review'->'chosen'->>'insurer' AS chosen,
           COALESCE((SELECT jsonb_agg(jsonb_build_object('insurer', q.insurer, 'status', q.status, 'asked', q.asked_at IS NOT NULL, 'premium', q.premium, 'recommended', q.recommended,
                       'days', CASE WHEN q.replied_at IS NOT NULL AND q.asked_at IS NOT NULL THEN round((EXTRACT(EPOCH FROM q.replied_at - q.asked_at) / 86400)::numeric, 2) END) ORDER BY q.created_at, q.insurer)
                       FROM insurance_rfq_quotes q WHERE q.tenant_id = r.tenant_id AND q.rfq_id = r.id), '[]'::jsonb) AS quotes
      FROM insurance_rfqs r
      JOIN client_opportunities o ON o.id = r.opportunity_id AND o.tenant_id = r.tenant_id
      JOIN investors i ON i.id = o.investor_id AND i.tenant_id = o.tenant_id
      LEFT JOIN users u ON u.id = o.owner_id
      LEFT JOIN insurance_policies p ON p.id = r.renewal_of AND p.tenant_id = r.tenant_id
      LEFT JOIN blueprint_instances bi ON bi.tenant_id = o.tenant_id AND bi.subject_type = 'opportunity' AND bi.subject_id = o.id
     WHERE r.tenant_id = ${tenantId}::uuid AND NOT r.direct AND i.deleted_at IS NULL AND ${which}
     ORDER BY (o.status = 'open') DESC, COALESCE(r.quote_due_on, r.renewal_due_on, r.reply_by) ASC NULLS LAST, r.created_at DESC
     LIMIT ${LIST_MAX}::int`)).rows as Array<Record<string, any>>;
  return rows.map((r) => ({
    opportunityId: r.opportunity_id, rfqNo: r.rfq_no, client: r.client, policyType: r.policy_type, nature: r.nature, sumInsured: num(r.sum_insured),
    status: r.status, lostReason: r.lost_reason, stage: r.stage, ownerId: r.owner_id, ownerName: r.owner_name?.replace(/\s*\([^)]*\)\s*$/, "") || null,
    createdOn: r.created_on, replyBy: r.reply_by, quoteDueOn: r.quote_due_on, validTill: r.valid_till, sharedOn: r.shared_on, later: r.later === true,
    risk: riskOf(r.policy_type, r.details ?? {}), wanted: num(r.details?.idv && Number.isFinite(Number(r.details.idv)) ? r.details.idv : r.sum_insured), priority: r.priority, policyId: r.policy_id,
    renewalDueOn: r.renewal_due_on, oldPolicyNumber: r.old_no, chosen: r.chosen,
    quotes: (r.quotes as Array<Record<string, any>>).map((q) => ({ insurer: q.insurer, status: q.status, asked: q.asked === true, premium: num(q.premium), recommended: q.recommended === true, days: num(q.days) })),
  }));
}
