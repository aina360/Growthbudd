/** Every quotation the viewer can see (access follows the client): open ones, and those closed in the last year. */

import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { investorScopeSql } from "@/lib/investors/access";
import { productLabel } from "@/lib/opportunities/products";
import { journeyOf, OPPORTUNITY_STAGES } from "@/lib/opportunities/stages";
import { currentVersion, nextOf } from "../issuance/core";
import { processFor, standing } from "../issuance/service";
import { startingType, typeLabel } from "./core";
import { LIST_MAX } from "./list";
import type { QuotationOption, QuotationRow } from "./quotations-core";
import { ownOpportunitySql } from "../staff-line";

const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
/** A name without the branch written after it in brackets. */
const shortName = (v: string | null): string | null => v?.replace(/\s*\([^)]*\)\s*$/, "") || null;
const STAGE_NAME = new Map<string, string>(OPPORTUNITY_STAGES.map((s) => [s.key, s.name]));

/** The insurers' quotes on the RFQ, else those the Quotation step recorded. */
function optionsOf(rfq: unknown, step: unknown): QuotationOption[] {
  const from = Array.isArray(rfq) && rfq.length ? rfq : Array.isArray(step) ? step : [];
  return (from as Array<Record<string, unknown>>).flatMap((o) => {
    const insurer = text(o?.insurer), premium = num(o?.premium);
    return insurer && premium ? [{ insurer, plan: text(o.plan), premium, recommended: o.recommended === true }] : [];
  });
}

/** `issuance`: the firm follows a quotation to its policy here too, so versions and the step it waits at are shown. */
export async function loadQuotationRows(tx: Tx, s: SessionUser, issuance = false): Promise<QuotationRow[]> {
  return quotationRows(tx, s.tenantId, sql`${await investorScopeSql(tx, s, "i")} AND ${ownOpportunitySql(s, "o")} AND (o.status = 'open' OR COALESCE(o.won_at, o.lost_at, o.created_at) > now() - interval '1 year')`, issuance);
}

/** Every quotation ever made for one client, whom the caller has already been allowed to open. */
export const loadClientQuotations = (tx: Tx, tenantId: string, investorId: string) => quotationRows(tx, tenantId, sql`o.investor_id = ${investorId}::uuid`, false);

async function quotationRows(tx: Tx, tenantId: string, which: SQL, issuance: boolean): Promise<QuotationRow[]> {
  const rows = (await tx.execute(sql`
    SELECT o.id AS opportunity_id, r.rfq_no, COALESCE(r.direct, FALSE) AS direct, i.name AS client, r.policy_type, o.product, r.nature, r.sum_insured, o.status, o.lost_reason, o.owner_id, u.name AS owner_name, i.rm_id, rm.name AS rm_name,
           COALESCE(bi.current_stage_key, 'identified') AS stage, o.parked_at IS NOT NULL AS later, r.valid_till::text AS valid_till,
           (r.shared_at AT TIME ZONE 'Asia/Kolkata')::date::text AS shared_on, (COALESCE(o.won_at, o.lost_at) AT TIME ZONE 'Asia/Kolkata')::date::text AS closed_on,
           pol.policy_number, COALESCE(o.step_details->'gi_review'->'chosen', o.step_details->'li_quotation'->'chosen') AS chosen,
           COALESCE(o.step_details->'gi_quotation'->'quotes', o.step_details->'li_quotation'->'quotes') AS step_quotes,
           o.step_details->'_journey' AS journey, s.process, (s.opportunity_id IS NOT NULL) AS started, v.versions,
           (SELECT jsonb_agg(jsonb_build_object('insurer', q.insurer, 'plan', q.plan, 'premium', q.premium, 'recommended', q.recommended) ORDER BY q.premium, q.insurer)
              FROM insurance_rfq_quotes q WHERE q.tenant_id = r.tenant_id AND q.rfq_id = r.id AND q.status = 'quoted' AND q.offered AND q.premium > 0) AS rfq_quotes
      FROM client_opportunities o
      JOIN investors i ON i.id = o.investor_id AND i.tenant_id = o.tenant_id
      LEFT JOIN insurance_rfqs r ON r.opportunity_id = o.id AND r.tenant_id = o.tenant_id
      LEFT JOIN users u ON u.id = o.owner_id
      LEFT JOIN users rm ON rm.id = i.rm_id
      LEFT JOIN blueprint_instances bi ON bi.tenant_id = o.tenant_id AND bi.subject_type = 'opportunity' AND bi.subject_id = o.id
      LEFT JOIN insurance_issuance s ON s.opportunity_id = o.id AND s.tenant_id = o.tenant_id
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('version', x.version, 'status', x.status, 'reason', x.reason)) AS versions FROM insurance_quotation_versions x WHERE x.tenant_id = o.tenant_id AND x.opportunity_id = o.id) v ON TRUE
      LEFT JOIN LATERAL (
        SELECT p.policy_number FROM insurance_policies p
         WHERE p.tenant_id = o.tenant_id AND p.investor_id = o.investor_id AND (p.id = r.renewed_policy_id OR p.details->>'opportunityId' = o.id::text)
         ORDER BY p.created_at DESC LIMIT 1) pol ON TRUE
     WHERE o.tenant_id = ${tenantId}::uuid AND o.pipeline = 'insurance' AND i.deleted_at IS NULL AND ${which}
       AND (EXISTS (SELECT 1 FROM insurance_rfq_quotes q WHERE q.tenant_id = r.tenant_id AND q.rfq_id = r.id AND q.status = 'quoted' AND q.offered AND q.premium > 0)
            OR o.step_details->'gi_quotation'->'quotes' IS NOT NULL OR o.step_details->'li_quotation'->'quotes' IS NOT NULL)
     ORDER BY (o.status = 'open') DESC, r.valid_till ASC NULLS LAST, COALESCE(r.shared_at, o.updated_at) DESC
     LIMIT ${LIST_MAX}::int`)).rows as Array<Record<string, any>>;
  return rows.map((r): QuotationRow => {
    const insurer = text(r.chosen?.insurer), at = currentVersion(r.versions ?? []), journey = issuance && insurer ? journeyOf({ stepDetails: { _journey: r.journey } }) : null;
    const now = journey && standing(journey, r.status, r.stage, true, r.started), type = r.policy_type ?? startingType(r.product);
    const next = now?.approved ? nextOf(processFor(r.process, insurer!, type, true, new Date().toISOString()), now.facts) : null;
    return {
      opportunityId: r.opportunity_id, rfqNo: r.rfq_no, direct: r.direct === true, client: r.client, policy: r.policy_type ? typeLabel(r.policy_type) : productLabel(r.product),
      nature: r.nature, sumInsured: num(r.sum_insured), status: r.status, stage: r.stage, stageName: STAGE_NAME.get(r.stage) ?? r.stage, lostReason: r.lost_reason, later: r.later === true,
      ownerId: r.owner_id, ownerName: shortName(r.owner_name), rmId: r.rm_id, rmName: shortName(r.rm_name), sharedOn: r.shared_on, validTill: r.valid_till, closedOn: r.closed_on,
      policyNumber: r.policy_number, options: optionsOf(r.rfq_quotes, r.step_quotes), chosen: insurer ? { insurer, premium: num(r.chosen.premium) } : null,
      version: at.version, rejected: at.rejected, next: next?.step ? { text: next.text, on: next.on, step: next.step } : null,
    };
  }).filter((r) => r.options.length > 0);
}
