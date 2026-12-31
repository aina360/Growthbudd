/**
 * Renewal RFQs (flag "insuranceRfq"): a policy about to expire becomes an
 * insurance opportunity with its request already filled, by hand from the
 * policy or by itself so many days before expiry. What happens to the old
 * policy when the renewal is won or lost is settle.ts.
 */

import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { insurancePolicies, insuranceRfqQuotes, insuranceRfqs, insuranceRfqSettings } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { inList } from "@/lib/insurance/book";
import { createNotification } from "@/lib/notifications/create";
import { createOpportunity } from "@/lib/opportunities/journey";
import { formatDate } from "@/lib/format";
import { addDays, istToday, productForType, quoteDueFor, renewalDetails, RENEWABLE_TYPES, RENEWAL_DAY_CHOICES } from "./renewal-core";
import { attachPolicyCopy } from "./files";
import { emailFor, insurerEmails, nextNo } from "./service";

const fail = (message: string, status = 400, extra: Record<string, unknown> = {}) => Object.assign(new Error(message), { status, ...extra });
/** A run stops here; the rest go in the next one, soonest expiry first. */
export const PER_RUN = 100;

/** Policies a renewal RFQ is raised for by itself: general cover paid yearly, still ours, ending in the window, and not asked about yet. */
const dueSql = (tenantId: string, today: string, days: number): SQL => sql`
  FROM insurance_policies p JOIN investors i ON i.id = p.investor_id AND i.tenant_id = p.tenant_id
 WHERE p.tenant_id = ${tenantId}::uuid AND p.status = 'active' AND p.policy_type IN (${inList(RENEWABLE_TYPES)})
   AND COALESCE(p.premium_frequency, 'annual') = 'annual' AND p.next_premium_due_date BETWEEN ${today}::date AND ${addDays(today, days)}::date
   AND p.renews_here
   AND i.deleted_at IS NULL AND i.merged_into_id IS NULL AND i.status NOT IN ('closed', 'exited')
   AND NOT EXISTS (SELECT 1 FROM insurance_rfqs r WHERE r.tenant_id = p.tenant_id AND r.renewal_of = p.id AND r.renewal_due_on = p.next_premium_due_date)`;

/** How many RFQs each choice would raise today. */
export async function renewalPreview(tx: Tx, tenantId: string): Promise<{ days: number; choices: Array<{ days: number; count: number }> }> {
  const [set] = await tx.select().from(insuranceRfqSettings).where(eq(insuranceRfqSettings.tenantId, tenantId)).limit(1);
  const today = istToday(), choices: Array<{ days: number; count: number }> = [];
  for (const days of RENEWAL_DAY_CHOICES) {
    const r = (await tx.execute(sql`SELECT COUNT(*)::int AS n ${dueSql(tenantId, today, days)}`)).rows[0] as { n: number };
    choices.push({ days, count: Number(r.n) });
  }
  return { days: set?.renewalDays ?? 0, choices };
}

export async function saveRenewalDays(tx: Tx, tenantId: string, userId: string, days: number): Promise<void> {
  const [before] = await tx.select({ days: insuranceRfqSettings.renewalDays }).from(insuranceRfqSettings).where(eq(insuranceRfqSettings.tenantId, tenantId)).limit(1);
  const set = { renewalDays: days, updatedBy: userId, updatedAt: new Date(), lastRunAt: null };
  await tx.insert(insuranceRfqSettings).values({ tenantId, ...set }).onConflictDoUpdate({ target: insuranceRfqSettings.tenantId, set });
  await recordAudit(tx, { tenantId, actorUserId: userId, action: "insurance_rfq.settings", entityType: "tenant", entityId: tenantId, before: { renewalDays: before?.days ?? 0 }, after: { renewalDays: days } });
}

