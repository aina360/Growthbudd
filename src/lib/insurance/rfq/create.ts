/** A new RFQ from the form: the client (picked, or a new person), the opportunity and the request in one go; and the policies it can start from. */

import { and, eq, sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { insurancePolicies, insuranceRfqs, investors } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { assertActiveLicense, assertInvestorQuota } from "@/lib/auth/license";
import { requireAny } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import { investorScopeSql, loadViewableInvestor } from "@/lib/investors/access";
import { healthFields } from "@/lib/investors/health";
import { assertAssignable, opportunityAssignees } from "@/lib/opportunities/assignees";
import { createOpportunity } from "@/lib/opportunities/journey";
import { attachPolicyCopy } from "./files";
import { productOfType, type Answers, type Schedules } from "./form";
import { renewalDetails } from "./renewal-core";
import { renewalRfqsOf, whyNotRenewable } from "./renewal";
import { emailFor, fail, insurerEmails, quotableOpportunity, saveRfq, scope, type RfqInput } from "./service";
import { ownTypeSql, worksOnType } from "../staff-line";

export type NewClient = { name: string; mobile: string; email?: string | null };
const digits = (v: string) => v.replace(/[^0-9]/g, "").slice(-10);

/** Someone the firm does not have yet. The PAN and the rest are filled on the client page later. */
export async function addClient(tx: Tx, s: SessionUser, c: NewClient, of: { rmId?: string | null; branchId?: string | null; from?: string } = {}): Promise<string> {
  const mobile = digits(c.mobile), email = c.email?.trim().toLowerCase() || null;
  if (mobile.length !== 10) throw fail("Enter a 10-digit mobile number.");
  // One at a time per number, so two clicks make one client.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`rfq-client:${s.tenantId}:${mobile}`}, 0))`);
  const visible = await investorScopeSql(tx, s, "i");
  const [has] = (await tx.execute(sql`
    SELECT i.name, (${visible}) AS mine FROM investors i
     WHERE i.tenant_id = ${s.tenantId}::uuid AND i.deleted_at IS NULL AND i.merged_into_id IS NULL
       AND (right(regexp_replace(COALESCE(i.phone, ''), '[^0-9]', '', 'g'), 10) = ${mobile} OR (${email}::text IS NOT NULL AND lower(i.email) = ${email}))
     ORDER BY mine DESC LIMIT 1`)).rows as Array<{ name: string; mine: boolean }>;
  if (has) throw fail(has.mine ? `${has.name} already has this mobile or email. Pick them as the client.` : "Someone with this mobile or email is already a client.", 409);
  const id = crypto.randomUUID();
  await tx.insert(investors).values({
    id, tenantId: s.tenantId, branchId: of.branchId ?? s.branchId ?? null, rmId: of.rmId ?? s.userId, name: c.name.replace(/\s+/g, " ").trim(),
    // PAN is optional in the database (migration 0129) though the Drizzle type says NOT NULL.
    pan: sql`NULL` as unknown as string, dedupPan: false,
    phone: mobile, whatsappPhone: mobile, email, kycStatus: "pending", status: "active", onboardedAt: new Date(), ...healthFields({ status: "active", kycStatus: "pending" }),
  });
  await recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action: "investor.create", entityType: "investor", entityId: id, after: { name: c.name, from: of.from ?? "insurance_rfq" } });
  return id;
}

export async function createRfq(s: SessionUser, input: RfqInput & { client: { id: string } | NewClient; ownerId?: string | null }): Promise<{ opportunityId: string }> {
  await assertActiveLicense(s.tenantId, s.roles);
  if (!("id" in input.client)) {
    requireAny(s.roles, ["investor.edit.all", "investor.edit.assigned"], s.permissions);
    await assertInvestorQuota(s.tenantId, s.roles, 1);
  }
  return withTenant(s.tenantId, async (tx) => {
    const investorId = "id" in input.client ? input.client.id : await addClient(tx, s, input.client);
    if ("id" in input.client) await loadViewableInvestor(tx, s, investorId);
    if (input.ownerId && input.ownerId !== s.userId) await assertAssignable(tx, s, investorId, input.ownerId);
    const { opportunity } = await createOpportunity(tx, { tenantId: s.tenantId, userId: s.userId }, {
      investorId, product: productOfType(input.policyType), ownerId: input.ownerId || s.userId, source: "manual", alwaysNew: true,
    });
    await saveRfq(tx, s, await quotableOpportunity(tx, s, opportunity.id), input);
    const [made] = await tx.select({ id: insuranceRfqs.id, rfqNo: insuranceRfqs.rfqNo, policyId: insurancePolicies.id, documents: insurancePolicies.documents }).from(insuranceRfqs)
      .innerJoin(insurancePolicies, and(eq(insurancePolicies.id, insuranceRfqs.renewalOf), eq(insurancePolicies.tenantId, s.tenantId)))
      .where(and(eq(insuranceRfqs.tenantId, s.tenantId), eq(insuranceRfqs.opportunityId, opportunity.id))).limit(1);
    if (made) await attachPolicyCopy(tx, { id: made.id, rfqNo: made.rfqNo, tenantId: s.tenantId, investorId, userId: s.userId }, { id: made.policyId, documents: made.documents });
    return { opportunityId: opportunity.id };
  }, scope(s));
}

