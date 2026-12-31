/**
 * The insurance journeys' own work (flag "insuranceJourneys"; stages.ts has
 * the steps): recording the issued policy on the client, refund tasks, and
 * the documents step moving on when the client uploads.
 *
 *   recordJourneyPolicy   "Policy issued" — the policy is created in the
 *                         register (or the one already there with that number
 *                         is linked), so nobody keys it twice. The renewal
 *                         clock then runs from the register as for any policy.
 *   createRefundTask      a declined proposal or an excess premium: a task to
 *                         refund the client. It carries meta.refundOf (not
 *                         opportunityId), so closing the opportunity does not
 *                         close it, and "won" waits for it (gateFor).
 *   onClientDocumentsUploaded  the client used the upload link: an open
 *                         insurance journey waiting at its documents step
 *                         moves on.
 */

import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { insurancePolicies, insuranceRfqs, tasks, type ClientOpportunity, POLICY_TYPES, PREMIUM_FREQUENCIES } from "@/db/schema";
import { policySaved } from "@/lib/insurance/commission/service";
import { recordAudit } from "@/lib/audit";
import { formatMoney } from "@/lib/format";
import { productLabel } from "./products";
import { journeyOf } from "./stages";
import { GENERAL_POLICY_TYPES, LIFE_POLICY_TYPES } from "./insurance-journey-data";
import type { Actor } from "./journey";
import { autoTasksOn } from "@/lib/tasks/auto";
import { quotedPremium, quoteOf, settleRenewal } from "@/lib/insurance/rfq/settle";
import { carryFromRfq } from "@/lib/insurance/issuance/carry";

const LIFE = LIFE_POLICY_TYPES.map(([k]) => k);
const GENERAL = GENERAL_POLICY_TYPES.map(([k]) => k);
/** What the quotes were asked for (insurance_rfqs.nature) as the policy form's business type. */
const BUSINESS_TYPE: Record<string, string> = { new: "new", renewal: "renewal", port: "portability" };

export type JourneyPolicyInput = {
  policyNo: string;
  insurer: string;
  plan?: string | null;
  policyType: string;
  premium?: number | null;
  sumAssured?: number | null;
  frequency?: string | null;
  /** YYYY-MM-DD */
  startOn?: string | null;
  renewalOn?: string | null;
  maturityOn?: string | null;
  termYears?: number | null;
  payTermYears?: number | null;
};

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

/** The policy types the journey may record: life cover on the life journey, the rest on the general one. */
export function policyTypesFor(opp: { stepDetails?: unknown }): readonly string[] {
  return journeyOf(opp) === "ins_life" ? LIFE : GENERAL;
}

