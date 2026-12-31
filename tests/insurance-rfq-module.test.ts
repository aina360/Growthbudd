/** The RFQ module: the list's rules, renewal RFQs, reminders, and what winning or losing one does to the old policy. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { addDays, istToday, nextNcb, quoteDueFor, renewalDetails, RENEWABLE_TYPES } from "@/lib/insurance/rfq/renewal-core";
import { columnOf, dueState, filterRows, insurerRows, tilesOf, type RfqRow } from "@/lib/insurance/rfq/list-core";
import { describeRfqEvent } from "@/lib/opportunities/history-format";
import { menuChoices, RFQ_HREF } from "@/lib/nav/short-menu";

const flags = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/auth/license", async (load) => ({
  ...(await load<typeof import("@/lib/auth/license")>()),
  loadTenantLicense: async () => ({ featureFlags: flags.on ? { insuranceRfq: true, insuranceJourneys: true } : {} }),
}));
vi.mock("@/lib/tasks/due", async (load) => ({ ...(await load<typeof import("@/lib/tasks/due")>()), workingDayStarted: () => true }));

const stored = vi.hoisted(() => new Map<string, string>());
vi.mock("@/lib/storage/s3", async (load) => ({
  ...(await load<typeof import("@/lib/storage/s3")>()),
  putObject: async (key: string, bytes: Buffer) => { stored.set(key, bytes.toString()); },
  getObjectBytes: async (key: string) => { if (key.endsWith("/gone")) throw new Error("no such file"); return Buffer.from(`from ${key.split("/").pop()}`); },
}));

const DAY = "2026-12-31";
const row = (o: Partial<RfqRow> = {}): RfqRow => ({
  opportunityId: "o", rfqNo: "RFQ-2627-0001", client: "Asha", policyType: "health", nature: "new", sumInsured: null, status: "open", lostReason: null, stage: "gi_quotation",
  ownerId: "u", ownerName: "U", createdOn: "2026-12-01", replyBy: null, quoteDueOn: null, validTill: null, sharedOn: null, later: false, renewalDueOn: null, oldPolicyNumber: null, quotes: [], chosen: null, ...o,
});
const q = (o: Partial<RfqRow["quotes"][number]> = {}): RfqRow["quotes"][number] => ({ insurer: "Star", status: "awaited", asked: true, premium: null, recommended: false, days: null, ...o });

describe("where a request stands", () => {
  it("follows the quotes, then the client's choice, then the outcome", () => {
    const quoted = [q({ status: "quoted", premium: 10 })];
    expect([
      row({ quotes: [q({ asked: false })] }), row({ quotes: [q()] }), row({ quotes: quoted }), row({ quotes: quoted, sharedOn: DAY }),
      row({ quotes: quoted, sharedOn: DAY, stage: "gi_payment" }), row({ status: "won" }), row({ status: "lost", quotes: quoted }),
      row({ quotes: [q({ status: "quoted", premium: 10, recommended: true })] }),
    ].map(columnOf)).toEqual(["draft", "sent", "replies", "shared", "policy", "won", "lost", "shared"]);
  });
  it("is due only until the comparison is with the client", () => {
    const at = (quoteDueOn: string, o = {}) => dueState(row({ quoteDueOn, ...o }), DAY);
    expect([at("2026-12-30"), at(DAY), at("2027-01-07"), at("2027-01-08"), at("2026-12-30", { sharedOn: DAY }), at("2026-12-30", { status: "won" }), at("2026-12-30", { later: true }),
      at("2026-12-30", { quotes: [q({ status: "quoted", recommended: true })] })])
      .toEqual(["overdue", "today", "week", "later", null, null, null, "overdue"]);
  });
  it("opens each tile on exactly the rows it counted", () => {
    const rows = [row({ quoteDueOn: "2026-12-01" }), row({ quoteDueOn: DAY, quotes: [q()] }), row({ quotes: [q({ status: "quoted" })] }), row({ sharedOn: DAY }), row({ stage: "gi_sent" }), row({ status: "won" }), row({ status: "lost" })];
    const t = tilesOf(rows, DAY), n = (f: object) => filterRows(rows, f, DAY).length;
    expect(t).toEqual({ open: 5, sent: 1, replies: 1, shared: 1, policy: 1, overdue: 1, today: 1 });
    expect([n({}), n({ stage: ["sent"] }), n({ stage: ["replies"] }), n({ stage: ["shared"] }), n({ stage: ["policy"] }), n({ due: "now" })]).toEqual([t.open, t.sent, t.replies, t.shared, t.policy, t.overdue + t.today]);
    expect([n({ status: "won" }), n({ stage: ["lost"] }), n({ status: "all" })]).toEqual([1, 1, 7]);
  });
  it("finds by insurer or old policy number", () => {
    const rows = [row({ quotes: [q({ insurer: "Care" })] }), row({ oldPolicyNumber: "P/77" })];
    expect([filterRows(rows, { q: "care" }, DAY).length, filterRows(rows, { q: "p/77" }, DAY).length, filterRows(rows, { q: "asha" }, DAY).length]).toEqual([1, 1, 2]);
  });
  it("keeps each insurer's record, leaving out those never asked", () => {
    const rows = [
      row({ chosen: "star", quotes: [q({ status: "quoted", days: 1 }), q({ insurer: "Care", asked: false })] }),
      row({ quotes: [q({ insurer: "STAR", status: "declined", days: 2 }), q({ insurer: "Niva" })] }), row({ status: "lost", quotes: [q()] }),
    ];
    expect(insurerRows(rows)).toEqual([
      { insurer: "Star", asked: 3, waiting: 0, quoted: 1, declined: 1, days: 1.5, chosen: 1 }, { insurer: "Niva", asked: 1, waiting: 1, quoted: 0, declined: 0, days: null, chosen: 0 },
    ]);
  });
});

describe("a renewal request", () => {
  it("moves the no-claim bonus one step, or back to nothing", () => {
    expect([nextNcb("20", false), nextNcb("45%", false), nextNcb(50, false), nextNcb("35", true), nextNcb("", false), nextNcb("33", false), nextNcb(null, true)])
      .toEqual(["25%", "50%", "50%", "0%", null, null, null]);
  });
  it("starts with what the old policy says, and leaves the rest blank", () => {
    const old = { policyType: "motor", policyNumber: "P1", insurer: "Bajaj", sumAssured: null, dueOn: "2027-01-31", details: { vehicleRegNo: "GJ06AB1", makeModel: "Swift", variant: "VXI", fuelType: "petrol", ncbPercent: "20", insuredMembers: [{ name: "x" }] } };
    expect(renewalDetails(old, [])).toEqual({ details: { prev_insurer: "Bajaj", prev_policy_no: "P1", prev_expiry: "2027-01-31", reg_no: "GJ06AB1", model: "Swift", variant: "VXI", fuel: "Petrol", ncb: "25%" }, schedules: {} });
    expect(renewalDetails(old, [{ on: "2026-06-01", status: "settled_fully", amount: 25000 }])).toMatchObject({ details: { ncb: "0%", claim_taken: "Yes" }, schedules: { claim_history: [{ year: "2026", insurer: "Bajaj", amount: "25000", status: "Settled" }] } });
    expect(renewalDetails({ ...old, policyType: "health", details: { insuredMembers: [{ name: "Asha", relation: "Self", dob: "1980-05-01" }] } }, []).schedules.health_members).toMatchObject([{ name: "Asha", relation: "Self", age: expect.stringMatching(/^4[56]$/) }]);
  });
  it("is due to the client a week before expiry, never in the past", () => {
    expect([quoteDueFor("2027-01-31", DAY), quoteDueFor("2027-01-02", DAY)]).toEqual(["2027-01-24", DAY]);
  });
  it("is never for a life policy", () => {
    for (const k of ["term", "ulip", "endowment", "pension"]) expect(RENEWABLE_TYPES).not.toContain(k);
    expect(RENEWABLE_TYPES).toEqual(expect.arrayContaining(["motor", "health"]));
  });
});

describe("reminders", () => {
  it("go once for each date, and stop when the client has chosen", async () => {
    const { alertsFor } = await import("@/lib/insurance/rfq/scan");
    const r = { opportunityId: "o", rfqNo: "R1", client: "Asha", stage: "gi_quotation", quoteDueOn: DAY, replyBy: "2026-12-30", validTill: null, sharedOn: null, waiting: ["Star"], quotes: 1, alerts: {} };
    const keys = (o: object) => alertsFor({ ...r, ...o }, DAY).map((a) => a.key);
    expect(keys({})).toEqual(["due", "late"]);
    expect(keys({ alerts: { due: DAY, late: "2026-12-30" } })).toEqual([]);
    expect(keys({ quoteDueOn: "2026-12-29", alerts: { due: DAY, late: "2026-12-30" } })).toEqual(["due"]);
    expect(keys({ waiting: [] })).toEqual(["due"]);
    expect([keys({ sharedOn: "2026-12-30" }), keys({ sharedOn: "2026-12-29" }), keys({ sharedOn: "2026-12-29", validTill: "2026-12-30" })]).toEqual([[], ["decide"], ["expired"]]);
    expect(keys({ sharedOn: "2026-12-01", stage: "gi_payment" })).toEqual([]);
  }, 60_000); // loads the comms pipeline: 15 s on a slow machine
});

it("says what happened to the quotes in the timeline", () => {
  expect(describeRfqEvent("insurance_rfq.create", { renewalOf: "x" })[0].label).toBe("Renewal RFQ raised");
  expect(describeRfqEvent("insurance_rfq.reply", { insurer: "Star", status: "declined" })[0]).toMatchObject({ label: "Insurer declined", to: "Star" });
  expect(describeRfqEvent("insurance_rfq.else", {})).toEqual([]);
});

it("offers the RFQ page in the menu settings only to a firm that has it", () => {
  const has = (rfq: boolean) => [false, true].map((one) => menuChoices(one, rfq).some((g) => g.items.some((i) => i.href === RFQ_HREF)));
  expect([has(false), has(true)]).toEqual([[false, false], [true, true]]);
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("renewal RFQs on a database", () => {
  const T = crypto.randomUUID(), OWNER = crypto.randomUUID(), RM = crypto.randomUUID(), OTHER = crypto.randomUUID(), C = crypto.randomUUID();
  const P = { motor: crypto.randomUUID(), health: crypto.randomUUID(), gone: crypto.randomUUID(), term: crypto.randomUUID(), far: crypto.randomUUID(), monthly: crypto.randomUUID(), home: crypto.randomUUID() };
  const today = istToday(), soon = addDays(today, 20);
  const session = (id: string, role: string) => ({ userId: id, tenantId: T, branchId: null, roles: [role], email: "a@x.test", name: "A" }) as unknown as SessionUser;
  let db: typeof import("@/db/client"), ren: typeof import("@/lib/insurance/rfq/renewal"), scan: typeof import("@/lib/insurance/rfq/scan"), settle: typeof import("@/lib/insurance/rfq/settle");
  const run = <R>(fn: (tx: any) => Promise<R>) => db.withTenant(T, fn);
  const all = async (q: ReturnType<typeof sql>) => (await run<{ rows: unknown[] }>((tx) => tx.execute(q))).rows as Array<Record<string, any>>;
  const opp = async (policy: string) => (await all(sql`SELECT o.* FROM client_opportunities o JOIN insurance_rfqs r ON r.opportunity_id = o.id WHERE r.tenant_id = ${T}::uuid AND r.renewal_of = ${policy}::uuid`))[0];
  const pol = async (id: string) => (await all(sql`SELECT status, next_premium_due_date::text AS due, annual_premium::float AS premium, lapse_reason, details FROM insurance_policies WHERE id = ${id}::uuid AND tenant_id = ${T}::uuid`))[0];

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB; process.env.APP_DATABASE_URL = TEST_DB;
    db = await import("@/db/client"); ren = await import("@/lib/insurance/rfq/renewal"); scan = await import("@/lib/insurance/rfq/scan"); settle = await import("@/lib/insurance/rfq/settle");
    await run(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      await tx.execute(sql`INSERT INTO tenants (id, display_name, legal_name) VALUES (${T}::uuid, 'Renewal RFQ test', 'Renewal RFQ test')`);
      for (const [id, role] of [[OWNER, "owner"], [RM, "rm"], [OTHER, "rm"]]) await tx.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${T}::uuid, ${`${id}@x.test`}, ${role}, ARRAY[${role}]::text[], 'active')`);
      await tx.execute(sql`INSERT INTO investors (id, tenant_id, name, rm_id) VALUES (${C}::uuid, ${T}::uuid, 'Asha', ${RM}::uuid)`);
      const add = (id: string, no: string, type: string, due: string, o: { freq?: string; details?: object } = {}) => tx.execute(sql`
        INSERT INTO insurance_policies (id, tenant_id, investor_id, policy_number, insurer, plan_name, policy_type, annual_premium, premium_frequency, next_premium_due_date, status, details)
        VALUES (${id}::uuid, ${T}::uuid, ${C}::uuid, ${no}, 'Bajaj', ${type}, ${type}, 5000, ${o.freq ?? "annual"}, ${due}::date, 'active', ${JSON.stringify(o.details ?? {})}::jsonb)`);
      await add(P.motor, "M1", "motor", soon, { details: { vehicleRegNo: "GJ06", ncbPercent: "20" } });
      await add(P.health, "H1", "health", addDays(today, 25));
      await add(P.gone, "G1", "health", soon, { details: { withUs: "No" } });
      await add(P.term, "T1", "term", soon);
      await add(P.far, "F1", "motor", addDays(today, 90));
      await add(P.monthly, "MO1", "health", soon, { freq: "monthly" });
      await add(P.home, "HO1", "home", addDays(today, 60));
    });
  }, 60000);
  afterAll(async () => {
    await run(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      for (const t of ["insurance_rfqs", "insurance_rfq_settings", "blueprint_stage_history", "blueprint_instances", "tasks", "client_opportunities", "insurance_policies", "notifications", "events_outbox", "investors"]) await tx.execute(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${T}::uuid`);
    });
  });

  it("does nothing until the owner sets the days, and nothing for a firm without the switch", async () => {
    expect(await run((tx) => ren.autoRaiseRenewals(tx, T))).toBe(0);
    expect(await run((tx) => ren.renewalPreview(tx, T))).toMatchObject({ days: 0, choices: [{ days: 15, count: 0 }, { days: 30, count: 2 }, { days: 45, count: 2 }, { days: 60, count: 3 }] });
    await run((tx) => ren.saveRenewalDays(tx, T, OWNER, 30));
    flags.on = false;
    expect(await run((tx) => scan.runRfqScan(tx, T))).toEqual({ raised: 0, reminded: 0, lapsed: 0 });
    flags.on = true;
  });

  it("raises each due policy once, with its own opportunity, for the client's RM", async () => {
    expect((await run((tx) => scan.runRfqScan(tx, T))).raised).toBe(2);
    const [m, h] = [await opp(P.motor), await opp(P.health)];
    expect(m.id).not.toBe(h.id);
    expect(m).toMatchObject({ product: "general_insurance", owner_id: RM, source: "automation", status: "open" });
    expect(h.product).toBe("health_insurance");
    const [r] = await all(sql`SELECT * FROM insurance_rfqs WHERE tenant_id = ${T}::uuid AND renewal_of = ${P.motor}::uuid`);
    expect(r).toMatchObject({ nature: "renewal", details: { reg_no: "GJ06", ncb: "25%" } });
    expect((await all(sql`SELECT insurer, asked_at FROM insurance_rfq_quotes WHERE rfq_id = ${r.id}::uuid`))).toEqual([{ insurer: "Bajaj", asked_at: null }]);
    expect((await all(sql`SELECT kind FROM notifications WHERE tenant_id = ${T}::uuid AND user_id = ${RM}::uuid`)).filter((n) => n.kind === "insurance_rfq.renewal")).toHaveLength(2);
    expect(await all(sql`SELECT 1 FROM tasks WHERE tenant_id = ${T}::uuid`)).toEqual([]);
    await all(sql`UPDATE insurance_rfq_settings SET last_run_at = NULL WHERE tenant_id = ${T}::uuid RETURNING 1`);
    expect(await run((tx) => ren.autoRaiseRenewals(tx, T))).toBe(0);
  });

  it("can be raised by hand once, with the policy's own copy on it; a life policy cannot", async () => {
    const files = [{ fileId: "old", name: "2025.pdf", kind: "policy", size: 9, uploadedAt: "2025-01-01", url: "" }, { fileId: "new", name: "2026 policy.pdf", kind: "policy", size: 9, uploadedAt: "2026-01-01", url: "" }, { fileId: "kyc", name: "pan.pdf", kind: "kyc", size: 9, uploadedAt: "2026-02-01", url: "" }];
    await all(sql`UPDATE insurance_policies SET documents = ${JSON.stringify(files)}::jsonb WHERE id = ${P.home}::uuid RETURNING 1`);
    const out = await run((tx) => ren.raiseRenewalRfq(tx, T, P.home, OWNER));
    const [{ files: on }] = await all(sql`SELECT files FROM insurance_rfqs WHERE tenant_id = ${T}::uuid AND renewal_of = ${P.home}::uuid`);
    expect([on, [...stored.values()]]).toEqual([[{ slot: "prev", documentId: expect.any(String), name: "2026 policy.pdf" }], ["from new"]]);
    expect(out.rfqNo).toMatch(/^RFQ-/);
    expect((await run((tx) => ren.renewalRfqsOf(tx, T, [P.home, P.far]))).get(P.home)).toEqual(out);
    await expect(run((tx) => ren.raiseRenewalRfq(tx, T, P.home, OWNER))).rejects.toMatchObject({ status: 409 });
    await expect(run((tx) => ren.raiseRenewalRfq(tx, T, P.term, OWNER))).rejects.toThrow("life policy");
  });

  it("reminds the owner once about a comparison that is due", async () => {
    await all(sql`UPDATE insurance_rfqs SET quote_due_on = ${today}::date WHERE tenant_id = ${T}::uuid AND renewal_of = ${P.motor}::uuid RETURNING 1`);
    expect(await run((tx) => scan.remind(tx, T))).toBe(1);
    expect(await run((tx) => scan.remind(tx, T))).toBe(0);
  });

  it("shows the list to those who may see the client, and nobody else", async () => {
    const { loadRfqRows } = await import("@/lib/insurance/rfq/list");
    const seen = async (id: string, role: string) => (await run((tx) => loadRfqRows(tx, session(id, role)))).length;
    expect([await seen(OWNER, "owner"), await seen(RM, "rm")]).toEqual([3, 3]);
    const { investorScopeSql } = await import("@/lib/investors/access");
    const open = Number((await run(async (tx) => tx.execute(sql`SELECT COUNT(*)::int AS n FROM investors i WHERE i.tenant_id = ${T}::uuid AND ${await investorScopeSql(tx, session(OTHER, "rm"), "i")}`))).rows[0].n);
    expect(await seen(OTHER, "rm")).toBe(open ? 3 : 0);
  });

  it("closes the old policy as renewed when the new one is issued, and counts the premium once", async () => {
    const { recordJourneyPolicy } = await import("@/lib/opportunities/insurance-steps");
    const { clientOpportunities } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const o = await opp(P.motor), actor = { tenantId: T, userId: RM };
    const issue = (policyNo: string, id: string, type: string) => run(async (tx) => {
      const [x] = await tx.select().from(clientOpportunities).where(eq(clientOpportunities.id, id));
      return recordJourneyPolicy(tx, actor as never, x, { policyNo, insurer: "Tata", policyType: type, premium: 6000, startOn: soon, renewalOn: addDays(soon, 365) });
    });
    const made = await issue("M2", o.id, "motor");
    expect([(await pol(P.motor)).status, (await pol(made.id)).details.businessType]).toEqual(["matured", "renewal"]);
    expect(await all(sql`SELECT renewed_from_id FROM insurance_policies WHERE id = ${made.id}::uuid AND tenant_id = ${T}::uuid`)).toEqual([{ renewed_from_id: P.motor }]);
    const audits = await all(sql`SELECT after FROM audit_log WHERE tenant_id = ${T}::uuid AND action = 'insurance.renew'`);
    expect(audits).toHaveLength(1);
    expect(audits[0].after.renewedPolicyId).toBe(made.id);
    const { renewEvents } = await import("@/lib/dashboard/insurance/window");
    expect(await all(renewEvents({ tenantId: T } as never, today, today))).toEqual([]);

    // The same number again: the policy moves a year on, at the new premium.
    const same = await issue("h1", (await opp(P.health)).id, "health");
    expect(same).toEqual({ id: P.health, created: false });
    expect(await pol(P.health)).toMatchObject({ status: "active", due: addDays(soon, 365), premium: 6000 });
    expect(await all(renewEvents({ tenantId: T } as never, today, today))).toHaveLength(1);
    expect(await run((tx) => settle.settleRenewal(tx, T, RM, { id: o.id, investorId: C }))).toBe(false);
  });

  it("lapses a lost renewal with its reason, only after the grace period", async () => {
    const o = await opp(P.home), old = addDays(today, -31);
    await all(sql`UPDATE client_opportunities SET status = 'lost', lost_at = now(), lost_reason = 'Price' WHERE id = ${o.id}::uuid AND tenant_id = ${T}::uuid RETURNING 1`);
    expect(await run((tx) => settle.lapseLostRenewals(tx, T))).toBe(0);
    await all(sql`UPDATE insurance_policies SET next_premium_due_date = ${old}::date WHERE id = ${P.home}::uuid AND tenant_id = ${T}::uuid RETURNING 1`);
    expect(await run((tx) => settle.lapseLostRenewals(tx, T))).toBe(0); // the date moved: that RFQ was for another year
    await all(sql`UPDATE insurance_rfqs SET renewal_due_on = ${old}::date WHERE renewal_of = ${P.home}::uuid AND tenant_id = ${T}::uuid RETURNING 1`);
    expect(await run((tx) => settle.lapseLostRenewals(tx, T))).toBe(1);
    expect(await pol(P.home)).toMatchObject({ status: "lapsed", lapse_reason: "Price" });
  });

  it("closes the renewal's RFQ when the policy is marked not renewed, and asks no more", async () => {
    const { markNotRenewed } = await import("@/lib/insurance/policy-care/service");
    // A copy that cannot be read does not stop the request.
    await all(sql`UPDATE insurance_policies SET documents = ${JSON.stringify([{ fileId: "gone", name: "a.pdf", kind: "policy", size: 9, uploadedAt: "2026-01-01", url: "" }])}::jsonb WHERE id = ${P.far}::uuid RETURNING 1`);
    const raised = await run((tx) => ren.raiseRenewalRfq(tx, T, P.far, RM));
    expect((await opp(P.far)).id).toBe(raised.opportunityId);
    await run((tx) => markNotRenewed(tx, { tenantId: T, userId: RM }, P.far, "elsewhere", "Went direct"));
    expect(await opp(P.far)).toMatchObject({ status: "lost", lost_reason: "Renewed elsewhere: Went direct" });
    expect((await pol(P.far)).status).toBe("active");
    expect(ren.whyNotRenewable({ status: "active", policyType: "motor", nextPremiumDueDate: soon, renewsHere: false })).toMatch(/not being renewed/);
    await all(sql`UPDATE insurance_policies SET next_premium_due_date = ${soon}::date WHERE id = ${P.far}::uuid AND tenant_id = ${T}::uuid RETURNING 1`);
    await run((tx) => ren.autoRaiseRenewals(tx, T));
    expect(await all(sql`SELECT 1 FROM insurance_rfqs WHERE tenant_id = ${T}::uuid AND renewal_of = ${P.far}::uuid`)).toHaveLength(1);
  });

  it("puts the quotes in the opportunity's timeline", async () => {
    const { loadOpportunityTimeline } = await import("@/lib/opportunities/history");
    const t = await run(async (tx) => loadOpportunityTimeline(tx, T, (await tx.execute(sql`SELECT opportunity_id AS id FROM insurance_rfqs WHERE tenant_id = ${T}::uuid AND renewal_of = ${P.motor}::uuid`)).rows[0].id as string));
    expect(t!.entries.some((e) => e.changes.some((c) => c.label === "Renewal RFQ raised"))).toBe(true);
  });
});
