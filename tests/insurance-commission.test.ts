/** Insurance commission (lib/insurance/commission): the rules, and what a policy does to it on a database. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import {
  amountFrom, CommissionBody, differenceOf, isOverdue, mergeCommission, pickRate, premiumOf, RateBody, rupees, statusesFor,
  type CommissionInput, type CommissionValues, type PolicyRow, type Rate,
} from "@/lib/insurance/commission/core";
import { guessColumns, matchStatement, normPolicyNo, parseAmount, type StatementLine } from "@/lib/insurance/commission/statement";
import type { SessionUser } from "@/lib/auth/session";

const TODAY = "2026-12-31";
const facts = { insurer: "Star Health", associate: "Ravi Agency", netPremium: 10000 };
const made = (input: CommissionInput, current: CommissionValues | null = null, policy: typeof facts | null = facts): CommissionValues => {
  const r = mergeCommission(input, current, policy, TODAY);
  if ("error" in r) throw new Error(r.error);
  return r.value;
};

describe("one commission", () => {
  it("starts from the policy: its insurer or associate, its net premium, the premium at the rate", () => {
    expect(made({ rate: 15 })).toMatchObject({ kind: "payin", status: "pending", party: "Star Health", basePremium: 10000, amount: 1500, receivedAmount: null, settledOn: null });
    expect(made({ kind: "payout", rate: 5 })).toMatchObject({ party: "Ravi Agency", amount: 500 });
    expect(made({ rate: 15, amount: 1234.5, party: "Star" })).toMatchObject({ amount: 1234.5, party: "Star" });
    expect(amountFrom(1234.56, 12.5)).toBe(154.32);
  });

  it("received means as expected, today, unless an amount and a date are given; pending again clears both", () => {
    const pending = made({ rate: 15 });
    const got = made({ status: "received" }, pending);
    expect(got).toMatchObject({ status: "received", amount: 1500, receivedAmount: 1500, settledOn: TODAY });
    const less = made({ receivedAmount: 1400, settledOn: "2026-12-20" }, got);
    expect(less).toMatchObject({ receivedAmount: 1400, settledOn: "2026-12-20" });
    expect(differenceOf(less)).toBe(-100);
    expect(made({ status: "pending" }, less)).toMatchObject({ receivedAmount: null, settledOn: null, amount: 1500 });
    expect(differenceOf(pending)).toBeNull();
  });

  it("keeps a typed amount when something else is edited, and follows the rate again when it is cleared", () => {
    const typed = made({ rate: 15, amount: 1600 });
    expect(made({ remarks: "Checked" }, typed).amount).toBe(1600);
    expect(made({ amount: null }, typed).amount).toBe(1500);
    expect(made({ rate: 20 }, typed).amount).toBe(2000);
  });

  it("a payin is received and a payout is paid, never the other way", () => {
    expect(mergeCommission({ kind: "payout", status: "received" }, null, facts, TODAY)).toEqual({ error: "A payout is Paid, not Received." });
    expect(mergeCommission({ status: "paid" }, null, facts, TODAY)).toEqual({ error: "A payin is Received, not Paid." });
    expect(mergeCommission({ status: "received", settledOn: "2027-01-01" }, null, facts, TODAY)).toHaveProperty("error");
    expect(statusesFor("payout")).toEqual(["pending", "paid", "cancelled"]);
  });

  it("is overdue only while pending and past its date", () => {
    expect(isOverdue({ status: "pending", dueOn: "2026-12-30" }, TODAY)).toBe(true);
    expect(isOverdue({ status: "pending", dueOn: TODAY }, TODAY)).toBe(false);
    expect(isOverdue({ status: "received", dueOn: "2026-01-01" }, TODAY)).toBe(false);
    expect(isOverdue({ status: "pending", dueOn: null }, TODAY)).toBe(false);
  });

  it("refuses a rate outside 0–100, a negative GST and an unknown field", () => {
    expect(CommissionBody.safeParse({ rate: 101 }).success).toBe(false);
    expect(CommissionBody.safeParse({ gstAmount: -1 }).success).toBe(false);
    expect(CommissionBody.safeParse({ tenantId: "x" }).success).toBe(false);
    expect(CommissionBody.safeParse({ amount: -500, dueOn: null }).success).toBe(true);
    expect([rupees(1234.5), rupees(-800), rupees(100000)]).toEqual(["₹1,234.50", "-₹800", "₹1,00,000"]);
  });
});

const policy = (o: Partial<PolicyRow> = {}): PolicyRow => ({
  policyType: "motor", insurer: "Tata AIG General Insurance", planName: "Private Car", annualPremium: "11800", premiumFrequency: "annual",
  details: { basicPremium: 10000, odPremium: 6000, gstAmount: 1800, associate: "Ravi Agency" }, ...o,
});
const rate = (o: Partial<Rate> & { rate: number }): Rate => ({ kind: "payin", insurer: null, product: null, party: null, nature: null, onOd: false, dueDays: 30, ...o });

describe("agreed rates", () => {
  it("the insurer's own rate wins over a product's, a product's over any, and one for renewals over both kinds", () => {
    const any = rate({ rate: 10 }), motor = rate({ rate: 12, product: "Motor" }), tata = rate({ rate: 15, insurer: "Tata AIG" }), both = rate({ rate: 18, insurer: "tata aig", product: "motor" });
    const renewal = rate({ rate: 8, nature: "renewal" });
    expect(pickRate("payin", [any], policy(), "new")?.rate).toBe(10);
    expect(pickRate("payin", [any, motor], policy(), "new")?.rate).toBe(12);
    expect(pickRate("payin", [any, motor, tata], policy(), "new")?.rate).toBe(15);
    expect(pickRate("payin", [any, motor, tata, both], policy(), "new")?.rate).toBe(18);
    expect(pickRate("payin", [any, renewal], policy(), "renewal")?.rate).toBe(8);
    expect(pickRate("payin", [any, renewal], policy(), "new")?.rate).toBe(10);
    expect(pickRate("payin", [rate({ rate: 9, insurer: "HDFC Ergo" })], policy(), "new")).toBeNull();
  });

  it("a payout is the policy's own associate's", () => {
    const ravi = rate({ kind: "payout", party: "ravi agency", rate: 5 });
    expect(pickRate("payout", [ravi], policy(), "new")?.rate).toBe(5);
    expect(pickRate("payout", [{ ...ravi, party: "Someone Else" }], policy(), "new")).toBeNull();
    expect(pickRate("payout", [ravi], policy({ details: {} }), "new")).toBeNull();
    expect(RateBody.safeParse({ kind: "payout", rate: 5 }).success).toBe(false);
    expect(RateBody.safeParse({ kind: "payin", rate: 0 }).success).toBe(false);
    expect(RateBody.parse({ kind: "payin", rate: 5 })).toMatchObject({ onOd: false, dueDays: 30 });
  });

  it("the premium is one payment's net premium, or the premium less GST when none is recorded", () => {
    expect(premiumOf(policy())).toEqual({ net: 10000, od: 6000, assumed: false });
    expect(premiumOf(policy({ details: { gstAmount: 1800 } }))).toEqual({ net: 10000, od: 0, assumed: true });
    expect(premiumOf(policy({ details: null, annualPremium: "12000", premiumFrequency: "monthly" })).net).toBe(1000);
  });
});

describe("an insurer's statement", () => {
  it("finds the columns by their names, and never takes a rate or a premium for the amount", () => {
    expect(guessColumns(["Sr", "Policy Holder", "Policy No.", "Premium Amount", "Commission Rate %", "Net Commission Amount", "Policy Start Date", "Payment Date", "UTR No"]))
      .toEqual({ policy: "Policy No.", amount: "Net Commission Amount", date: "Payment Date", reference: "UTR No" });
    expect(guessColumns(["POLICY NUMBER", "BROKERAGE", "DATE"])).toEqual({ policy: "POLICY NUMBER", amount: "BROKERAGE", date: "DATE", reference: "" });
    expect(guessColumns(["Name", "Total"])).toEqual({ policy: "", amount: "", date: "", reference: "" });
  });

  it("reads amounts and policy numbers however they are written", () => {
    expect(["1,234.50", "₹ 1,234", "Rs. 500", "Rs.500", "INR 20", "(1,200)", "-300", "₹ -300", "-₹300", "750 Dr", "0.5", "abc", ""].map(parseAmount))
      .toEqual([1234.5, 1234, 500, 500, 20, -1200, -300, -300, -300, -750, 0.5, 0, 0]);
    expect(normPolicyNo("ab/12-34 5")).toBe("AB12345");
  });

  it("settles each pending payin once, the earliest first, and says why a line was left", () => {
    const line = (row: number, policyNumber: string, amount: number): StatementLine => ({ row, policyNumber, amount, date: null, reference: "" });
    const r = matchStatement(
      [line(2, "P-1", 900), line(3, "p 1", 1000), line(4, "P1", 500), line(5, "", 10), line(6, "P2", 0), line(7, "P3", -400), line(8, "P4", -50)],
      [{ id: "a", policyNumbers: ["P/1"], amount: 1000, holder: "A" }, { id: "b", policyNumbers: ["P1", "OLD1"], amount: 1000, holder: "A" },
        { id: "c", policyNumbers: ["P3"], amount: 700, holder: null }, { id: "d", policyNumbers: ["P3"], amount: -400, holder: null }, { id: "e", policyNumbers: ["P4"], amount: 50, holder: null }],
    );
    expect(r.matched.map((m) => [m.id, m.difference])).toEqual([["a", -100], ["b", 0], ["d", 0]]);
    expect(r.unmatched.map((u) => [u.line.row, u.why])).toEqual([[4, "No pending payin for this policy"], [5, "No policy number"], [6, "No amount"], [8, "No pending payin for this policy"]]);
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("a policy and its commission (behavioural)", () => {
  const ROLLBACK = new Error("rollback");
  let finish: () => void = () => {};
  let txDone: Promise<unknown> = Promise.resolve();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let tx: any;
  let svc: typeof import("@/lib/insurance/commission/service");
  let list: typeof import("@/lib/insurance/commission/list");
  let today = "";

  const T = randomUUID(), owner = randomUUID(), rm = randomUUID(), other = randomUUID(), client = randomUUID();
  const who = { tenantId: T, userId: rm };
  const as = (userId: string, roles: string[], permissions?: string[]) => ({ tenantId: T, userId, roles, permissions, email: "t@example.test", name: "T" }) as SessionUser;
  const OWNER = as(owner, ["owner"]);
  const seller = (id: string) => as(id, ["rm"], ["insurance.view", "insurance.write", "insurance.commission.view", "investor.view.assigned"]);

  const ins = async (table: string, row: Record<string, unknown>) => {
    const all: Record<string, unknown> = { id: randomUUID(), tenant_id: T, ...row };
    if (table === "tenants" || table === "packages") delete all.tenant_id;
    const keys = Object.keys(all);
    await tx.execute(sql`INSERT INTO ${sql.raw(table)} (${sql.raw(keys.join(", "))}) VALUES (${sql.join(keys.map((k) => sql`${all[k]}`), sql`, `)})`);
    return all.id as string;
  };
  const addPolicy = (o: Record<string, unknown> = {}, details: Record<string, unknown> = { basicPremium: 10000, associate: "Ravi Agency" }) => ins("insurance_policies", {
    investor_id: client, insurer: "Star Health", plan_name: "Family Optima", policy_type: "health", annual_premium: 11800, premium_frequency: "annual",
    policy_number: `P-${randomUUID().slice(0, 8)}`, status: "active", policy_start_date: today, sold_by_user_id: rm, details: JSON.stringify(details), ...o,
  });
  const of = async (policyId: string) => (await tx.execute(sql`
    SELECT id, kind, status, party, amount::float8 AS amount, rate::float8 AS rate, base_premium::float8 AS base, due_on::text AS due, term_start::text AS term, is_clawback, remarks
      FROM insurance_commissions WHERE policy_id = ${policyId}::uuid ORDER BY kind, created_at, is_clawback, term_start`)).rows as Array<Record<string, any>>;
  const setStatus = async (policyId: string, status: string) => {
    const [b] = (await tx.execute(sql`SELECT status, policy_number AS "policyNumber" FROM insurance_policies WHERE id = ${policyId}::uuid`)).rows;
    await tx.execute(sql`UPDATE insurance_policies SET status = ${status} WHERE id = ${policyId}::uuid`);
    await svc.policySaved(tx, who, policyId, b);
  };
  const fresh = async () => { await tx.execute(sql`DELETE FROM insurance_commissions WHERE tenant_id = ${T}::uuid`); };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    const { withSystem } = await import("@/db/client");
    svc = await import("@/lib/insurance/commission/service");
    list = await import("@/lib/insurance/commission/list");
    today = (await import("@/lib/dates/ist-input")).istToday();
    const parked = new Promise<void>((r) => { finish = r; });
    await new Promise<void>((ready, fail) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      txDone = withSystem(async (t: any) => { tx = t; ready(); await parked; throw ROLLBACK; }).catch((e) => { if (e !== ROLLBACK) fail(e); });
    });
    await ins("tenants", { id: T, legal_name: "Commission test", display_name: "Commission test", arn: `ARN-${T.slice(0, 8)}` });
    const pack = randomUUID();
    await ins("packages", { id: pack, key: `ct-${T.slice(0, 8)}`, name: "Commission test" });
    await ins("subscriptions", { package_id: pack, package_key: `ct-${T.slice(0, 8)}`, feature_flags_override: JSON.stringify({ insuranceCommissionFlow: true }) });
    for (const [id, roles] of [[owner, "{owner}"], [rm, "{rm}"], [other, "{rm}"]]) await ins("users", { id, name: "U", email: `${id}@example.test`, roles, status: "active" });
    await ins("investors", { id: client, name: "Asha Mehta", rm_id: rm, status: "active" });
    await ins("insurance_commission_rates", { kind: "payin", insurer: "Star Health", rate: 15, due_days: 45 });
    await ins("insurance_commission_rates", { kind: "payin", insurer: "Star Health", nature: "renewal", rate: 10 });
    await ins("insurance_commission_rates", { kind: "payout", party: "Ravi Agency", rate: 5 });
  }, 60_000);
  afterAll(async () => { finish(); await txDone; });

  it("makes the payin and the associate's payout when a policy is issued, once", async () => {
    const id = await addPolicy();
    await svc.policySaved(tx, who, id, null);
    await svc.policySaved(tx, who, id, null);
    const [payin, payout, ...more] = await of(id);
    expect(more).toEqual([]);
    const { addDays } = await import("@/lib/insurance/commission/core");
    expect(payin).toMatchObject({ kind: "payin", status: "pending", party: "Star Health", base: 10000, rate: 15, amount: 1500, due: addDays(today, 45) });
    expect(payout).toMatchObject({ kind: "payout", party: "Ravi Agency", amount: 500 });
  });

  it("waits for the policy to be issued, and leaves out one not placed with us, an old one, and one entered by hand", async () => {
    const proposed = await addPolicy({ status: "proposed", policy_number: null });
    await svc.policySaved(tx, who, proposed, null);
    expect(await of(proposed)).toHaveLength(0);
    await tx.execute(sql`UPDATE insurance_policies SET status = 'active', policy_number = 'P-NEW' WHERE id = ${proposed}::uuid`);
    await svc.policySaved(tx, who, proposed, { status: "proposed", policyNumber: null });
    expect(await of(proposed)).toHaveLength(2);

    const elsewhere = await addPolicy({}, { basicPremium: 10000, withUs: "No" });
    const old = await addPolicy({ policy_start_date: "2024-01-01" });
    for (const id of [elsewhere, old]) { await svc.policySaved(tx, who, id, null); expect(await of(id)).toHaveLength(0); }

    const byHand = await addPolicy({}, { basicPremium: 10000 });
    await ins("insurance_commissions", { kind: "payin", policy_id: byHand, amount: 999 });
    await svc.policySaved(tx, who, byHand, null);
    expect((await of(byHand)).map((c) => c.amount)).toEqual([999]);
  });

  it("makes what was missing when a rate or an associate comes later, but not what someone deleted", async () => {
    const id = await addPolicy({ insurer: "Late Insurer" }, { basicPremium: 10000 }), issued = { status: "active", policyNumber: "x" };
    await svc.policySaved(tx, who, id, null);
    expect(await of(id)).toHaveLength(0);
    await ins("insurance_commission_rates", { kind: "payin", insurer: "Late Insurer", rate: 12 });
    await tx.execute(sql`UPDATE insurance_policies SET details = details || '{"associate":"Ravi Agency"}' WHERE id = ${id}::uuid`);
    for (let i = 0; i < 2; i++) await svc.policySaved(tx, who, id, issued);
    expect((await of(id)).map((c) => [c.kind, c.amount])).toEqual([["payin", 1200], ["payout", 500]]);
    await tx.execute(sql`DELETE FROM insurance_commissions WHERE policy_id = ${id}::uuid`);
    await tx.execute(sql`INSERT INTO audit_log (tenant_id, action, entity_type, before) VALUES (${T}::uuid, 'insurance_commission.delete', 'insurance_commission', ${JSON.stringify({ kind: "payin", policyId: id })}::jsonb)`);
    await svc.policySaved(tx, who, id, issued);
    expect((await of(id)).map((c) => c.kind)).toEqual(["payout"]);
  });

  it("a rate on the OD premium uses the OD of the insurer's quote, and says when there is none", async () => {
    const { quotedPremium } = await import("@/lib/insurance/rfq/settle");
    await ins("insurance_commission_rates", { kind: "payin", insurer: "Motor Co", rate: 20, on_od: true });
    const o = await ins("client_opportunities", { investor_id: client, product: "general_insurance", pipeline: "insurance", status: "open", owner_id: rm });
    const rfq = await ins("insurance_rfqs", { opportunity_id: o, rfq_no: `R-${randomUUID().slice(0, 6)}`, policy_type: "motor", nature: "new" });
    await ins("insurance_rfq_quotes", { rfq_id: rfq, insurer: "Motor Co", status: "quoted", net_premium: 10000, gst: 1800, premium: 11800, terms: JSON.stringify({ od: "6,000", tp: "4000" }) });
    const quoted = await quotedPremium(tx, T, rfq, "motor co", 11800);
    expect(quoted).toEqual({ basicPremium: 10000, gstAmount: 1800, odPremium: 6000, tpPremium: 4000 });
    const made = async (details: Record<string, unknown>) => { const id = await addPolicy({ insurer: "Motor Co", policy_type: "motor" }, details); await svc.policySaved(tx, who, id, null); return (await of(id))[0]; };
    expect((await made(quoted)).amount).toBe(1200);
    const none = await made({ basicPremium: 10000 });
    expect([none.amount, none.remarks]).toEqual([2000, expect.stringContaining("OD premium")]);
  });

  it("makes one per renewal at the renewal rate, and first-year instalments at the first-year rate", async () => {
    const id = await addPolicy({ policy_start_date: "2025-12-31", next_premium_due_date: "2026-12-31" }, { basicPremium: 8000 });
    const before = { status: "active", policyNumber: "x", nextPremiumDueDate: "2026-12-31" };
    await svc.policyRenewed(tx, who, id, before);
    await svc.policyRenewed(tx, who, id, before);
    await svc.policyRenewed(tx, who, id, { ...before, nextPremiumDueDate: "2027-12-31" });
    expect((await of(id)).map((c) => [c.rate, c.amount, c.term])).toEqual([[10, 800, "2026-12-31"], [10, 800, "2027-12-31"]]);
    const monthly = await addPolicy({ premium_frequency: "monthly" }, { basicPremium: 1000 });
    await svc.policyRenewed(tx, who, monthly, { ...before, nextPremiumDueDate: today });
    expect((await of(monthly)).map((c) => c.rate)).toEqual([15]);
  });

  it("a renewal through an RFQ makes its commission on the insurer's net premium, on a new policy or the same number", async () => {
    const { recordJourneyPolicy } = await import("@/lib/opportunities/insurance-steps");
    const { clientOpportunities } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const due = "2026-12-31";
    const renew = async (newNumber: string | null) => {
      const old = await addPolicy({ policy_start_date: "2025-12-31", next_premium_due_date: due, policy_number: `OLD-${randomUUID().slice(0, 6)}` }, { basicPremium: 7000 });
      const [{ policy_number }] = (await tx.execute(sql`SELECT policy_number FROM insurance_policies WHERE id = ${old}::uuid`)).rows;
      const o = await ins("client_opportunities", { investor_id: client, product: "health_insurance", pipeline: "insurance", status: "open", owner_id: rm });
      const rfq = await ins("insurance_rfqs", { opportunity_id: o, rfq_no: `R-${randomUUID().slice(0, 6)}`, policy_type: "health", nature: "renewal", renewal_of: old, renewal_due_on: due });
      await ins("insurance_rfq_quotes", { rfq_id: rfq, insurer: "star health", status: "quoted", net_premium: 9000, gst: 1620, premium: 10620 });
      const [x] = await tx.select().from(clientOpportunities).where(eq(clientOpportunities.id, o));
      const made = await recordJourneyPolicy(tx, { tenantId: T, userId: rm } as never, x, { policyNo: newNumber ?? policy_number, insurer: "Star Health", policyType: "health", premium: 10620, startOn: today, renewalOn: "2027-12-31" });
      return { old, made };
    };
    const fresh = await renew(`NEW-${randomUUID().slice(0, 6)}`);
    expect([await of(fresh.old), (await of(fresh.made.id)).map((c) => [c.base, c.rate, c.amount])]).toEqual([[], [[9000, 10, 900]]]);
    const same = await renew(null);
    expect(same.made).toEqual({ id: same.old, created: false });
    expect((await of(same.old)).map((c) => [c.base, c.rate, c.amount, c.term])).toEqual([[9000, 10, 900, due]]);
  });

  it("a cancelled policy cancels what is pending and claws back what was received; bringing it back undoes both", async () => {
    const id = await addPolicy();
    await svc.policySaved(tx, who, id, null);
    await tx.execute(sql`UPDATE insurance_commissions SET status = 'received', received_amount = 1400, settled_on = ${today}::date WHERE policy_id = ${id}::uuid AND kind = 'payin'`);
    await setStatus(id, "cancelled");
    expect((await of(id)).map((c) => [c.kind, c.status, c.amount])).toEqual([["payin", "received", 1500], ["payin", "pending", -1400], ["payout", "cancelled", 500]]);
    await setStatus(id, "active");
    const back = await of(id);
    expect(back.map((c) => [c.kind, c.status])).toEqual([["payin", "received"], ["payin", "cancelled"], ["payout", "pending"]]);
    expect(back[2].remarks).not.toContain("cancelled");
  });

  it("does nothing by itself once the firm no longer has the feature", async () => {
    const flag = (on: boolean) => tx.execute(sql`UPDATE subscriptions SET feature_flags_override = ${JSON.stringify({ insuranceCommissionFlow: on })}::jsonb WHERE tenant_id = ${T}::uuid`);
    const id = await addPolicy();
    await flag(false);
    await svc.policySaved(tx, who, id, null);
    await svc.policyRenewed(tx, who, id, { status: "active", policyNumber: "x", nextPremiumDueDate: today });
    await ins("insurance_commissions", { kind: "payin", policy_id: id, amount: 1, due_on: "2026-01-01" });
    expect([(await of(id)).length, await svc.alertOverdue(tx, T)]).toEqual([1, 0]);
    await flag(true);
  });

  it("shows a seller only their own, adds up the tiles and the report, and searches", async () => {
    await fresh();
    const mine = await addPolicy(), theirs = await addPolicy({ sold_by_user_id: other, investor_id: await ins("investors", { name: "Vikram Rao", rm_id: other, status: "active" }) });
    for (const p of [mine, theirs]) {
      await ins("insurance_commissions", { kind: "payin", policy_id: p, insurer: "Star Health", party: "Star Health", amount: 1000, due_on: "2026-01-01" });
      await ins("insurance_commissions", { kind: "payin", policy_id: p, party: "Star Health", amount: 1000, status: "received", received_amount: 900, settled_on: today });
      await ins("insurance_commissions", { kind: "payout", policy_id: p, party: "Ravi Agency", amount: 200, status: "paid", received_amount: 200, settled_on: today });
      await ins("insurance_commissions", { kind: "payout", policy_id: p, party: "Ravi Agency", amount: 300, status: "cancelled" });
    }
    const firm = await list.loadCommissions(tx, OWNER, {}, 1, 50), own = await list.loadCommissions(tx, seller(rm), {}, 1, 50);
    expect(firm.totals).toEqual({ payinDue: 2000, payinReceived: 1800, payoutDue: 0, payoutPaid: 400, difference: -200, overdue: 2 });
    expect([firm.sum.n, own.sum.n, own.totals.payinDue]).toEqual([8, 4, 1000]);
    // A tile's own choice narrows the rows, not the tiles.
    const late = await list.loadCommissions(tx, OWNER, { status: "overdue" }, 1, 50);
    expect([late.rows.length, late.totals.payoutPaid]).toEqual([2, 400]);
    const count = async (sp: Record<string, string>) => (await list.loadCommissions(tx, OWNER, sp, 1, 50)).sum.n;
    expect([await count({ q: "vikram" }), await count({ q: "ravi" }), await count({ q: "100%" }), await count({ segment: "life" }), await count({ line: "personal" }), await count({ insurer: "star health" }), await count({ due_to: "2026-01-31" })])
      .toEqual([4, 4, 0, 0, 8, 8, 2]);
    const [star] = await list.commissionReport(tx, OWNER, {}, "insurer");
    expect(star).toMatchObject({ label: "Star Health", entries: 8, payin: 4000, payinReceived: 1800, payinOutstanding: 2000, payout: 400, payoutPaid: 400, net: 3600, overdue: 2 });
    for (const by of Object.keys(list.REPORT_BY) as Array<keyof typeof list.REPORT_BY>) {
      const rows = await list.commissionReport(tx, OWNER, {}, by);
      expect([by, rows.reduce((a, r) => a + r.entries, 0)]).toEqual([by, 8]);
    }
    expect(await svc.loadCommission(tx, seller(rm), (await of(theirs))[0].id)).toBeNull();
    expect(await svc.loadCommission(tx, seller(other), (await of(theirs))[0].id)).not.toBeNull();
    expect((await list.searchPolicies(tx, seller(rm), { q: "star" })).some((p) => p.id === theirs)).toBe(false);
    expect((await list.searchPolicies(tx, OWNER, { id: theirs }))[0]).toMatchObject({ holder: "Vikram Rao", netPremium: 10000, associate: "Ravi Agency" });
    expect((await list.loadNames(tx, T)).associates).toEqual(["Ravi Agency"]);
  });

  it("exports the rows of the screen, for whoever sees commission", async () => {
    const { EXPORT_MODULES } = await import("@/lib/export/registry");
    const { selectExportRows } = await import("@/lib/export/run");
    const mod = EXPORT_MODULES["insurance-commissions"];
    const rows = await selectExportRows(tx, seller(rm), mod, mod.columns, new URLSearchParams("kind=payin&status=received"));
    expect(rows).toHaveLength(1);
    expect(Object.values(rows[0])).toEqual(expect.arrayContaining(["Payin", "Asha Mehta", "Received", "Health"]));
    expect(mod.canView(as(rm, ["rm"], ["insurance.view"]))).toBe(false);
  });

  it("alerts once for each overdue commission: its maker and the owner", async () => {
    await fresh();
    const p = await addPolicy();
    await ins("insurance_commissions", { kind: "payin", policy_id: p, party: "Star Health", amount: 1000, due_on: "2026-01-01", created_by: rm });
    await ins("insurance_commissions", { kind: "payout", policy_id: p, party: "Ravi Agency", amount: 200, due_on: "2026-01-01", created_by: other });
    await ins("insurance_commissions", { kind: "payin", policy_id: p, amount: 5, due_on: "2099-01-01", created_by: rm });
    expect(await svc.alertOverdue(tx, T)).toBe(2);
    expect(await svc.alertOverdue(tx, T)).toBe(0);
    const bells = (await tx.execute(sql`SELECT user_id, title, body FROM notifications WHERE tenant_id = ${T}::uuid AND kind = 'insurance.commission_overdue'`)).rows as Array<{ user_id: string; title: string; body: string }>;
    const to = (id: string) => bells.filter((b) => b.user_id === id).map((b) => b.title);
    expect([to(owner), to(rm), to(other)]).toEqual([["2 commissions are overdue"], ["Commission not yet received"], ["Commission payout overdue"]]);
    expect(bells.find((b) => b.user_id === owner)?.body).toBe("Payin ₹1,000 (1) · Payout ₹200 (1)");
  });
});
