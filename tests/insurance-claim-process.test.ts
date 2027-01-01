/** The claim process (flag "insuranceClaimProcess"): its rules, and what each step does to the claim, on a database. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import {
  type Action, type Actor, addHours, applyAction, billFlag, ClaimError, type ClaimFacts, clockOf, DEFAULT_TIMES, dueTone, emailList, gap, insurerKey, isHealthClaim, istNow, mailDraft, type Process,
  readProcess, type Route, seed, STEPS, timesFor, withFields,
} from "@/lib/insurance/claim-process/core";
import { ageFactor, cleanFields, estimate, fieldsOf, formOf } from "@/lib/insurance/claim-process/fields";

const flags = vi.hoisted(() => ({ on: true }));
const mails = vi.hoisted(() => [] as Array<Record<string, any>>);
vi.mock("@/lib/auth/license", async (load) => ({
  ...(await load<typeof import("@/lib/auth/license")>()),
  loadTenantLicense: async () => ({ featureFlags: flags.on ? { insuranceClaimProcess: true } : {} }),
}));
vi.mock("@/lib/comms/sender", async (load) => ({ ...(await load<typeof import("@/lib/comms/sender")>()), resolveEmailSender: async () => ({ apiKey: "test", source: "resend" }) }));
vi.mock("@/lib/comms/adapters/resend", () => ({ emailAdapter: { send: async (m: Record<string, any>) => { if (String(m.recipient).startsWith("bad")) throw new Error("refused"); mails.push(m); return { externalId: "m" }; } } }));

const NOW = "2026-12-31 12:00";
const claim = (o: Partial<ClaimFacts> = {}): ClaimFacts => ({
  status: "claim_intimated", claimMode: null, admissionDate: null, intimationDate: null, submissionDate: null, settlementDate: null, claimedAmount: 0, settledAmount: 0, submittedMode: null, details: {}, ...o,
});
const actor = (o: Partial<Actor> = {}): Actor => ({ name: "Asha", canCheck: false, needCheck: true, now: NOW, id: () => `i${++n}`, ...o });
let n = 0;
/** Runs actions one after the other, as the claim page does. */
function play(route: Route | null, c: ClaimFacts, actions: Action[], me = actor()) {
  let p: Process = readProcess(null), r = route;
  for (const a of actions) { const out = applyAction(r, c, p, a, me); r = out.route; p = out.process; c = withFields(c, out.set); }
  return { route: r!, c, p };
}
const refuses = (f: () => unknown) => { try { f(); } catch (e) { return e instanceof ClaimError ? e.message : String(e); } return null; };

describe("whose turn it is", () => {
  it("gives the insurer hours on a cashless claim and days on a claim file", () => {
    const cash = play("cashless", claim(), [{ do: "step", key: "docs_sent", at: "2026-12-31 11:00" }]);
    expect(clockOf("cashless", cash.c, cash.p, DEFAULT_TIMES)).toEqual({ waiting: "insurer", kind: "preauth", since: "2026-12-31 11:00", due: "2026-12-31 13:00" });
    const out = applyAction("cashless", cash.c, cash.p, { do: "step", key: "discharge_sent", at: "2026-12-31 11:30" }, actor());
    expect(clockOf("cashless", cash.c, out.process, DEFAULT_TIMES)).toMatchObject({ kind: "discharge", due: "2026-12-31 14:30" });
    const file = play("reimbursement", claim(), [{ do: "step", key: "checked" }, { do: "step", key: "file_sent", at: "2026-12-20 10:00", via: "Hard copy" }], actor({ canCheck: true }));
    expect(clockOf("reimbursement", file.c, file.p, timesFor({}, { reimbDays: 10 }))).toMatchObject({ waiting: "insurer", kind: "reimb", due: "2026-12-30 10:00" });
  });
  it("counts the intimation from the admission, or to the end of the next day when the time is not known", () => {
    const at = (details: object) => clockOf("reimbursement", claim({ admissionDate: "2026-12-30", details: details as Record<string, unknown> }), readProcess(null), DEFAULT_TIMES).due;
    expect([at({ admissionTime: "15:30" }), at({})]).toEqual(["2026-12-31 15:30", "2026-12-31 23:59"]);
  });
  it("stops on an open query and starts again from the answer", () => {
    const sent = play("cashless", claim(), [{ do: "step", key: "docs_sent", at: "2026-12-31 08:00" }, { do: "query_add", at: "2026-12-31 09:00", documents: "Reports" }]);
    expect(clockOf("cashless", sent.c, sent.p, DEFAULT_TIMES)).toMatchObject({ waiting: "client", kind: "query", due: "" });
    const back = applyAction("cashless", sent.c, sent.p, { do: "query_reply", id: sent.p.queries[0].id, at: "2026-12-31 10:30" }, actor());
    expect(clockOf("cashless", sent.c, back.process, DEFAULT_TIMES).due).toBe("2026-12-31 12:30");
  });
  it("is nobody's once the claim is closed", () => {
    for (const status of ["settled_fully", "rejected", "withdrawn"] as const) expect(clockOf("cashless", claim({ status }), readProcess(null), DEFAULT_TIMES).waiting).toBe("");
  });
  it("says how long is left, and what is late", () => {
    expect([gap("2026-12-31 15:20", NOW), gap("2026-12-31 11:15", NOW), gap("2026-12-28 12:00", NOW)]).toEqual(["in 3 h 20 min", "45 min late", "3 days late"]);
    expect([dueTone(addHours(NOW, 5), "reimb", NOW), dueTone(addHours(NOW, 1), "preauth", NOW), dueTone(NOW, "preauth", NOW)]).toEqual(["soon", "ok", "late"]);
  });
});

