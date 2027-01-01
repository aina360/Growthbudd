/**
 * Insurance commission on the server: who sees what, and what happens by
 * itself (rules in core.ts).
 *
 *   policySaved     every place that writes a policy's status or number calls
 *                   it: on issue the payin and the associate's payout are made
 *                   from the agreed rates (or on a later save, once there is a
 *                   rate or an associate for it); on cancellation what is pending is
 *                   cancelled and a payin already received gets a clawback; a
 *                   policy brought back brings its commission back.
 *   policyRenewed   "Mark renewed" keeps the same policy, so each renewal makes
 *                   its own commission, once per due date.
 *   alertOverdue    the nightly scan's bell alert, once per commission.
 *
 * Each does nothing in a firm without the flag. Bulk imports of old policies do
 * not call them.
 */

import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { insuranceCommissionRates, insuranceCommissions, insurancePolicies, type InsuranceCommission, type InsuranceCommissionRate, type InsurancePolicy } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { loadTenantLicense } from "@/lib/auth/license";
import { can } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import { istToday } from "@/lib/dates/ist-input";
import { formatMoney } from "@/lib/format";
import { createNotification } from "@/lib/notifications/create";
import { STATUS_ISSUED_EXCLUDED } from "../book";
import { insuranceClientScopeSql, registerSeesAll } from "../register-access";
import {
  addDays, amountFrom, associateOf, COMMISSION_FLOW_FLAG, COMMISSION_PATH, KIND_LABEL, natureOf, notWithUs, pickRate, premiumOf,
  type CommissionValues, type Kind, type Nature, type PolicyRow, type Rate, type RateInput,
} from "./core";

/* ───────────────────────────── access ───────────────────────────── */

