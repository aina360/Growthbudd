/** What a renewal RFQ does to the policy it renews (flag "insuranceRfq"), once its opportunity is won or lost. */

import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { eventsOutbox, insurancePolicies, insuranceRfqQuotes, insuranceRfqs, type ClientOpportunity } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { policyRenewed } from "../commission/service";
import { carryFromRfq } from "../issuance/carry";
import { istToday } from "./renewal-core";

const amount = (v: unknown): number => Number(String(v ?? "").replace(/[₹,\s]/g, "")) || 0;

/** The premium before GST, and a vehicle's own-damage and third-party parts, as the policy keeps them, when it was issued at the insurer's own quote: commission is worked on them. */
export async function quotedPremium(tx: Tx, tenantId: string, rfqId: string, insurer: string, premium: number | null | undefined): Promise<{ basicPremium?: number; gstAmount?: number; odPremium?: number; tpPremium?: number }> {
  if (!premium) return {};
  const [q] = await tx.select({ net: insuranceRfqQuotes.netPremium, gst: insuranceRfqQuotes.gst, terms: insuranceRfqQuotes.terms }).from(insuranceRfqQuotes)
    .where(and(eq(insuranceRfqQuotes.tenantId, tenantId), eq(insuranceRfqQuotes.rfqId, rfqId), eq(insuranceRfqQuotes.premium, String(premium)),
      sql`lower(btrim(${insuranceRfqQuotes.insurer})) = lower(${insurer.trim()})`)).limit(1);
  const od = amount(q?.terms?.od), tp = amount(q?.terms?.tp);
  return {
    ...(q?.net ? { basicPremium: Number(q.net), ...(q.gst ? { gstAmount: Number(q.gst) } : {}) } : {}),
    ...(od > 0 ? { odPremium: od } : {}), ...(tp > 0 ? { tpPremium: tp } : {}),
  };
}

/** The quote of the insurer who issues the policy. */
export async function quoteOf(tx: Tx, tenantId: string, rfqId: string, insurer: string): Promise<{ terms: Record<string, string>; covers: string[] } | null> {
  const [q] = await tx.select({ terms: insuranceRfqQuotes.terms, covers: insuranceRfqQuotes.covers }).from(insuranceRfqQuotes)
    .where(and(eq(insuranceRfqQuotes.tenantId, tenantId), eq(insuranceRfqQuotes.rfqId, rfqId), sql`lower(btrim(${insuranceRfqQuotes.insurer})) = lower(${insurer.trim()})`)).limit(1);
  return q ?? null;
}

/**
 * The renewal was issued: the old policy is closed as renewed and points at
 * the new one. The same policy number renewed again keeps its row, moved a
 * year on. Safe to call twice.
 */