/** The RFQ already raised for each policy's present due date. */
export async function renewalRfqsOf(tx: Tx, tenantId: string, policyIds: string[]): Promise<Map<string, { opportunityId: string; rfqNo: string }>> {
  if (!policyIds.length) return new Map();
  const rows = await tx.select({ policyId: insurancePolicies.id, opportunityId: insuranceRfqs.opportunityId, rfqNo: insuranceRfqs.rfqNo }).from(insuranceRfqs)
    .innerJoin(insurancePolicies, and(eq(insurancePolicies.id, insuranceRfqs.renewalOf), eq(insurancePolicies.tenantId, insuranceRfqs.tenantId)))
    .where(and(eq(insuranceRfqs.tenantId, tenantId), inArray(insuranceRfqs.renewalOf, policyIds), eq(insuranceRfqs.renewalDueOn, insurancePolicies.nextPremiumDueDate)));
  return new Map(rows.map(({ policyId, ...r }) => [policyId, r]));
}

/** Can a person raise one for this policy? The reason when not. */
export function whyNotRenewable(p: { status: string; policyType: string; nextPremiumDueDate: string | null; renewsHere?: boolean | null }): string | null {
  if (!RENEWABLE_TYPES.includes(p.policyType)) return "A life policy is not quoted again; its next premium is paid.";
  if (p.status !== "active") return "Only an active policy can be renewed.";
  if (p.renewsHere === false) return "This policy is not being renewed with us.";
  if (!p.nextPremiumDueDate) return "Enter the policy's renewal date first.";
  return null;
}