describe("a step", () => {
  it("moves the claim on, and undoing it puts the claim back", () => {
    const before = claim({ claimedAmount: 100000 });
    const done = play("cashless", before, [{ do: "step", key: "docs_sent" }, { do: "step", key: "settled", amount: 80000 }]);
    expect(done.c).toMatchObject({ status: "settled_partially", settledAmount: 80000, settlementDate: "2026-12-31", submissionDate: "2026-12-31", details: { recentStatus: "Settled" } });
    const undone = applyAction("cashless", done.c, done.p, { do: "unstep", key: "settled" }, actor());
    expect(withFields(done.c, undone.set)).toMatchObject({ status: "under_process", settledAmount: 0, settlementDate: null, details: {} });
  });
  it("leaves alone what somebody changed since", () => {
    const done = play("cashless", claim(), [{ do: "step", key: "preauth_approved", amount: 50000 }]);
    const edited = withFields(done.c, { "details.approvedAmount": 60000 });
    expect(withFields(edited, applyAction("cashless", edited, done.p, { do: "unstep", key: "preauth_approved" }, actor()).set).details.approvedAmount).toBe(60000);
  });
  it("never moves a claim backwards", () => {
    expect(play("reimbursement", claim({ status: "under_process" }), [{ do: "step", key: "form_sent" }]).c.status).toBe("under_process");
  });
  it("needs the check before the file goes, by someone who may check", () => {
    const send: Action = { do: "step", key: "file_sent", via: "Online portal" }, tick: Action = { do: "step", key: "checked" };
    expect(refuses(() => play("reimbursement", claim(), [send]))).toMatch(/checked before/);
    expect(refuses(() => play("reimbursement", claim(), [tick]))).toMatch(/not on the list/);
    expect(play("reimbursement", claim(), [tick, send], actor({ canCheck: true })).c.submittedMode).toBe("online");
    expect(play("reimbursement", claim(), [send], actor({ needCheck: false })).p.steps.file_sent.via).toBe("Online portal");
  });
  it("refuses a future time, a missing amount and a second tick", () => {
    expect(refuses(() => play("cashless", claim(), [{ do: "step", key: "docs_sent", at: "2027-01-01 10:00" }]))).toMatch(/future/);
    expect(refuses(() => play("cashless", claim(), [{ do: "step", key: "settled" }]))).toMatch(/settled amount/);
    expect(refuses(() => play("cashless", claim(), [{ do: "step", key: "admitted" }, { do: "step", key: "admitted" }]))).toMatch(/already done/);
  });
  it("starts a claim already under way with what its dates say", () => {
    const p = seed("reimbursement", claim({ status: "settled_fully", intimationDate: "2026-12-01", settlementDate: "2026-12-20", settledAmount: 900, details: { intimationNo: "I1", fileReceivedOn: "2026-12-05" } }), readProcess(null));
    expect(Object.keys(p.steps).sort()).toEqual(["approved", "file_received", "intimated", "settled"]);
    expect(p.steps.settled).toMatchObject({ amount: 900, fromClaim: true });
  });
  it("has a label and a place for every key it names", () => {
    for (const steps of Object.values(STEPS)) expect(new Set(steps.map((s) => s.key)).size).toBe(steps.length);
  });
});