export async function settleRenewal(tx: Tx, tenantId: string, actorUserId: string, opp: Pick<ClientOpportunity, "id" | "investorId">, issued?: { id: string; renewalOn?: string | null; startOn?: string | null; premium?: number | null; sumAssured?: number | null }): Promise<boolean> {
  const [r] = await tx.select().from(insuranceRfqs).where(and(eq(insuranceRfqs.tenantId, tenantId), eq(insuranceRfqs.opportunityId, opp.id))).limit(1);
  if (!r?.renewalOf || r.renewedPolicyId) return false;
  const [old] = await tx.select().from(insurancePolicies).where(and(eq(insurancePolicies.tenantId, tenantId), eq(insurancePolicies.id, r.renewalOf))).limit(1).for("update");
  if (!old) return false;
  const newId = issued?.id ?? ((await tx.execute(sql`
    SELECT id FROM insurance_policies WHERE tenant_id = ${tenantId}::uuid AND investor_id = ${opp.investorId}::uuid AND id <> ${old.id}::uuid
       AND policy_type = ${r.policyType} AND status = 'active' AND (details->>'opportunityId' = ${opp.id} OR created_at >= ${r.createdAt})
     ORDER BY (details->>'opportunityId' = ${opp.id}) DESC NULLS LAST, created_at DESC LIMIT 1`)).rows[0] as { id: string } | undefined)?.id;
  // Won with nothing recorded: the old policy stays due, for someone to mark.
  if (!newId) return false;
  await tx.update(insuranceRfqs).set({ renewedPolicyId: newId, updatedAt: new Date() }).where(and(eq(insuranceRfqs.id, r.id), eq(insuranceRfqs.tenantId, tenantId)));
  // Marked renewed by hand meanwhile: that already moved it on. Or the new policy was recorded as its renewal: that closed it.
  if (old.nextPremiumDueDate !== r.renewalDueOn) return true;
  if (newId !== old.id) {
    const [link] = await tx.update(insurancePolicies).set({ renewedFromId: old.id })
      .where(and(eq(insurancePolicies.id, newId), eq(insurancePolicies.tenantId, tenantId), sql`${insurancePolicies.renewedFromId} IS NULL`)).returning({ id: insurancePolicies.id });
    if (!link && old.status === "matured") return true;
  }

  const same = newId === old.id;
  const next = same ? issued?.renewalOn || addYear(r.renewalDueOn!) : null;
  const quoted: Record<string, unknown> = same ? await quotedPremium(tx, tenantId, r.id, old.insurer, issued?.premium) : {};
  if (same && old.policyType === "motor") {
    const { ncbPercent: ncb, idv } = carryFromRfq("motor", r.details, await quoteOf(tx, tenantId, r.id, old.insurer));
    if (ncb) quoted.ncbPercent = ncb;
    if (idv && old.details?.idv) quoted.idv = Number(idv);
  }
  await tx.update(insurancePolicies).set(same ? {
    status: "active", nextPremiumDueDate: next, lastPremiumDate: issued?.startOn || istToday(), lapseAlertedAt: null, updatedAt: new Date(),
    // Last year's own-damage and third-party parts are not this year's.
    ...(Object.keys(quoted).length ? { details: { ...(old.details as Record<string, unknown> | null), odPremium: undefined, tpPremium: undefined, ...quoted } } : {}),
    ...(issued?.premium ? { annualPremium: String(issued.premium) } : {}), ...(issued?.sumAssured ? { sumAssured: String(issued.sumAssured) } : {}),
  } : { status: "matured", renewalOutcome: null, renewalReason: null, updatedAt: new Date() }).where(and(eq(insurancePolicies.id, old.id), eq(insurancePolicies.tenantId, tenantId)));
  await recordAudit(tx, {
    tenantId, actorUserId, action: "insurance.renew", entityType: "insurance_policy", entityId: old.id,
    before: { status: old.status, nextPremiumDueDate: r.renewalDueOn },
    after: same ? { status: "active", nextPremiumDueDate: next, rfqNo: r.rfqNo } : { status: "matured", renewedPolicyId: newId, rfqNo: r.rfqNo },
  });
  if (same) await policyRenewed(tx, { tenantId, userId: actorUserId }, old.id, old);
  await tx.insert(eventsOutbox).values({
    tenantId, kind: "insurance.renewed", entityType: "investor", entityId: old.investorId,
    after: { policyId: newId, planName: old.planName, insurer: old.insurer, policyNumber: old.policyNumber, nextPremiumDueDate: next ?? issued?.renewalOn ?? null, paidOn: issued?.startOn ?? istToday(), wasLapsed: old.status === "lapsed" },
    meta: { userId: actorUserId },
  } as typeof eventsOutbox.$inferInsert);
  return true;
}

const addYear = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`), m = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  if (d.getUTCMonth() !== m) d.setUTCDate(0); // 29 February
  return d.toISOString().slice(0, 10);
};

/** A renewal the client did not take: its policy lapses with that reason once the grace is over. */
export async function lapseLostRenewals(tx: Tx, tenantId: string): Promise<number> {
  const rows = (await tx.execute(sql`
    SELECT p.id, p.status, r.rfq_no, COALESCE(o.lost_reason, 'Renewal lost') AS reason
      FROM insurance_rfqs r JOIN client_opportunities o ON o.id = r.opportunity_id AND o.tenant_id = r.tenant_id
      JOIN insurance_policies p ON p.id = r.renewal_of AND p.tenant_id = r.tenant_id
     WHERE r.tenant_id = ${tenantId}::uuid AND o.status = 'lost' AND p.status = 'active' AND p.next_premium_due_date = r.renewal_due_on
       AND p.next_premium_due_date + COALESCE(p.grace_period_days, 30) < ${istToday()}::date LIMIT 200`)).rows as Array<{ id: string; status: string; rfq_no: string; reason: string }>;
  for (const p of rows) {
    // Already known, so the lapse alert is not sent on top.
    await tx.update(insurancePolicies).set({ status: "lapsed", lapseReason: p.reason, lapseAlertedAt: sql`COALESCE(${insurancePolicies.lapseAlertedAt}, now())`, updatedAt: new Date() })
      .where(and(eq(insurancePolicies.id, p.id), eq(insurancePolicies.tenantId, tenantId)));
    await recordAudit(tx, {
      tenantId, actorUserId: null, action: "insurance.update", entityType: "insurance_policy", entityId: p.id,
      before: { status: p.status }, after: { status: "lapsed", lapseReason: p.reason, rfqNo: p.rfq_no },
    });
  }
  return rows.length;
}