export async function commissionFlowOn(session: Pick<SessionUser, "tenantId" | "roles">): Promise<boolean> {
  return (await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.[COMMISSION_FLOW_FLAG] === true;
}

/** The same, inside a transaction and with no session (a policy write, the nightly scan). */
async function firmHasFlow(tx: Tx, tenantId: string): Promise<boolean> {
  return (await tx.execute(sql`
    SELECT 1 FROM subscriptions WHERE tenant_id = ${tenantId}::uuid AND feature_flags_override ->> ${COMMISSION_FLOW_FLAG} = 'true' LIMIT 1
  `)).rows.length > 0;
}

const fail = (message: string, status: number) => Object.assign(new Error(message), { status });

/** Beside the capability check of every commission route: a firm without the flag has none of this. */
export async function requireCommissionFlow(session: SessionUser): Promise<void> {
  if (!(await commissionFlowOn(session))) throw fail("Not found", 404);
}

/** Agreed rates are set by the owner, a branch head, or whoever was given "Dashboard thresholds" (the insurance head's targets). */
export const maySetRates = (s: SessionUser): boolean => s.roles.includes("branch_head") || can(s.roles, "settings.dashboard", s.permissions);

/** c = commission, p = its policy, i = the client, su = the seller. */
export const COMMISSION_FROM = sql`insurance_commissions c
  LEFT JOIN insurance_policies p ON p.id = c.policy_id AND p.tenant_id = c.tenant_id
  LEFT JOIN investors i ON i.id = p.investor_id
  LEFT JOIN users su ON su.id = p.sold_by_user_id`;

/**
 * Whose commissions this person sees: those of the policies they see on the
 * register, and what they entered themselves. One whose policy is gone is for
 * someone who sees the whole register.
 */
export async function commissionScopeSql(tx: Tx, session: SessionUser): Promise<SQL> {
  const own = registerSeesAll(session)
    ? sql`TRUE`
    : sql`(p.sold_by_user_id = ${session.userId}::uuid OR i.rm_id = ${session.userId}::uuid OR c.created_by = ${session.userId}::uuid)`;
  return sql`c.tenant_id = ${session.tenantId}::uuid AND ${own}
    AND (c.policy_id IS NULL OR ${await insuranceClientScopeSql(tx, session, sql`p.investor_id`, sql`p.policy_type`)})`;
}

/** One commission in this person's scope, or null (→ 404). */
export async function loadCommission(tx: Tx, session: SessionUser, id: string): Promise<InsuranceCommission | null> {
  const seen = (await tx.execute(sql`SELECT c.id FROM ${COMMISSION_FROM} WHERE c.id = ${id}::uuid AND ${await commissionScopeSql(tx, session)}`)).rows[0];
  if (!seen) return null;
  const [row] = await tx.select().from(insuranceCommissions)
    .where(and(eq(insuranceCommissions.id, id), eq(insuranceCommissions.tenantId, session.tenantId))).limit(1);
  return row ?? null;
}

/* ───────────────────────────── rows ⇄ values ───────────────────────────── */

const n = (v: string | null): number | null => (v == null ? null : Number(v));

export const toValues = (c: InsuranceCommission): CommissionValues => ({
  kind: c.kind, status: c.status, party: c.party, basePremium: Number(c.basePremium), rate: Number(c.rate), amount: Number(c.amount),
  receivedAmount: n(c.receivedAmount), gstAmount: Number(c.gstAmount), tdsAmount: Number(c.tdsAmount), dueOn: c.dueOn, settledOn: c.settledOn,
  reference: c.reference, commissionFor: c.commissionFor, periodLabel: c.periodLabel, remarks: c.remarks,
});

export const toColumns = (v: CommissionValues) => ({
  kind: v.kind, status: v.status, party: v.party, basePremium: String(v.basePremium), rate: String(v.rate), amount: String(v.amount),
  receivedAmount: v.receivedAmount == null ? null : String(v.receivedAmount), gstAmount: String(v.gstAmount), tdsAmount: String(v.tdsAmount),
  dueOn: v.dueOn, settledOn: v.settledOn, reference: v.reference, commissionFor: v.commissionFor, periodLabel: v.periodLabel, remarks: v.remarks,
});

export const toRate = (r: InsuranceCommissionRate): Rate & { id: string } => ({
  id: r.id, kind: r.kind, insurer: r.insurer, product: r.product, party: r.party, nature: r.nature, rate: Number(r.rate), onOd: r.onOd, dueDays: r.dueDays,
});

const blank = (v: string | null | undefined) => v?.trim() || null;
export const rateColumns = (r: RateInput) => ({
  kind: r.kind, insurer: blank(r.insurer), product: blank(r.product), party: r.kind === "payout" ? blank(r.party) : null,
  nature: r.nature ?? null, rate: String(r.rate), onOd: r.onOd, dueDays: r.dueDays,
});
export const RATE_EXISTS = "There is already a rate for this. Edit that one.";
export const RATES_REFUSED = "Only the owner, a branch head or the insurance head can set commission rates.";

export const policyRowOf = (p: InsurancePolicy): PolicyRow => ({
  policyType: p.policyType, insurer: p.insurer, planName: p.planName, annualPremium: p.annualPremium, premiumFrequency: p.premiumFrequency,
  details: (p.details ?? null) as Record<string, unknown> | null,
});

export const listRates = (tx: Tx, tenantId: string) =>
  tx.select().from(insuranceCommissionRates).where(eq(insuranceCommissionRates.tenantId, tenantId))
    .orderBy(asc(insuranceCommissionRates.kind), asc(insuranceCommissionRates.insurer), asc(insuranceCommissionRates.product), asc(insuranceCommissionRates.party));

/* ───────────────────────────── by itself ───────────────────────────── */

type Who = { tenantId: string; userId: string | null };

const audit = (tx: Tx, who: Who, action: "create" | "update", id: string, before: unknown, after: unknown) =>
  recordAudit(tx, {
    tenantId: who.tenantId, actorUserId: who.userId, action: `insurance_commission.${action}`,
    entityType: "insurance_commission", entityId: id, before: before as never, after: after as never,
  });

/** Someone deleted this policy's payin or payout: saving the policy again does not bring it back. */
async function deletedByHand(tx: Tx, tenantId: string, p: InsurancePolicy, kind: Kind): Promise<boolean> {
  return (await tx.execute(sql`
    SELECT 1 FROM audit_log WHERE tenant_id = ${tenantId}::uuid AND action = 'insurance_commission.delete' AND before ->> 'kind' = ${kind}
       AND (before ->> 'policyId' = ${p.id} OR before ->> 'policyNumber' = ${p.policyNumber}) LIMIT 1`)).rows.length > 0;
}

/** The payin, and the associate's payout, of one policy term at the agreed rates. Returns how many were made. */
async function makeFromRates(tx: Tx, who: Who, p: InsurancePolicy, nature: Nature, term: string, renewal: boolean, again = false): Promise<number> {
  const row = policyRowOf(p);
  if (notWithUs(row)) return 0;
  const rates = (await listRates(tx, who.tenantId)).map(toRate);
  if (!rates.length) return 0;
  const had = await tx.select({ kind: insuranceCommissions.kind, term: insuranceCommissions.termStart }).from(insuranceCommissions)
    .where(and(eq(insuranceCommissions.tenantId, who.tenantId), eq(insuranceCommissions.policyId, p.id)));
  const premium = premiumOf(row), today = istToday();
  let made = 0;
  for (const kind of ["payin", "payout"] as const) {
    // On issue, one the person has already entered stands; a renewal is one per due date.
    if (had.some((h) => h.kind === kind && (!renewal || h.term === term))) continue;
    const r = pickRate(kind, rates, row, nature);
    if (!r || (again && (await deletedByHand(tx, who.tenantId, p, kind)))) continue;
    const base = r.onOd && premium.od > 0 ? premium.od : premium.net;
    const [c] = await tx.insert(insuranceCommissions).values({
      tenantId: who.tenantId, kind, status: "pending", policyId: p.id, policyNumber: p.policyNumber, insurer: p.insurer,
      party: kind === "payin" ? p.insurer : associateOf(row), basePremium: String(base), rate: String(r.rate), amount: String(amountFrom(base, r.rate)),
      entryDate: today, dueOn: addDays(today, r.dueDays), commissionFor: nature === "renewal" ? "trail_renewal" : "first_year",
      remarks: `Made from the agreed rate when the policy was ${renewal ? "renewed" : "issued"}.${
        r.onOd && premium.od <= 0 ? " The rate is on the OD premium and none is on the policy, so it is worked on the net premium: check it."
        : premium.assumed && base === premium.net ? " No net premium is on the policy, so it is worked on the full premium: check it." : ""}`,
      autoMade: true, termStart: term, createdBy: who.userId,
    }).onConflictDoNothing().returning();
    if (!c) continue;
    made++;
    await audit(tx, who, "create", c.id, null, { ...toValues(c), fromAgreedRate: true });
  }
  return made;
}

const CANCELLED_NOTE = "Policy cancelled.";
const withNote = (remarks: string | null, note: string) => [remarks, note].filter(Boolean).join(" ");

async function cancelWithPolicy(tx: Tx, who: Who, p: InsurancePolicy): Promise<void> {
  const rows = await tx.select().from(insuranceCommissions)
    .where(and(eq(insuranceCommissions.tenantId, who.tenantId), eq(insuranceCommissions.policyId, p.id)));
  for (const c of rows.filter((r) => r.status === "pending")) {
    await tx.update(insuranceCommissions).set({ status: "cancelled", cancelledWithPolicy: true, remarks: withNote(c.remarks, CANCELLED_NOTE), updatedAt: new Date() })
      .where(eq(insuranceCommissions.id, c.id));
    await audit(tx, who, "update", c.id, { status: c.status }, { status: "cancelled", reason: CANCELLED_NOTE });
  }
  const received = rows.filter((r) => r.kind === "payin" && r.status === "received").reduce((a, r) => a + Number(r.receivedAmount ?? r.amount), 0);
  if (received <= 0) return;
  const [c] = await tx.insert(insuranceCommissions).values({
    tenantId: who.tenantId, kind: "payin", status: "pending", policyId: p.id, policyNumber: p.policyNumber, insurer: p.insurer, party: p.insurer,
    amount: String(-Math.round(received * 100) / 100), entryDate: istToday(), isClawback: true, createdBy: who.userId,
    remarks: "Clawback: the policy was cancelled. Check the amount against the insurer's refund and adjust it.",
  }).returning();
  await audit(tx, who, "create", c.id, null, { ...toValues(c), clawback: true });
}

async function restoreWithPolicy(tx: Tx, who: Who, p: InsurancePolicy): Promise<void> {
  const rows = await tx.select().from(insuranceCommissions)
    .where(and(eq(insuranceCommissions.tenantId, who.tenantId), eq(insuranceCommissions.policyId, p.id)));
  for (const c of rows) {
    const back = c.status === "cancelled" && c.cancelledWithPolicy, drop = c.isClawback && c.status === "pending";
    if (!back && !drop) continue;
    await tx.update(insuranceCommissions).set({
      status: back ? "pending" : "cancelled", cancelledWithPolicy: false, updatedAt: new Date(),
      remarks: back ? (c.remarks ?? "").replace(CANCELLED_NOTE, "").trim() || null : withNote(c.remarks, "The policy is active again."),
    }).where(eq(insuranceCommissions.id, c.id));
    await audit(tx, who, "update", c.id, { status: c.status }, { status: back ? "pending" : "cancelled", reason: "The policy is active again." });
  }
}

type PolicyState = { status: string; policyNumber: string | null };
const issued = (p: PolicyState): boolean => !!p.policyNumber?.trim() && !(STATUS_ISSUED_EXCLUDED as readonly string[]).includes(p.status);

/** Recording a policy that started over a year ago is history, not an issue. */
const OLD_POLICY_DAYS = 365;

/** After a policy was created (`before` null) or its status or number changed. */
export async function policySaved(tx: Tx, who: Who, policyId: string, before: PolicyState | null): Promise<void> {
  if (!(await firmHasFlow(tx, who.tenantId))) return;
  const [p] = await tx.select().from(insurancePolicies)
    .where(and(eq(insurancePolicies.id, policyId), eq(insurancePolicies.tenantId, who.tenantId))).limit(1);
  if (!p) return;
  if (p.status === "cancelled") {
    if (before && before.status !== "cancelled") await cancelWithPolicy(tx, who, p);
    return;
  }
  if (before?.status === "cancelled") return restoreWithPolicy(tx, who, p);
  if (p.status !== "active" || !issued(p)) return;
  const today = istToday(), term = p.riskCoverStartDate ?? p.policyStartDate ?? today;
  if (term < addDays(today, -OLD_POLICY_DAYS)) return;
  // Already issued: only what is still missing, when a rate or an associate came later.
  await makeFromRates(tx, who, p, natureOf(policyRowOf(p)), term, false, !!before && issued(before));
}

/** An instalment due in the policy's first year (monthly, quarterly …) is still first-year business. */
const FIRST_YEAR_DAYS = 350;

/** After "Mark renewed", with the policy as it was: its due date is the one just paid. */
export async function policyRenewed(tx: Tx, who: Who, policyId: string, before: PolicyState & { nextPremiumDueDate: string | null }): Promise<void> {
  if (!(await firmHasFlow(tx, who.tenantId))) return;
  // One that was not issued yet is issued by this; one that was cancelled is back.
  if (!issued(before)) await policySaved(tx, who, policyId, before);
  if (!issued(before) && before.status !== "cancelled") return;
  const [p] = await tx.select().from(insurancePolicies)
    .where(and(eq(insurancePolicies.id, policyId), eq(insurancePolicies.tenantId, who.tenantId))).limit(1);
  if (!p || p.status !== "active") return;
  const term = before.nextPremiumDueDate ?? istToday(), start = p.riskCoverStartDate ?? p.policyStartDate;
  const firstYear = !!start && term < addDays(start, FIRST_YEAR_DAYS);
  await makeFromRates(tx, who, p, firstYear ? natureOf(policyRowOf(p)) : "renewal", term, true);
}

/**
 * One bell alert per commission past its due date, to whoever made it and the
 * owners. Several at once come as one alert with the total.
 */
export async function alertOverdue(tx: Tx, tenantId: string): Promise<number> {
  if (!(await firmHasFlow(tx, tenantId))) return 0;
  const rows = (await tx.execute(sql`
    UPDATE insurance_commissions c SET overdue_alerted_at = now()
     WHERE c.tenant_id = ${tenantId}::uuid AND c.status = 'pending' AND c.overdue_alerted_at IS NULL
       AND c.due_on < (now() AT TIME ZONE 'Asia/Kolkata')::date
    RETURNING c.id, c.kind, c.amount::float8 AS amount, c.policy_number, c.party, to_char(c.due_on, 'DD Mon YYYY') AS due, c.created_by
  `)).rows as Array<{ id: string; kind: Kind; amount: number; policy_number: string | null; party: string | null; due: string; created_by: string | null }>;
  if (!rows.length) return 0;
  const people = (await tx.execute(sql`
    SELECT id, 'owner' = ANY(roles) AS owner FROM users WHERE tenant_id = ${tenantId}::uuid AND status = 'active'
  `)).rows as Array<{ id: string; owner: boolean }>;
  const link = `${COMMISSION_PATH}?status=overdue`;
  for (const u of people) {
    const mine = rows.filter((r) => u.owner || r.created_by === u.id);
    if (!mine.length) continue;
    const [one] = mine;
    const sums = (["payin", "payout"] as const).flatMap((k) => {
      const of = mine.filter((r) => r.kind === k);
      return of.length ? [`${KIND_LABEL[k]} ${formatMoney(of.reduce((a, r) => a + r.amount, 0), { scale: "full" })} (${of.length})`] : [];
    });
    await createNotification(tx, {
      tenantId, userId: u.id, kind: "insurance.commission_overdue", severity: "warning", linkUrl: link,
      title: mine.length > 1 ? `${mine.length} commissions are overdue` : one.kind === "payin" ? "Commission not yet received" : "Commission payout overdue",
      body: mine.length > 1 ? sums.join(" · ") : [one.policy_number, one.party, formatMoney(one.amount, { scale: "full" }), `due ${one.due}`].filter(Boolean).join(" · "),
      meta: { commissionIds: mine.slice(0, 50).map((r) => r.id) },
    });
  }
  return rows.length;
}