export type PolicyChoice = { id: string; investorId: string; client: string; policyNumber: string | null; insurer: string; policyType: string; dueOn: string | null; regNo: string | null };

/** The client's policies, or any the person may see by policy or registration number. */
export async function findPolicies(tx: Tx, s: SessionUser, by: { investorId: string } | { q: string }): Promise<PolicyChoice[]> {
  const visible = await investorScopeSql(tx, s, "i");
  const key = "q" in by ? by.q.toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
  if ("q" in by && key.length < 3) return [];
  const like = `%${key}%`;
  const which = "q" in by
    ? sql`(regexp_replace(upper(COALESCE(p.policy_number, '')), '[^A-Z0-9]', '', 'g') LIKE ${like} OR regexp_replace(upper(COALESCE(p.details->>'vehicleRegNo', '')), '[^A-Z0-9]', '', 'g') LIKE ${like})`
    : sql`p.investor_id = ${by.investorId}::uuid`;
  const rows = (await tx.execute(sql`
    SELECT p.id, p.investor_id, i.name AS client, p.policy_number, p.insurer, p.policy_type, p.next_premium_due_date::text AS due_on, p.details->>'vehicleRegNo' AS reg_no
      FROM insurance_policies p JOIN investors i ON i.id = p.investor_id AND i.tenant_id = p.tenant_id
     WHERE p.tenant_id = ${s.tenantId}::uuid AND i.deleted_at IS NULL AND ${visible} AND ${ownTypeSql(s, sql`p.policy_type`)} AND ${which} AND p.status <> 'cancelled'
     ORDER BY (p.status = 'active') DESC, p.next_premium_due_date DESC NULLS LAST LIMIT 50`)).rows as Array<Record<string, string | null>>;
  return rows.map((r) => ({ id: r.id!, investorId: r.investor_id!, client: r.client!, policyNumber: r.policy_number, insurer: r.insurer ?? "", policyType: r.policy_type!, dueOn: r.due_on, regNo: r.reg_no }));
}

export type PolicyStart = {
  policy: PolicyChoice; sumInsured: number | null; details: Answers; schedules: Schedules; insurer: { insurer: string; email: string | null };
  /** Set when it can be renewed now; else why not. */
  renewable: boolean; note: string | null;
};

/** What the form starts with when it is about a policy on file. */
export async function startFromPolicy(tx: Tx, s: SessionUser, policyId: string, nature: string): Promise<PolicyStart> {
  const [p] = await tx.select().from(insurancePolicies).where(and(eq(insurancePolicies.id, policyId), eq(insurancePolicies.tenantId, s.tenantId))).limit(1);
  if (!p || !worksOnType(s, p.policyType)) throw fail("Not found", 404);
  const client = await loadViewableInvestor(tx, s, p.investorId);
  const claims = (await tx.execute(sql`
    SELECT COALESCE(intimation_date, (created_at AT TIME ZONE 'Asia/Kolkata')::date)::text AS "on", claim_status AS status, claimed_amount AS amount FROM insurance_claims
     WHERE tenant_id = ${s.tenantId}::uuid AND policy_id = ${policyId}::uuid AND claim_status NOT IN ('rejected', 'withdrawn', 'empty') ORDER BY 1`)).rows as Array<{ on: string; status: string; amount: string | null }>;
  const old = (p.details ?? {}) as Record<string, unknown>;
  const made = renewalDetails(
    { policyType: p.policyType, policyNumber: p.policyNumber, insurer: p.insurer, sumAssured: null, dueOn: p.nextPremiumDueDate, details: old },
    claims.map((c) => ({ on: c.on, status: c.status, amount: c.amount == null ? null : Number(c.amount) })),
  );
  // An endorsement changes the cover as it stands: this year's bonus, not next year's.
  if (nature === "endorsement" && old.ncbPercent != null && String(old.ncbPercent).trim()) made.details.ncb = `${String(old.ncbPercent).replace(/[^0-9]/g, "")}%`;
  const no = nature === "renewal" ? whyNotRenewable(p) : null;
  const raised = nature === "renewal" && !no ? (await renewalRfqsOf(tx, s.tenantId, [p.id])).get(p.id) : undefined;
  return {
    policy: { id: p.id, investorId: p.investorId, client: client.name, policyNumber: p.policyNumber, insurer: p.insurer, policyType: p.policyType, dueOn: p.nextPremiumDueDate, regNo: typeof old.vehicleRegNo === "string" ? old.vehicleRegNo : null },
    sumInsured: p.sumAssured == null ? null : Number(p.sumAssured), ...made,
    insurer: { insurer: p.insurer, email: emailFor(await insurerEmails(tx, s.tenantId), p.insurer, p.policyType) },
    renewable: nature === "renewal" && !no && !raised, note: raised ? `${raised.rfqNo} is already raised for this renewal.` : no,
  };
}

export const assigneesFor = opportunityAssignees;
