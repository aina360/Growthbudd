/** What policy-care/core.ts decides, written to the database. Server only. The caller has checked who may see and change the policy. */

import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import {
  clientOpportunities, eventsOutbox, insurancePolicies, insurancePolicyEndorsements, insuranceRfqs, users,
  type InsurancePolicy, type InsurancePolicyEndorsement,
} from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { loadTenantLicense } from "@/lib/auth/license";
import type { SessionUser } from "@/lib/auth/session";
import { istToday } from "@/lib/dates/ist-input";
import { seesWholeInsuranceBook } from "@/lib/dashboard/insurance/access";
import { advanceOpportunity } from "@/lib/opportunities/journey";
import { SALES_ROLES } from "../book";
import { policySaved } from "../commission/service";
import { loadViewablePolicy, registerSeesAll } from "../register-access";
import {
  cleanNewValue, effectOf, guessRenewed, mergeEndorsement, OUTCOME_LABEL, POLICY_CARE_FLAG, whyNoOutcome,
  type EndorsementInput, type EndorsementValues, type RenewalOutcome,
} from "./core";

export type Who = { tenantId: string; userId: string };
const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

export async function policyCareOn(session: Pick<SessionUser, "tenantId" | "roles">): Promise<boolean> {
  return (await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.[POLICY_CARE_FLAG] === true;
}
export async function requirePolicyCare(session: SessionUser): Promise<void> {
  if (!(await policyCareOn(session))) throw fail("Not found", 404);
}

/* ───────────────────────────── endorsements ───────────────────────────── */

const money = (v: string | null): number | null => (v == null ? null : Number(v));
export const endorsementValues = (e: InsurancePolicyEndorsement): EndorsementValues => ({
  kind: e.kind, status: e.status, endorsementNo: e.endorsementNo, endorsementOn: e.endorsementOn, newValue: e.newValue,
  premiumEffect: money(e.premiumEffect), remarks: e.remarks,
});
const columns = (v: EndorsementValues) => ({ ...v, premiumEffect: v.premiumEffect == null ? null : String(v.premiumEffect) });

export const listEndorsements = (tx: Tx, tenantId: string, policyId: string) =>
  tx.select().from(insurancePolicyEndorsements)
    .where(and(eq(insurancePolicyEndorsements.tenantId, tenantId), eq(insurancePolicyEndorsements.policyId, policyId)))
    .orderBy(desc(sql`COALESCE(${insurancePolicyEndorsements.endorsementOn}, ${insurancePolicyEndorsements.createdAt}::date)`), desc(insurancePolicyEndorsements.createdAt));

const lockPolicy = async (tx: Tx, tenantId: string, policyId: string): Promise<InsurancePolicy> => {
  const [p] = await tx.select().from(insurancePolicies)
    .where(and(eq(insurancePolicies.id, policyId), eq(insurancePolicies.tenantId, tenantId))).limit(1).for("update");
  if (!p) throw fail("Not found", 404);
  return p;
};

/** Add (`id` null) or change an endorsement; once issued it changes the policy, one time. */
export async function saveEndorsement(tx: Tx, who: Who, policyId: string, id: string | null, input: EndorsementInput): Promise<InsurancePolicyEndorsement> {
  // The policy first: two people issuing at once wait for each other.
  const policy = await lockPolicy(tx, who.tenantId, policyId);
  const mine = and(eq(insurancePolicyEndorsements.id, id ?? "00000000-0000-0000-0000-000000000000"), eq(insurancePolicyEndorsements.policyId, policyId), eq(insurancePolicyEndorsements.tenantId, who.tenantId));
  const [current] = id ? await tx.select().from(insurancePolicyEndorsements).where(mine).limit(1) : [];
  if (id && !current) throw fail("Not found", 404);
  const before = current ? endorsementValues(current) : null;
  const merged = mergeEndorsement(input, before ? { ...before, applied: !!current!.appliedAt } : null);
  if ("error" in merged) throw fail(merged.error);
  const [row] = current
    ? await tx.update(insurancePolicyEndorsements).set({ ...columns(merged.value), updatedAt: new Date() }).where(mine).returning()
    : await tx.insert(insurancePolicyEndorsements).values({ tenantId: who.tenantId, policyId, createdBy: who.userId, ...columns(merged.value) }).returning();
  await recordAudit(tx, {
    tenantId: who.tenantId, actorUserId: who.userId, action: current ? "insurance.endorsement_update" : "insurance.endorsement_add",
    entityType: "insurance_policy", entityId: policyId, before: before as never, after: { endorsementId: row.id, ...merged.value } as never,
  });
  return row.status === "issued" && !row.appliedAt ? applyEndorsement(tx, who, policy, row) : row;
}

async function applyEndorsement(tx: Tx, who: Who, p: InsurancePolicy, e: InsurancePolicyEndorsement): Promise<InsurancePolicyEndorsement> {
  const effect = effectOf(e.kind), value = cleanNewValue(effect, e.newValue);
  const details = (p.details ?? {}) as Record<string, unknown>;
  let set: Partial<typeof insurancePolicies.$inferInsert> | null = null;
  let applied: { label: string; from: string | null; to: string | null } | null = null;
  if (effect === "cancel" && p.status !== "cancelled") {
    set = { status: "cancelled" };
    applied = { label: "Status", from: p.status, to: "cancelled" };
  } else if (effect === "sum" && value) {
    set = { sumAssured: value, ...(details.idv ? { details: { ...details, idv: Number(value) } } : {}) };
    applied = { label: "Sum insured", from: p.sumAssured == null ? null : String(Number(p.sumAssured)), to: value };
  } else if (effect === "nominee" && value) {
    // The first row of the nominee table is the policy's nominee.
    const rows = Array.isArray(details.nominees) ? (details.nominees as Record<string, unknown>[]) : [];
    set = { nomineeName: value, ...(rows.length ? { details: { ...details, nominees: [{ ...rows[0], name: value }, ...rows.slice(1)] } } : {}) };
    applied = { label: "Nominee", from: p.nomineeName, to: value };
  } else if (effect === "vehicle" && value) {
    set = { details: { ...details, vehicleRegNo: value } };
    applied = { label: "Registration number", from: details.vehicleRegNo ? String(details.vehicleRegNo) : null, to: value };
  }
  if (set) {
    await tx.update(insurancePolicies).set({ ...set, updatedAt: new Date() }).where(and(eq(insurancePolicies.id, p.id), eq(insurancePolicies.tenantId, who.tenantId)));
    await recordAudit(tx, {
      tenantId: who.tenantId, actorUserId: who.userId, action: effect === "cancel" ? "insurance.delete" : "insurance.update",
      entityType: "insurance_policy", entityId: p.id,
      before: (effect === "cancel" ? { status: p.status } : { [applied!.label]: applied!.from }) as never,
      after: { ...(effect === "cancel" ? { status: "cancelled" } : { [applied!.label]: applied!.to }), endorsementId: e.id, endorsement: e.kind } as never,
    });
    // Pending commission is cancelled, and one already received is flagged to be returned.
    if (effect === "cancel") await policySaved(tx, who, p.id, p);
  }
  const [row] = await tx.update(insurancePolicyEndorsements).set({ appliedAt: new Date(), applied })
    .where(and(eq(insurancePolicyEndorsements.id, e.id), eq(insurancePolicyEndorsements.tenantId, who.tenantId))).returning();
  return row;
}

export async function deleteEndorsement(tx: Tx, who: Who, policyId: string, id: string): Promise<void> {
  const [row] = await tx.delete(insurancePolicyEndorsements).where(and(
    eq(insurancePolicyEndorsements.id, id), eq(insurancePolicyEndorsements.policyId, policyId), eq(insurancePolicyEndorsements.tenantId, who.tenantId),
  )).returning();
  if (!row) throw fail("Not found", 404);
  await recordAudit(tx, {
    tenantId: who.tenantId, actorUserId: who.userId, action: "insurance.endorsement_delete", entityType: "insurance_policy", entityId: policyId,
    before: { endorsementId: id, ...endorsementValues(row) } as never, after: null as never,
  });
}

/* ───────────────────────────── not renewed ───────────────────────────── */

/** The renewal's RFQ, if one is open, is closed as lost with the same reason. */
async function closeRenewalRfqs(tx: Tx, who: Who, policyId: string, reason: string): Promise<void> {
  const open = await tx.select({ id: clientOpportunities.id }).from(insuranceRfqs)
    .innerJoin(clientOpportunities, and(eq(clientOpportunities.id, insuranceRfqs.opportunityId), eq(clientOpportunities.tenantId, insuranceRfqs.tenantId)))
    .where(and(eq(insuranceRfqs.tenantId, who.tenantId), eq(insuranceRfqs.renewalOf, policyId), eq(clientOpportunities.status, "open")));
  for (const o of open) {
    const r = await advanceOpportunity(tx, who, o.id, { to: "lost", lostReason: reason });
    if (!r.ok) throw fail(`The renewal's RFQ could not be closed: ${r.error}`, 409);
  }
}

/**
 * The client did not renew with the firm. The policy leaves every "due" list at
 * once, and lapses with the reason when its period is over (now, or by the
 * nightly scan).
 */
export async function markNotRenewed(tx: Tx, who: Who, policyId: string, outcome: RenewalOutcome, reason: string): Promise<{ status: string }> {
  const p = await lockPolicy(tx, who.tenantId, policyId);
  const no = whyNoOutcome(p);
  if (no) throw fail(no);
  const over = p.status === "lapsed" || !p.nextPremiumDueDate || p.nextPremiumDueDate < istToday();
  const status = over ? ("lapsed" as const) : p.status;
  await tx.update(insurancePolicies).set({
    renewalOutcome: outcome, renewalReason: reason, status, ...(over ? { lapseReason: reasonText(outcome, reason) } : {}),
    // Known already, so the lapse alert is not sent on top.
    lapseAlertedAt: p.lapseAlertedAt ?? new Date(), updatedAt: new Date(),
  }).where(and(eq(insurancePolicies.id, p.id), eq(insurancePolicies.tenantId, who.tenantId)));
  await recordAudit(tx, {
    tenantId: who.tenantId, actorUserId: who.userId, action: "insurance.not_renewed", entityType: "insurance_policy", entityId: p.id,
    before: { status: p.status, renewalOutcome: p.renewalOutcome, renewalReason: p.renewalReason }, after: { status, renewalOutcome: outcome, renewalReason: reason },
  });
  await closeRenewalRfqs(tx, who, p.id, reasonText(outcome, reason));
  return { status };
}
const reasonText = (outcome: RenewalOutcome, reason: string) => (outcome === "elsewhere" ? `${OUTCOME_LABEL.elsewhere}: ${reason}` : reason).slice(0, 300);

/** Marked by mistake, or the client came back: the policy is due for renewal again. */
export async function reopenRenewal(tx: Tx, who: Who, policyId: string): Promise<{ status: string }> {
  const p = await lockPolicy(tx, who.tenantId, policyId);
  if (!p.renewalOutcome) throw fail("This policy is not marked as not renewed.");
  const byThis = p.status === "lapsed" && p.lapseReason === reasonText(p.renewalOutcome, p.renewalReason ?? "");
  const status = byThis ? ("active" as const) : p.status;
  await tx.update(insurancePolicies).set({
    renewalOutcome: null, renewalReason: null, status, ...(byThis ? { lapseReason: null } : {}), lapseAlertedAt: null, updatedAt: new Date(),
  }).where(and(eq(insurancePolicies.id, p.id), eq(insurancePolicies.tenantId, who.tenantId)));
  await recordAudit(tx, {
    tenantId: who.tenantId, actorUserId: who.userId, action: "insurance.renewal_reopened", entityType: "insurance_policy", entityId: p.id,
    before: { status: p.status, renewalOutcome: p.renewalOutcome, renewalReason: p.renewalReason }, after: { status, renewalOutcome: null },
  });
  return { status };
}

/** Nightly: a policy the client is not renewing lapses once its period is over. */
export async function lapseNotRenewed(tx: Tx, tenantId: string): Promise<number> {
  const rows = await tx.select({ id: insurancePolicies.id, outcome: insurancePolicies.renewalOutcome, reason: insurancePolicies.renewalReason }).from(insurancePolicies)
    .where(and(eq(insurancePolicies.tenantId, tenantId), eq(insurancePolicies.status, "active"), sql`${insurancePolicies.renewalOutcome} IS NOT NULL`,
      sql`(${insurancePolicies.nextPremiumDueDate} IS NULL OR ${insurancePolicies.nextPremiumDueDate} < ${istToday()}::date)`)).limit(500);
  for (const p of rows) {
    const lapseReason = reasonText(p.outcome!, p.reason ?? "");
    await tx.update(insurancePolicies).set({ status: "lapsed", lapseReason, updatedAt: new Date() })
      .where(and(eq(insurancePolicies.id, p.id), eq(insurancePolicies.tenantId, tenantId)));
    await recordAudit(tx, {
      tenantId, actorUserId: null, action: "insurance.update", entityType: "insurance_policy", entityId: p.id,
      before: { status: "active" }, after: { status: "lapsed", lapseReason, renewalOutcome: p.outcome },
    });
  }
  return rows.length;
}

/* ───────────────────────────── renewed as a new policy ───────────────────────────── */

type NewPolicy = { investorId: string; policyType: string; startOn: string | null; details: Record<string, unknown> | null; status?: string };

/**
 * The policy a new one renews: the one named, or the only one it can be
 * (guessRenewed). Its details then say renewal, before anything is worked out
 * from them.
 */
export async function renewedByNew(
  tx: Tx, session: SessionUser, p: NewPolicy, namedId: string | null | undefined,
): Promise<{ old: InsurancePolicy | null; details: Record<string, unknown> | null }> {
  if (p.status && ["cancelled", "proposed", "in_underwriting"].includes(p.status) && !namedId) return { old: null, details: p.details };
  let old: InsurancePolicy | null = null;
  if (namedId) {
    old = await loadViewablePolicy(tx, session, namedId);
    if (!old || old.investorId !== p.investorId) throw fail("Choose a policy of this client to renew.");
    if (old.status === "cancelled") throw fail("A cancelled policy cannot be renewed.");
    const [done] = await tx.select({ no: insurancePolicies.policyNumber }).from(insurancePolicies)
      .where(and(eq(insurancePolicies.tenantId, session.tenantId), eq(insurancePolicies.renewedFromId, old.id), ne(insurancePolicies.status, "cancelled"))).limit(1);
    if (done) throw fail(`That policy is already renewed${done.no ? ` by ${done.no}` : ""}.`, 409);
  } else {
    const rows = await tx.select().from(insurancePolicies).where(and(
      eq(insurancePolicies.tenantId, session.tenantId), eq(insurancePolicies.investorId, p.investorId), eq(insurancePolicies.policyType, p.policyType as never),
      inArray(insurancePolicies.status, ["active", "lapsed"]),
      sql`NOT EXISTS (SELECT 1 FROM insurance_policies n WHERE n.tenant_id = ${session.tenantId}::uuid AND n.renewed_from_id = ${insurancePolicies.id} AND n.status <> 'cancelled')`,
    )).limit(200);
    const hit = guessRenewed(p, rows.map((r) => ({ id: r.id, policyType: r.policyType, dueOn: r.nextPremiumDueDate ?? r.maturityDate, details: r.details ?? null })));
    old = hit ? rows.find((r) => r.id === hit.id) ?? null : null;
  }
  if (!old) return { old: null, details: p.details };
  const nature = String(p.details?.businessType ?? "").toLowerCase();
  return { old, details: { ...(p.details ?? {}), businessType: nature === "portability" ? "portability" : "renewal" } };
}

/** The policy a saved one renews, named on its edit form. Two policies never renew each other. */
export async function linkRenewed(
  tx: Tx, session: SessionUser, p: InsurancePolicy, sent: { policyType?: string; details?: Record<string, unknown>; status?: string }, startOn: string | null, oldId: string,
): Promise<{ old: InsurancePolicy; details: Record<string, unknown> | null }> {
  if (oldId === p.id) throw fail("A policy cannot renew itself.");
  if ((sent.status ?? p.status) === "cancelled") throw fail("A cancelled policy cannot renew another.");
  const { old, details } = await renewedByNew(tx, session, { investorId: p.investorId, policyType: sent.policyType ?? p.policyType, startOn, details: sent.details ?? p.details ?? null }, oldId);
  if (!old || old.renewedFromId === p.id) throw fail("That policy was made to renew this one.");
  return { old, details };
}

/** The client's policies a new one can renew: in force or lapsed, seen by this person, and not renewed already. */
export async function renewableOf(tx: Tx, session: SessionUser, investorId: string) {
  const rows = await tx.select().from(insurancePolicies).where(and(
    eq(insurancePolicies.tenantId, session.tenantId), eq(insurancePolicies.investorId, investorId), inArray(insurancePolicies.status, ["active", "lapsed"]),
    sql`NOT EXISTS (SELECT 1 FROM insurance_policies n WHERE n.tenant_id = ${session.tenantId}::uuid AND n.renewed_from_id = ${insurancePolicies.id} AND n.status <> 'cancelled')`,
  )).orderBy(desc(insurancePolicies.nextPremiumDueDate)).limit(60);
  const out = [];
  for (const p of rows) {
    if (!(await loadViewablePolicy(tx, session, p.id))) continue;
    out.push({ id: p.id, policyType: p.policyType, planName: p.planName, insurer: p.insurer, policyNumber: p.policyNumber, endsOn: p.maturityDate ?? p.nextPremiumDueDate });
  }
  return out;
}

/** The old policy closes as renewed, as it does when an RFQ is won (rfq/settle.ts). */
export async function closeRenewed(tx: Tx, who: Who, old: InsurancePolicy, newId: string, next: { renewalOn: string | null; startOn: string | null }): Promise<void> {
  const [p] = await tx.select().from(insurancePolicies).where(and(eq(insurancePolicies.id, old.id), eq(insurancePolicies.tenantId, who.tenantId))).limit(1).for("update");
  if (!p || p.status === "matured" || p.status === "cancelled") return;
  await tx.update(insurancePolicies).set({ status: "matured", renewalOutcome: null, renewalReason: null, updatedAt: new Date() })
    .where(and(eq(insurancePolicies.id, p.id), eq(insurancePolicies.tenantId, who.tenantId)));
  await recordAudit(tx, {
    tenantId: who.tenantId, actorUserId: who.userId, action: "insurance.renew", entityType: "insurance_policy", entityId: p.id,
    before: { status: p.status, nextPremiumDueDate: p.nextPremiumDueDate }, after: { status: "matured", renewedPolicyId: newId },
  });
  await tx.insert(eventsOutbox).values({
    tenantId: who.tenantId, kind: "insurance.renewed", entityType: "investor", entityId: p.investorId,
    after: { policyId: newId, planName: p.planName, insurer: p.insurer, policyNumber: p.policyNumber, nextPremiumDueDate: next.renewalOn, paidOn: next.startOn ?? istToday(), wasLapsed: p.status === "lapsed" },
    meta: { userId: who.userId },
  } as typeof eventsOutbox.$inferInsert);
}

/* ───────────────────────────── owner ───────────────────────────── */

/** Who may say whose policy it is: someone who sees every policy. */
export const setsOwner = (session: SessionUser): boolean => registerSeesAll(session) || seesWholeInsuranceBook(session);

/** The people a policy can belong to: those whose sales are counted (book.ts). */
export const policyOwners = (tx: Tx, tenantId: string) =>
  tx.select({ id: users.id, name: users.name }).from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.status, "active"), sql`${users.deletedAt} IS NULL`,
      sql`${users.roles} && ARRAY[${sql.join(SALES_ROLES.map((r) => sql`${r}`), sql`, `)}]::text[]`))
    .orderBy(users.name);

export async function assertOwner(tx: Tx, session: SessionUser, ownerId: string): Promise<void> {
  if (!setsOwner(session)) throw fail("Only someone who sees every policy can change its owner.", 403);
  if (!(await policyOwners(tx, session.tenantId)).some((u) => u.id === ownerId)) throw fail("Choose someone from the sales or insurance team as the owner.");
}

/** Change the owner of several policies. Returns how many moved. */
export async function changeOwner(tx: Tx, session: SessionUser, ids: string[], ownerId: string): Promise<number> {
  await assertOwner(tx, session, ownerId);
  let moved = 0;
  for (const id of ids) {
    const p = await loadViewablePolicy(tx, session, id, { seesAll: true });
    if (!p || p.soldByUserId === ownerId) continue;
    await tx.update(insurancePolicies).set({ soldByUserId: ownerId, updatedAt: new Date() }).where(and(eq(insurancePolicies.id, id), eq(insurancePolicies.tenantId, session.tenantId)));
    await recordAudit(tx, {
      tenantId: session.tenantId, actorUserId: session.userId, action: "insurance.update", entityType: "insurance_policy", entityId: id,
      before: { ownerId: p.soldByUserId }, after: { ownerId },
    });
    moved++;
  }
  return moved;
}