export async function recordJourneyPolicy(
  tx: Tx, actor: Actor, opp: ClientOpportunity, input: JourneyPolicyInput,
): Promise<{ id: string; created: boolean }> {
  const no = input.policyNo.trim();
  if (!no) throw fail("Enter the policy number.");
  if (!input.insurer.trim()) throw fail("Enter the insurer.");
  if (!(POLICY_TYPES as readonly string[]).includes(input.policyType) || !policyTypesFor(opp).includes(input.policyType)) {
    throw fail("Pick the policy type.");
  }
  const existing = (await tx.execute(sql`
    SELECT id FROM insurance_policies
     WHERE tenant_id = ${opp.tenantId}::uuid AND investor_id = ${opp.investorId}::uuid
       AND lower(btrim(policy_number)) = lower(${no})
     LIMIT 1
  `)).rows[0] as { id: string } | undefined;
  const issued = { renewalOn: input.renewalOn, startOn: input.startOn, premium: input.premium, sumAssured: input.sumAssured };
  if (existing) {
    // A renewal keeps its number with many insurers: the same policy, a year on.
    await settleRenewal(tx, opp.tenantId, actor.userId, opp, { id: existing.id, ...issued });
    return { id: existing.id, created: false };
  }
  const [rfq] = await tx.select({ id: insuranceRfqs.id, nature: insuranceRfqs.nature, asked: insuranceRfqs.details }).from(insuranceRfqs)
    .where(and(eq(insuranceRfqs.tenantId, opp.tenantId), eq(insuranceRfqs.opportunityId, opp.id))).limit(1);
  const quoted = rfq ? await quotedPremium(tx, opp.tenantId, rfq.id, input.insurer, input.premium) : {};
  const { idv, ...carried } = rfq ? carryFromRfq(input.policyType, rfq.asked, await quoteOf(tx, opp.tenantId, rfq.id, input.insurer)) : {} as Record<string, unknown>;

  const inv = (await tx.execute(sql`
    SELECT branch_id FROM investors WHERE id = ${opp.investorId}::uuid AND tenant_id = ${opp.tenantId}::uuid
  `)).rows[0] as { branch_id: string | null } | undefined;
  const life = journeyOf(opp) === "ins_life";
  const frequency = (input.frequency && (PREMIUM_FREQUENCIES as readonly string[]).includes(input.frequency)
    ? input.frequency : "annual") as (typeof PREMIUM_FREQUENCIES)[number];
  const payment = (opp.stepDetails as Record<string, Record<string, unknown>> | null)?.gi_payment ?? {};
  const [row] = await tx.insert(insurancePolicies).values({
    tenantId: opp.tenantId,
    branchId: inv?.branch_id ?? null,
    investorId: opp.investorId,
    policyNumber: no,
    insurer: input.insurer.trim().slice(0, 200),
    planName: (input.plan?.trim() || productLabel(opp.product)).slice(0, 300),
    policyType: input.policyType as (typeof POLICY_TYPES)[number],
    sumAssured: input.sumAssured != null ? String(input.sumAssured) : idv ? String(idv) : null,
    annualPremium: input.premium != null ? String(input.premium) : null,
    premiumFrequency: frequency,
    policyTermYears: input.termYears ?? null,
    premiumPayingTermYears: input.payTermYears ?? null,
    policyStartDate: input.startOn ?? null,
    riskCoverStartDate: input.startOn ?? null,
    maturityDate: input.maturityOn ?? null,
    lastPremiumDate: input.startOn ?? null,
    // General cover renews on its renewal date; life pays on the next due date.
    nextPremiumDueDate: input.renewalOn ?? null,
    details: {
      businessType: BUSINESS_TYPE[rfq?.nature ?? "new"] ?? "new",
      opportunityId: opp.id,
      ...carried,
      ...quoted,
      ...(payment.payMode ? { paymentMode: String(payment.payMode) } : {}),
      ...(payment.on ? { paymentDate: String(payment.on) } : {}),
    },
    status: "active",
    soldByUserId: opp.ownerId ?? actor.userId,
    soldAt: new Date(),
  }).returning({ id: insurancePolicies.id });

  await recordAudit(tx, {
    tenantId: opp.tenantId, actorUserId: actor.userId, action: "insurance.create",
    entityType: "insurance_policy", entityId: row.id,
    after: { insurer: input.insurer, planName: input.plan ?? null, policyType: input.policyType, sumAssured: input.sumAssured ?? null, from: "opportunity", opportunityId: opp.id, life },
  });
  await settleRenewal(tx, opp.tenantId, actor.userId, opp, { id: row.id, ...issued });
  await policySaved(tx, { tenantId: opp.tenantId, userId: actor.userId }, row.id, null);
  return { id: row.id, created: true };
}

export async function createRefundTask(
  tx: Tx, actor: Actor, opp: ClientOpportunity, clientName: string, amount: number, why: string,
) {
  // An automatic task (lib/tasks/auto): only when the firm has them on.
  if (!(await autoTasksOn(tx, actor.tenantId))) return;
  await tx.insert(tasks).values({
    tenantId: opp.tenantId, subjectType: "investor", subjectId: opp.investorId, relatedInvestorId: opp.investorId,
    type: "follow_up", status: "open", priority: "high",
    title: `Refund ${formatMoney(amount)} to ${clientName} — ${why}`,
    description: `${productLabel(opp.product)}: ${why}. Complete this task once the refund reaches the client.`,
    assigneeId: opp.ownerId ?? actor.userId, createdById: actor.userId,
    dueAt: new Date(Date.now() + 3 * 864e5),
    meta: { refundOf: opp.id, amount },
  });
}

/** The client uploaded through a document link: insurance journeys waiting for documents move on. */
export async function onClientDocumentsUploaded(tx: Tx, tenantId: string, investorId: string): Promise<void> {
  const rows = (await tx.execute(sql`
    SELECT o.id, o.owner_id, o.created_by FROM client_opportunities o
      JOIN blueprint_instances bi ON bi.tenant_id = o.tenant_id AND bi.subject_type = 'opportunity' AND bi.subject_id = o.id
     WHERE o.tenant_id = ${tenantId}::uuid AND o.investor_id = ${investorId}::uuid AND o.status = 'open'
       AND bi.current_stage_key IN ('gi_documents', 'li_documents')
  `)).rows as Array<{ id: string; owner_id: string | null; created_by: string | null }>;
  if (!rows.length) return;
  const { advanceOpportunity } = await import("./journey");
  for (const r of rows) {
    const userId = r.owner_id ?? r.created_by;
    if (!userId) continue;
    await advanceOpportunity(tx, { tenantId, userId }, r.id, { remarks: "Done automatically — the client uploaded the documents" });
  }
}