describe("queries, bills and rejection", () => {
  it("shows the claim as in query until the last one is answered", () => {
    const two = play("cashless", claim({ status: "under_process" }), [{ do: "query_add", details: "A" }, { do: "query_add", documents: "B" }]);
    expect(two.c).toMatchObject({ status: "query", details: { pendingDocuments: "B" } });
    const one = applyAction("cashless", two.c, two.p, { do: "query_reply", id: two.p.queries[0].id }, actor());
    expect(one.set).toEqual({});
    expect(withFields(two.c, applyAction("cashless", two.c, one.process, { do: "query_reply", id: two.p.queries[1].id }, actor()).set)).toMatchObject({ status: "query_replied", details: {} });
  });
  it("marks a bill outside the days a pre / post claim allows", () => {
    const f = (d: string) => billFlag("pre_post", d, "2026-10-10", "2026-10-15", DEFAULT_TIMES);
    expect([f("2026-08-10"), f("2026-08-11"), f("2026-10-12"), f("2026-10-20"), f("2027-01-14")]).toEqual(["More than 60 days before admission", "", "During the hospital stay: belongs to the main claim", "", "More than 90 days after discharge"]);
    expect(billFlag("reimbursement", "2020-01-01", "2026-10-10", null, DEFAULT_TIMES)).toBe("");
  });
  it("totals the bills into the claimed amount only when asked", () => {
    const bills = [{ date: "2026-12-01", amount: 100.105 }, { from: "Lab", amount: 50 }, {}];
    expect(play("reimbursement", claim(), [{ do: "bills", bills }])).toMatchObject({ c: { claimedAmount: 0 }, p: { bills: [{ type: "Other" }, { from: "Lab" }] } });
    expect(play("reimbursement", claim(), [{ do: "bills", bills, useTotal: true }]).c.claimedAmount).toBeCloseTo(150.1, 1);
  });
  it("needs a reason to be rejected", () => {
    expect(refuses(() => play("cashless", claim(), [{ do: "reject", note: " " }]))).toMatch(/why/);
    expect(play("cashless", claim(), [{ do: "reject", note: "Waiting period" }]).c.status).toBe("rejected");
  });
});

describe("the claim's kind and its own figures", () => {
  it("is read from the policy, else from the claim", () => {
    const kind = (policyType: string | null, details = {}, health = false) => formOf({ policyType, details, health });
    expect([kind("health", {}, true), kind("motor"), kind("workmen_comp"), kind("marine"), kind(null, { vehicleNo: "GJ1" }), kind("motor", { claimForm: "liability" })]).toEqual(["health", "motor", "wc", "marine", "motor", "liability"]);
    expect([isHealthClaim({ policyType: "health", claimMode: null, details: null }), isHealthClaim({ policyType: "motor", claimMode: null, details: null }), isHealthClaim({ policyType: null, claimMode: null, details: { productName: "Marine" } })]).toEqual([true, false, false]);
  });
  it("works out what the Employees' Compensation Act gives", () => {
    expect([ageFactor(16), ageFactor(30), ageFactor(65), ageFactor(27.5)]).toEqual([228.54, 207.98, 78.15, (216.91 + 207.98) / 2]);
    const wc = (o: object) => estimate("wc", { monthlyWages: 20000, age: 30, disabilityType: "Death", ...o })?.amount;
    expect([wc({}), wc({ disabilityType: "Permanent total" }), wc({ disabilityType: "Permanent partial", lossPct: 50 }), wc({ monthlyWages: 1000 }), wc({ medicalExpenses: 500, disabilityType: "Temporary total" })])
      .toEqual([1559850, 1871820, 935910, 120000, 4250]);
    expect(estimate("wc", { monthlyWages: 20000, disabilityType: "Death" })).toBeNull();
  });
  it("works out accident, life and property claims", () => {
    expect(estimate("pa", { sumInsured: 1000000, disabilityType: "Temporary total", weeks: 200 })?.amount).toBe(500000);
    expect(estimate("life", { sumInsured: 100, deathCause: "Accidental", adbRider: "Yes" })?.amount).toBe(200);
    expect([estimate("property", { estimatedLoss: 100, salvageValue: 30 })?.amount, estimate("property", { estimatedLoss: 100, assessedAmount: 60 })?.amount, estimate("motor", {})]).toEqual([70, 60, null]);
  });
  it("keeps only fields it knows, and says which one is wrong", () => {
    expect(cleanFields({ hospitalName: " Civil ", wcaId: "9", approvedAmount: "500", doctorName: "" })).toEqual({ set: { hospitalName: "Civil", approvedAmount: 500, doctorName: null } });
    expect(cleanFields({ surveyDate: "31/12/2026" })).toEqual({ error: "Check survey date." });
    expect(cleanFields({ admissionTime: "25:00" })).toHaveProperty("error");
    for (const f of ["health", "motor", "wc", "pa", "life", "property", "marine", "liability", "other"] as const) expect(new Set(fieldsOf(f).map((x) => x.key)).size).toBe(fieldsOf(f).length);
  });
});