/** `by` null = raised by itself. The caller has checked who may see the policy. */
export async function raiseRenewalRfq(tx: Tx, tenantId: string, policyId: string, by: string | null): Promise<{ opportunityId: string; rfqNo: string }> {
  // One at a time per policy, so two clicks make one request.
  const [p] = await tx.select().from(insurancePolicies).where(and(eq(insurancePolicies.id, policyId), eq(insurancePolicies.tenantId, tenantId))).limit(1).for("update");
  if (!p) throw fail("Not found", 404);
  const no = whyNotRenewable(p);
  if (no) throw fail(no);
  const open = (await renewalRfqsOf(tx, tenantId, [policyId])).get(policyId);
  if (open) throw fail(`${open.rfqNo} is already raised for this renewal.`, 409);
  const dueOn = p.nextPremiumDueDate!, today = istToday();

  // Whoever sold it, else the client's RM, else whoever asked, else an owner — someone still here.
  const owner = (await tx.execute(sql`
    SELECT u.id FROM users u JOIN investors i ON i.id = ${p.investorId}::uuid
     WHERE u.tenant_id = ${tenantId}::uuid AND u.status = 'active' AND u.deleted_at IS NULL
       AND (u.id = ${p.soldByUserId}::uuid OR u.id = i.rm_id OR u.id = ${by}::uuid OR 'owner' = ANY(u.roles))
     ORDER BY CASE WHEN u.id = ${p.soldByUserId}::uuid THEN 0 WHEN u.id = i.rm_id THEN 1 WHEN u.id = ${by}::uuid THEN 2 ELSE 3 END, u.created_at LIMIT 1`)).rows[0] as { id: string } | undefined;
  if (!owner) throw fail("Nobody active can take this renewal.", 409);
  const claims = (await tx.execute(sql`
    SELECT COALESCE(intimation_date, (created_at AT TIME ZONE 'Asia/Kolkata')::date)::text AS "on", claim_status AS status, claimed_amount AS amount FROM insurance_claims
     WHERE tenant_id = ${tenantId}::uuid AND policy_id = ${policyId}::uuid AND claim_status NOT IN ('rejected', 'withdrawn', 'empty')
       AND COALESCE(intimation_date, created_at::date) >= ${addDays(dueOn, -366)}::date ORDER BY 1`)).rows as Array<{ on: string; status: string; amount: string | null }>;

  const { opportunity } = await createOpportunity(tx, { tenantId, userId: by ?? owner.id }, {
    investorId: p.investorId, product: productForType(p.policyType), ownerId: owner.id, source: by ? "manual" : "automation", alwaysNew: true,
    expectedValue: p.annualPremium == null ? null : Number(p.annualPremium), notes: `Renewal of ${p.policyNumber ?? p.planName}, due ${formatDate(dueOn)}`,
  });
  const rfqNo = await nextNo(tx, tenantId);
  const [rfq] = await tx.insert(insuranceRfqs).values({
    tenantId, opportunityId: opportunity.id, rfqNo, policyType: p.policyType, nature: "renewal", sumInsured: p.sumAssured,
    ...renewalDetails({
      policyType: p.policyType, policyNumber: p.policyNumber, insurer: p.insurer, sumAssured: p.sumAssured == null ? null : Number(p.sumAssured), dueOn,
      details: (p.details ?? {}) as Record<string, unknown>,
    }, claims.map((c) => ({ on: c.on, status: c.status, amount: c.amount == null ? null : Number(c.amount) }))),
    renewalOf: p.id, renewalDueOn: dueOn, quoteDueOn: quoteDueFor(dueOn, today), createdBy: by ?? owner.id,
  }).returning({ id: insuranceRfqs.id });
  // The present insurer is asked first; the others are added on the request.
  if (p.insurer.trim()) {
    await tx.insert(insuranceRfqQuotes).values({ tenantId, rfqId: rfq.id, insurer: p.insurer.trim(), email: emailFor(await insurerEmails(tx, tenantId), p.insurer, p.policyType) });
  }
  await attachPolicyCopy(tx, { id: rfq.id, rfqNo, tenantId, investorId: p.investorId, userId: by ?? owner.id }, p);
  await recordAudit(tx, {
    tenantId, actorUserId: by, action: "insurance_rfq.create", entityType: "opportunity", entityId: opportunity.id,
    after: { policyType: p.policyType, renewalOf: p.id, automatic: !by },
  });
  if (owner.id !== by) {
    const who = (await tx.execute(sql`SELECT name FROM investors WHERE id = ${p.investorId}::uuid AND tenant_id = ${tenantId}::uuid`)).rows[0] as { name: string };
    await createNotification(tx, {
      tenantId, userId: owner.id, kind: "insurance_rfq.renewal", severity: "info", title: `Renewal RFQ raised: ${who.name}`,
      body: `${rfqNo}, ${p.insurer}${p.policyNumber ? ` ${p.policyNumber}` : ""}, due ${formatDate(dueOn)}.`, linkUrl: `/dashboard/opportunities/${opportunity.id}`,
    });
  }
  return { opportunityId: opportunity.id, rfqNo };
}

/** Raises what is due under the firm's setting, at most every six hours. */
export async function autoRaiseRenewals(tx: Tx, tenantId: string): Promise<number> {
  const claimed = (await tx.execute(sql`
    UPDATE insurance_rfq_settings SET last_run_at = now()
     WHERE tenant_id = ${tenantId}::uuid AND renewal_days > 0 AND (last_run_at IS NULL OR last_run_at < now() - interval '6 hours') RETURNING renewal_days`)).rows[0] as { renewal_days: number } | undefined;
  if (!claimed) return 0;
  const due = (await tx.execute(sql`SELECT p.id ${dueSql(tenantId, istToday(), Number(claimed.renewal_days))} ORDER BY p.next_premium_due_date, p.id LIMIT ${PER_RUN}::int`)).rows as Array<{ id: string }>;
  let n = 0;
  for (const { id } of due) {
    try {
      // Its own savepoint: one policy that cannot be raised does not stop the rest.
      await tx.transaction((sp) => raiseRenewalRfq(sp as unknown as Tx, tenantId, id, null));
      n++;
    } catch (e) {
      console.error(`[rfq] renewal of policy ${id} was not raised:`, (e as Error).message);
    }
  }
  return n;
}