describe("insurers and mails", () => {
  it("knows one insurer by its many spellings", () => {
    expect(insurerKey("Star Health and Allied Insurance Co. Ltd.")).toBe(insurerKey("STAR HEALTH AND ALLIED INSURANCE COMPANY LIMITED"));
    expect(insurerKey("HDFC ERGO General Insurance")).not.toBe(insurerKey("ICICI Lombard General Insurance"));
    expect([emailList("a@x.in, b@y.in"), emailList("a@x.in, no"), emailList("")]).toEqual([["a@x.in", "b@y.in"], null, []]);
  });
  it("leaves a blank for what is not known, so it cannot go out unread", () => {
    const o = { client: "Asha", insurer: "Star", policyNo: "P1", admissionDate: "2026-12-30", details: {}, formName: null, sender: "Ravi", firm: "Firm" };
    expect(mailDraft("intimation", o)).toMatchObject({ missing: true });
    const full = { patientName: "Asha", hospitalName: "Civil", hospitalAddress: "Road", hospitalPhone: "1", hospitalEmail: "h@x.in", expectedDischarge: "2027-01-02", diagnosis: "Fever" };
    expect(mailDraft("intimation", { ...o, details: full })).toMatchObject({ missing: false, subject: "Claim intimation: policy P1, Asha" });
    expect(mailDraft("query", { ...o, query: { id: "1", at: NOW, details: "Send these", documents: "PAN\nReports", by: "" } }).body).toContain("• PAN\n• Reports");
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("the claim process on a database", () => {
  const T = crypto.randomUUID(), OWNER = crypto.randomUUID(), RM = crypto.randomUUID(), OTHER = crypto.randomUUID(), CLIENT = crypto.randomUUID(), POLICY = crypto.randomUUID(), CLAIM = crypto.randomUUID(), LOOSE = crypto.randomUUID();
  const session = (id: string, role: string) => ({ userId: id, tenantId: T, branchId: null, roles: [role], email: `${id}@x.test`, name: role, permissions: role === "owner" ? undefined : ["insurance.claims.view", "insurance.claims.write", "investor.view.assigned"] }) as unknown as SessionUser;
  const owner = session(OWNER, "owner"), rm = session(RM, "rm");
  let db: typeof import("@/db/client"), svc: typeof import("@/lib/insurance/claim-process/service"), scan: typeof import("@/lib/insurance/claim-process/scan");
  const as = <R>(s: SessionUser, fn: (tx: any) => Promise<R>) => db.withTenant(T, fn, { userId: s.userId, branchId: undefined, roles: s.roles });
  const rows = async (q: ReturnType<typeof sql>) => (await as(owner, (tx) => tx.execute(q)) as { rows: Array<Record<string, any>> }).rows;
  const claimRow = async (id = CLAIM) => (await rows(sql`SELECT claim_status, claim_mode, settled_amount::float AS settled, claimed_amount::float AS claimed, settlement_date::text, details FROM insurance_claims WHERE id = ${id}::uuid`))[0];
  const act = (s: SessionUser, a: Action, id = CLAIM) => as(s, (tx) => svc.act(tx, s, id, a));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB; process.env.APP_DATABASE_URL = TEST_DB;
    db = await import("@/db/client"); svc = await import("@/lib/insurance/claim-process/service"); scan = await import("@/lib/insurance/claim-process/scan");
    await as(owner, async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      await tx.execute(sql`INSERT INTO tenants (id, display_name, legal_name) VALUES (${T}::uuid, 'Claims test', 'Claims test')`);
      for (const [id, role] of [[OWNER, "owner"], [RM, "rm"], [OTHER, "rm"]]) await tx.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${T}::uuid, ${`${id}@x.test`}, ${role}, ARRAY[${role}]::text[], 'active')`);
      await tx.execute(sql`INSERT INTO investors (id, tenant_id, name, rm_id, email) VALUES (${CLIENT}::uuid, ${T}::uuid, 'Asha', ${RM}::uuid, 'asha@x.test')`);
      await tx.execute(sql`INSERT INTO insurance_policies (id, tenant_id, investor_id, policy_number, insurer, plan_name, policy_type, annual_premium, status) VALUES (${POLICY}::uuid, ${T}::uuid, ${CLIENT}::uuid, 'H1', 'Star Health Insurance Co. Ltd.', 'Plan', 'health', 100, 'active')`);
      await tx.execute(sql`INSERT INTO insurance_claims (id, tenant_id, policy_id, investor_id, proposer_name, policy_number, claim_status, claimed_amount, settled_amount, rm_id, details) VALUES
        (${CLAIM}::uuid, ${T}::uuid, ${POLICY}::uuid, ${CLIENT}::uuid, 'Asha', 'H1', 'claim_intimated', 1000, 0, ${RM}::uuid, '{"wcaId": "77"}'::jsonb),
        (${LOOSE}::uuid, ${T}::uuid, NULL, NULL, 'No policy', NULL, 'claim_intimated', 0, 0, ${RM}::uuid, '{}'::jsonb)`);
    });
  }, 90_000);
  afterAll(async () => {
    await as(owner, async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      for (const t of ["insurance_claim_process", "insurance_claim_settings", "insurance_claim_insurers", "insurance_claims", "insurance_policies", "notifications", "communications", "events_outbox", "investors"]) await tx.execute(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${T}::uuid`);
    });
  });
  beforeEach(() => { flags.on = true; mails.length = 0; });

  it("opens without a policy, and only for who may see the claim", async () => {
    expect(await as(rm, (tx) => svc.loadClaimProcess(tx, rm, LOOSE))).toMatchObject({ route: null, health: true, form: "health" });
    expect((await act(rm, { do: "route", route: "cashless" }, LOOSE)).route).toBe("cashless");
    const other = session(OTHER, "rm");
    await expect(as(other, (tx) => svc.loadClaimProcess(tx, other, CLAIM))).rejects.toMatchObject({ status: 404 });
  });

  it("keeps the claim, its policy and the dashboard's history in step", async () => {
    await act(rm, { do: "route", route: "reimbursement" });
    await expect(act(rm, { do: "step", key: "file_sent", via: "Hard copy" })).rejects.toThrow(/checked/);
    await as(owner, (tx) => svc.saveSettings(tx, owner, { times: { reimbDays: "10", junk: 4 }, needCheck: true, checkers: [RM, crypto.randomUUID()] }));
    expect(await as(owner, (tx) => svc.loadSettings(tx, T))).toMatchObject({ times: { reimbDays: 10 }, checkers: [RM] });
    await act(rm, { do: "step", key: "checked" });
    const sent = await act(rm, { do: "step", key: "file_sent", via: "Hard copy" });
    expect(sent.clock).toMatchObject({ waiting: "insurer", kind: "reimb", due: addHours(sent.clock.since, 240) });
    expect(sent.process.log[0].text).toMatch(/^File sent to the insurer/);
    await act(rm, { do: "step", key: "settled", amount: 800 });
    expect(await claimRow()).toMatchObject({ claim_status: "settled_partially", claim_mode: "reimbursement", settled: 800, details: { wcaId: "77", recentStatus: "Settled" } });
    expect((await rows(sql`SELECT status FROM insurance_policies WHERE id = ${POLICY}::uuid`))[0].status).toBe("claim_settled");
    const moves = await rows(sql`SELECT before->>'claimStatus' AS a, after->>'claimStatus' AS b FROM audit_log WHERE tenant_id = ${T}::uuid AND entity_id = ${CLAIM}::uuid AND after ? 'claimStatus' ORDER BY id`);
    expect(moves.map((m) => `${m.a}>${m.b}`).sort()).toEqual(["claim_intimated>under_process", "under_process>settled_partially"]);
    expect((await act(rm, { do: "unstep", key: "settled" })).claim).toMatchObject({ status: "under_process", settledAmount: 0 });
    expect(await claimRow()).toMatchObject({ claim_status: "under_process", settled: 0, settlement_date: null });
  });

  it("saves only the details that were posted", async () => {
    const save = (f: Record<string, unknown>, adm?: string | null) => as(rm, (tx) => svc.saveDetails(tx, rm, CLAIM, f, adm));
    await save({ hospitalName: "Civil", claimForm: "health" }, "2026-12-20");
    const v = await save({ patientName: "Asha" });
    expect(v.claim).toMatchObject({ admissionDate: "2026-12-20", details: { hospitalName: "Civil", patientName: "Asha", wcaId: "77" } });
    await expect(save({ dischargeDate: "2026-12-19" })).rejects.toThrow(/before the admission/);
  });

  it("brings claims from a sheet once each, and moves or deletes several at a time", async () => {
    const { importClaims } = await import("@/lib/insurance/claim-process/import"), bulk = await import("@/lib/insurance/claim-process/bulk");
    const map = { Name: "client_name", Policy: "policy_no", No: "claim_no", Status: "status", Amount: "claim_amount", Paid: "settlement_amount", On: "settlement_date" };
    const sheet = [
      { Name: "Sheet One", Policy: "h1 ", No: "S-1", Status: "Pending", Amount: "1,000" },
      { Name: "Sheet Two", No: "S-2", Status: "Settled", Amount: "500", Paid: "400", On: "05/12/2026" },
      { Name: "Sheet Three", No: "S-3", Status: "Settled", Amount: "500" },
      { Name: "", No: "S-4" },
    ];
    const first = await as(owner, (tx) => importClaims(tx, owner, sheet, map));
    expect(first).toMatchObject({ inserted: 2, skipped: 0, errors: [{ rowIndex: 4 }, { rowIndex: 5 }] });
    expect(await as(owner, (tx) => importClaims(tx, owner, sheet, map))).toMatchObject({ inserted: 0, skipped: 2 });
    const got = await rows(sql`SELECT id, proposer_name, policy_id, investor_id, claim_status, settlement_date::text AS paid_on FROM insurance_claims WHERE tenant_id = ${T}::uuid AND proposer_name LIKE 'Sheet%' ORDER BY proposer_name`);
    expect(got).toMatchObject([{ policy_id: POLICY, investor_id: CLIENT, claim_status: "file_awaited" }, { policy_id: null, claim_status: "settled_partially", paid_on: "2026-12-05" }]);
    const ids = got.map((r) => r.id as string);
    await expect(as(rm, (tx) => bulk.changeClaimOwner(tx, rm, ids, OTHER))).rejects.toMatchObject({ status: 403 });
    expect(await as(owner, (tx) => bulk.changeClaimOwner(tx, owner, ids, OTHER))).toBe(2);
    // Someone who cannot see a claim deletes nothing of it.
    expect((await as(rm, (tx) => bulk.deleteClaims(tx, rm, [ids[1]]))).deleted).toBe(0);
    expect((await as(owner, (tx) => bulk.deleteClaims(tx, owner, ids))).deleted).toBe(2);
    await as(owner, (tx) => tx.execute(sql`UPDATE insurance_policies SET status = 'claim_filed' WHERE id = ${POLICY}::uuid`));
  });

  it("lists each open claim under whose turn it is", async () => {
    const count = async (q: Parameters<typeof svc.queueSql>[0]) => (await rows(sql`SELECT count(*)::int AS c FROM insurance_claims WHERE tenant_id = ${T}::uuid AND ${svc.queueSql(q, T)}`))[0].c;
    expect([await count("insurer"), await count("us"), await count("client"), await count("overdue"), await count("route")]).toEqual([1, 1, 0, 0, 0]);
    await as(owner, (tx) => tx.execute(sql`DELETE FROM insurance_claim_process WHERE claim_id = ${LOOSE}::uuid`));
    // Not started: the same claims the page offers a route on, with or without a policy.
    for (const [mode, details, n] of [["cashless", "{}", 1], [null, "{}", 1], [null, '{"productName": "GHI plan"}', 1], [null, '{"productName": "Marine"}', 0], [null, '{"vehicleNo": "GJ1"}', 0]] as const) {
      await as(owner, (tx) => tx.execute(sql`UPDATE insurance_claims SET claim_mode = ${mode}, details = ${details}::jsonb WHERE id = ${LOOSE}::uuid`));
      expect([await count("route"), (await as(owner, (tx) => svc.loadClaimProcess(tx, owner, LOOSE))).health]).toEqual([n, n === 1]);
    }
  });

  it("tells the owner of the claim once when a reply is late, and again only for a new time", async () => {
    const back = (hours: number) => as(owner, (tx) => tx.execute(sql`UPDATE insurance_claim_process SET process = jsonb_set(process, '{steps,file_sent,at}', to_jsonb(${addHours(istNow(), -hours)}::text)) WHERE claim_id = ${CLAIM}::uuid`));
    const go = () => as(owner, (tx) => scan.runClaimScan(tx, T));
    await back(241);
    expect([(await go()).told, (await go()).told]).toEqual([1, 0]);
    const [note] = await rows(sql`SELECT user_id, title, link_url FROM notifications WHERE tenant_id = ${T}::uuid AND kind = 'insurance_claim.late'`);
    expect(note).toMatchObject({ user_id: RM, link_url: `/dashboard/insurance-claims/${CLAIM}` });
    await back(242);
    expect((await go()).told).toBe(1);
    await back(24 * 30);
    expect((await go()).told).toBe(0);
    await back(250); flags.on = false;
    expect((await go()).told).toBe(0);
  });

  it("mails the insurer on its saved address with its form, and never a mail with blanks", async () => {
    const id = await as(rm, (tx) => svc.saveInsurer(tx, rm, { insurer: "Star Health", claimEmail: "claims@star.test, second@star.test", phone: "", times: {} }));
    await expect(as(rm, (tx) => svc.saveInsurer(tx, rm, { insurer: "STAR HEALTH INSURANCE CO", claimEmail: "", phone: "", times: {} }))).rejects.toThrow(/already/);
    expect([svc.formTypeOf(Buffer.from("%PDF-1.7"))?.ext, svc.formTypeOf(Buffer.from("MZ program"))]).toEqual(["pdf", null]);
    const draft = await as(rm, (tx) => svc.draftClaimMail(tx, rm, CLAIM, "intimation"));
    expect(draft).toMatchObject({ to: "claims@star.test, second@star.test", missing: true });
    const mail = { kind: "intimation" as const, to: draft.to, subject: "Intimation", body: draft.body, attachForm: true };
    await expect(svc.sendClaimMail(rm, CLAIM, mail)).rejects.toThrow(/blanks/);
    const out = await svc.sendClaimMail(rm, CLAIM, { ...mail, to: "claims@star.test, bad@star.test", body: "All <b>known</b>" });
    expect(out).toMatchObject({ sent: ["claims@star.test"], failed: "refused" });
    expect(mails[0]).toMatchObject({ recipient: "claims@star.test", replyTo: `${RM}@x.test` });
    expect(mails[0].inlineHtml).toContain("&lt;b&gt;");
    expect(out.view.process.steps.intimated).toBeTruthy();
    await svc.removeInsurer(rm, id);
    expect((await as(owner, (tx) => svc.loadSettings(tx, T))).insurers).toEqual([]);
  });

  it("rings for a new and a settled claim: its people, once each, never the one who did it", async () => {
    const { ringClaim } = await import("@/lib/insurance/claim-process/bell");
    expect(await as(owner, (tx) => ringClaim(tx, T, OWNER, CLAIM, "new"))).toBe(1);
    expect(await as(rm, (tx) => ringClaim(tx, T, RM, CLAIM, "settled"))).toBe(0);
    expect(await rows(sql`SELECT user_id, title, link_url FROM notifications WHERE tenant_id = ${T}::uuid AND kind = 'insurance_claim.new'`)).toEqual([{ user_id: RM, title: "New claim: Asha", link_url: `/dashboard/insurance-claims/${CLAIM}` }]);
  });

  it("prints the bill sheet", async () => {
    await act(rm, { do: "bills", bills: [{ date: "2026-12-21", no: "1", from: "Civil", type: "Hospital", amount: 5000 }], useTotal: true });
    expect((await claimRow()).claimed).toBe(5000);
    expect((await svc.billSheetPdf(rm, CLAIM)).pdf.subarray(0, 5).toString()).toBe("%PDF-");
  });
});
