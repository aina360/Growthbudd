import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { INSURANCE_DESK_PERMISSIONS } from "@/lib/auth/insurance-desk";
import { cleanDetails, comparison, coversFor, fieldsFor, insurerMail, premiumOf, received, rfqStage, startingType, typesFor, type QuoteView, type RfqView } from "@/lib/insurance/rfq/core";
import { GENERAL_POLICY_TYPES, LIFE_POLICY_TYPES } from "@/lib/opportunities/insurance-journey-data";

const mail = vi.hoisted(() => ({ sent: [] as Array<{ recipient: string; rendered: { subject: string; text: string } }>, refuse: "" }));
vi.mock("@/lib/comms/adapters/resend", () => ({
  emailAdapter: { send: async (a: { recipient: string; rendered: { subject: string; text: string } }) => { if (a.recipient === mail.refuse) throw new Error("mailbox full"); mail.sent.push(a); return { externalId: "x", status: "sent" }; } },
}));
vi.mock("@/lib/auth/license", async (load) => ({ ...(await load<object>()), assertActiveLicense: async () => undefined, assertInvestorQuota: async () => undefined }));
vi.mock("@/lib/comms/sender", () => ({ resolveEmailSender: async () => ({ smtp: { host: "h", port: 1, secure: true, user: "team@firm.test", pass: "" }, source: "tenant-mailbox" }) }));

const quote = (o: Partial<QuoteView>): QuoteView => ({ id: "q", insurer: "A", email: null, status: "quoted", askedAt: null, askedByMail: false, repliedAt: null, plan: null, sumInsured: null, netPremium: null, gst: null, premium: 100, covers: [], notes: null, declineReason: null, recommended: false, ...o });
const rfq = (o: Partial<RfqView> = {}): RfqView => ({ id: "r", rfqNo: "RFQ-2627-0001", policyType: "health", nature: "new", sumInsured: 1000000, details: {}, covers: [], notes: null, replyBy: null, sharedAt: null, quotes: [], ...o });

describe("a request for quotation", () => {
  it("asks something for every policy type", () => {
    for (const [k] of [...GENERAL_POLICY_TYPES, ...LIFE_POLICY_TYPES]) {
      const keys = fieldsFor(k).map((f) => f.key);
      expect(keys.length, k).toBeGreaterThan(0);
      expect(new Set(keys).size, k).toBe(keys.length);
      expect(new Set(coversFor(k)).size, k).toBe(coversFor(k).length);
    }
    for (const p of ["life_insurance", "health_insurance", "general_insurance"])
      expect(typesFor(p === "life_insurance" ? "ins_life" : "ins_general").map(([k]) => k)).toContain(startingType(p));
  });
  it("keeps only the answers that type asks for", () => {
    expect(cleanDetails("motor", { reg_no: " GJ06 ", members: "x", constructor: "y", fuel: "" })).toEqual({ reg_no: "GJ06" });
  });
  it("works out the third amount from two", () => {
    expect(premiumOf({ netPremium: 1000, gst: 180 })).toEqual({ netPremium: 1000, gst: 180, premium: 1180 });
    expect(premiumOf({ netPremium: 1000, premium: 1180 })).toEqual({ netPremium: 1000, gst: 180, premium: 1180 });
    expect(premiumOf({ premium: 500 })).toEqual({ netPremium: null, gst: null, premium: 500 });
    expect(premiumOf({})).toEqual({ netPremium: null, gst: null, premium: null });
  });
  it("knows how far it is, and puts the cheapest first", () => {
    const quotes = [quote({ id: "1", premium: 300 }), quote({ id: "2", premium: 200 }), quote({ id: "3", status: "declined", premium: null })];
    expect(received(quotes).map((q) => q.id)).toEqual(["2", "1"]);
    expect([rfqStage(rfq()), rfqStage(rfq({ quotes: [quote({ status: "awaited", askedAt: "2026-12-30" })] })), rfqStage(rfq({ quotes })), rfqStage(rfq({ quotes, sharedAt: "2026-12-30" }))]).toEqual(["draft", "sent", "replies", "shared"]);
  });
  it("compares insurers side by side, and tells an insurer nothing about the others", () => {
    const r = rfq({ covers: ["OPD"], details: { members: "Self 40" }, quotes: [quote({ insurer: "Star", premium: 900, covers: ["OPD"], recommended: true }), quote({ insurer: "Care", premium: 800 })] });
    const t = comparison(r);
    expect(t.columns).toEqual(["Insurer", "Care", "Star (our suggestion)"]);
    expect(t.rows).toContainEqual(["OPD", "No", "Yes"]);
    expect(t.rows).toContainEqual(["Total premium", "Rs. 800", "Rs. 900"]);
    const m = insurerMail({ rfq: r, client: "Asha", firm: "Firm", sender: "Me", files: [] });
    expect(m.text).toContain("Members with age: Self 40");
    expect(m.text + m.subject).not.toMatch(/Star|Care/);
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("quotes on a database", () => {
  const T = crypto.randomUUID(), U = crypto.randomUUID(), RM = crypto.randomUUID(), C = crypto.randomUUID(), OPP = crypto.randomUUID(), MF = crypto.randomUUID();
  const session = (id: string, role: string, permissions?: string[]) => ({ userId: id, tenantId: T, branchId: null, roles: [role], permissions, email: "a@x.test", name: "A" }) as unknown as SessionUser;
  const me = session(U, "insurance_team", INSURANCE_DESK_PERMISSIONS as string[]);
  let db: typeof import("@/db/client"), svc: typeof import("@/lib/insurance/rfq/service");
  const work = <R>(fn: (tx: any, opp: any) => Promise<R>, id = OPP, s = me) => db.withTenant(T, async (tx) => fn(tx, await svc.quotableOpportunity(tx, s, id)));
  const now = () => work((tx) => svc.loadRfq(tx, T, OPP));
  const save = (insurers: Array<{ insurer: string; email?: string }>, more = {}) => work((tx, opp) => svc.saveRfq(tx, me, opp, { policyType: "health", nature: "new", sumInsured: 500000, insurers, ...more }));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB; process.env.APP_DATABASE_URL = TEST_DB;
    db = await import("@/db/client"); svc = await import("@/lib/insurance/rfq/service");
    await db.withTenant(T, async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      await tx.execute(sql`INSERT INTO tenants (id, display_name, legal_name) VALUES (${T}::uuid, 'RFQ test', 'RFQ test')`);
      for (const [id, role] of [[U, "insurance_team"], [RM, "rm"]]) await tx.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${T}::uuid, ${`${id}@x.test`}, ${role}, ARRAY[${role}]::text[], 'active')`);
      await tx.execute(sql`INSERT INTO investors (id, tenant_id, name, rm_id) VALUES (${C}::uuid, ${T}::uuid, 'Asha', ${U}::uuid)`);
      await tx.execute(sql`INSERT INTO client_opportunities (id, tenant_id, investor_id, product, pipeline, status, owner_id, step_details) VALUES
        (${OPP}::uuid, ${T}::uuid, ${C}::uuid, 'health_insurance', 'insurance', 'open', ${U}::uuid, '{"_journey": {"variant": "ins_general"}}'::jsonb),
        (${MF}::uuid, ${T}::uuid, ${C}::uuid, 'mutual_fund', 'mf', 'open', ${U}::uuid, '{}'::jsonb)`);
    });
  }, 60000);
  afterAll(async () => {
    await db.withTenant(T, async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      for (const t of ["insurance_rfqs", "blueprint_stage_history", "blueprint_instances", "tasks", "client_opportunities", "investors"]) await tx.execute(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${T}::uuid`);
    });
  });

  it("saves a request once per opportunity, with a running number", async () => {
    await save([{ insurer: "Star", email: "star@x.test" }, { insurer: "Care", email: "care@x.test" }, { insurer: "star" }, { insurer: "Niva" }]);
    const r = (await now())!;
    expect(r.rfqNo).toMatch(/^RFQ-\d{4}-0001$/);
    expect(r.quotes.map((q) => q.insurer).sort()).toEqual(["Care", "Niva", "Star"]);
    await save([{ insurer: "Star", email: "new@x.test" }, { insurer: "Care", email: "care@x.test" }]);
    const again = (await now())!;
    expect([again.rfqNo, again.quotes.map((q) => [q.insurer, q.email]).sort()]).toEqual([r.rfqNo, [["Care", "care@x.test"], ["Star", "new@x.test"]]]);
    await expect(save([{ insurer: "X" }], { policyType: "term" })).rejects.toThrow("policy type");
    await expect(work(async () => null, MF)).rejects.toThrow("Not found");
  });

  it("keeps the form's tables and the team's notes, and leaves them alone when they are not sent", async () => {
    await save([{ insurer: "Star", email: "new@x.test, second@x.test" }, { insurer: "Care", email: "care@x.test" }], { priority: "high", internalNotes: "Ask Ravi", listInsurers: true, paymentLink: "https://pay.test/1", schedules: { health_members: [{ relation: "Self", age: "40", junk: "x" }, {}], junk: [{ a: "1" }] } });
    expect(await now()).toMatchObject({ priority: "high", internalNotes: "Ask Ravi", listInsurers: true, paymentLink: "https://pay.test/1", schedules: { health_members: [{ relation: "Self", age: "40" }] } });
    await save([{ insurer: "Star", email: "new@x.test" }, { insurer: "Care", email: "care@x.test" }]);
    expect(await now()).toMatchObject({ priority: "high", internalNotes: "Ask Ravi" });
  });

  it("mails each insurer apart, and only marks the ones it reached", async () => {
    const r = (await now())!;
    // A health request waits for the members' ages paper, as in the firm's old CRM.
    await expect(svc.sendToInsurers(me, OPP, r.quotes.map((q) => q.id), [])).rejects.toThrow("Attach this first: Member / age details.");
    expect(mail.sent).toEqual([]);
    await db.withTenant(T, (tx) => tx.execute(sql`UPDATE insurance_rfqs SET files = ${JSON.stringify([{ slot: "rc", documentId: crypto.randomUUID(), name: "ages.pdf" }])}::jsonb WHERE tenant_id = ${T}::uuid`));
    mail.refuse = "care@x.test";
    const out = await svc.sendToInsurers(me, OPP, r.quotes.map((q) => q.id), []);
    expect(out).toEqual({ sent: ["Star"], failed: [{ insurer: "Care", why: "mailbox full" }] });
    expect(mail.sent.map((m) => m.recipient)).toEqual(["new@x.test"]);
    expect(mail.sent[0].rendered.text).not.toContain("Ask Ravi");
    expect((await now())!.quotes.map((q) => [q.insurer, !!q.askedAt, q.askedByMail]).sort()).toEqual([["Care", false, false], ["Star", true, true]]);
    await expect(svc.sendToInsurers(me, OPP, [r.quotes[0].id], [crypto.randomUUID()])).rejects.toThrow("no longer");
  });

  it("records replies, one suggestion, and keeps an insurer that answered", async () => {
    const id = async (n: string) => (await now())!.quotes.find((q) => q.insurer === n)!.id;
    const star = await id("Star"), care = await id("Care");
    await expect(work((tx, opp) => svc.recordQuote(tx, me, opp, star, { status: "quoted" }))).rejects.toThrow("premium");
    await expect(work((tx, opp) => svc.recordQuote(tx, me, opp, care, { status: "declined" }))).rejects.toThrow("declined");
    await work((tx, opp) => svc.recordQuote(tx, me, opp, star, { status: "quoted", netPremium: 1000, gst: 180, covers: ["OPD"], terms: { copay: "10", nonsense: "1" } }));
    expect((await now())!.quotes.find((q) => q.id === star)!.terms).toEqual({ copay: "10" });
    const first = (await now())!.quotes.find((q) => q.id === star)!;
    await work((tx, opp) => svc.recordQuote(tx, me, opp, star, { status: "quoted", premium: 1200 }));
    expect((await now())!.quotes.find((q) => q.id === star)).toMatchObject({ premium: 1200, netPremium: null, repliedAt: first.repliedAt, askedAt: first.askedAt });
    await expect(work((tx, opp) => svc.suggestQuote(tx, me, opp, care))).rejects.toThrow("premium");
    await work((tx, opp) => svc.recordQuote(tx, me, opp, care, { status: "quoted", premium: 1100 }));
    await work((tx, opp) => svc.suggestQuote(tx, me, opp, care));
    await work((tx, opp) => svc.suggestQuote(tx, me, opp, star));
    expect((await now())!.quotes.filter((q) => q.recommended).map((q) => q.insurer)).toEqual(["Star"]);
    await save([{ insurer: "Niva" }]);
    expect((await now())!.quotes.map((q) => q.insurer).sort()).toEqual(["Care", "Niva", "Star"]);
  });

  it("makes the comparison PDF", async () => {
    const { pdf, name } = await svc.comparisonPdf(me, OPP);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(name).toMatch(/^Quotation-RFQ-/);
  });

  it("counts replies per insurer in the report", async () => {
    const { readInsQuery, runInsuranceReport } = await import("@/lib/reports/insurance/engine");
    const { groups, totals } = await db.withTenant(T, (tx) => runInsuranceReport(tx, me, readInsQuery("insurer-quotes", { period: "all" })!));
    expect(totals).toMatchObject({ rfqs: 1, asked: 2, quoted: 2, waiting: 0, reply_rate: 100 });
    expect(groups.map((g) => [g.label, g.quoted]).sort()).toEqual([["Care", 1], ["Niva", 0], ["Star", 1]]);
  });

  it("counts the request, its quotation and the insurer's time", async () => {
    const { readInsQuery, runEarlier, runInsuranceReport } = await import("@/lib/reports/insurance/engine");
    const { INSURANCE_REPORTS } = await import("@/lib/reports/insurance/specs");
    const run = (key: string, by?: string) => db.withTenant(T, (tx) => runInsuranceReport(tx, me, readInsQuery(key, { period: "all", by })!));
    for (const key of ["rfqs", "quotations", "insurer-turnaround"]) for (const by of Object.keys(INSURANCE_REPORTS[key].dims)) await run(key, by);
    expect((await run("rfqs")).totals).toMatchObject({ rfqs: 1, quoted: 1, approved: 0, lost: 0, win_rate: 0 });
    expect((await run("quotations")).totals).toMatchObject({ quotations: 1, approved: 0, rejected: 0, premium: 0 });
    const process = { insurer: "Care", startedAt: "2026-12-02T05:00:00.000Z", sent: { at: "2026-12-02T20:00:00.000Z" }, proposals: [{ at: "2026-12-05T05:00:00.000Z" }], paid: { on: "2026-12-06" }, policy: { at: "2026-12-10T05:00:00.000Z" } };
    await db.withTenant(T, (tx) => tx.execute(sql`INSERT INTO insurance_issuance (opportunity_id, tenant_id, process) VALUES (${OPP}::uuid, ${T}::uuid, ${JSON.stringify(process)}::jsonb)`));
    // 1:30 at night on 3 December in India.
    expect((await run("insurer-turnaround")).groups).toMatchObject([{ label: "Care", sent: 1, issued: 1, to_proposal: 2, paid_to_policy: 4, to_policy: 7, slowest: 7 }]);
    await db.withTenant(T, (tx) => tx.execute(sql`DELETE FROM insurance_issuance WHERE tenant_id = ${T}::uuid`));
    const earlier = await db.withTenant(T, (tx) => runEarlier(tx, me, readInsQuery("rfqs", { period: "month", compare: "before" })!));
    expect(earlier!.totals).toMatchObject({ rfqs: 0, win_rate: null });
  });

  it("carries the quotes only at the Quotation step", async () => {
    await expect(work((tx, opp) => svc.carryQuotes(tx, me, opp))).rejects.toThrow("Quotation step");
    const { ensureInstanceFor } = await import("@/lib/blueprints/poly-engine");
    await db.withTenant(T, (tx) => ensureInstanceFor(tx, T, "opportunity", OPP));
    await db.withTenant(T, (tx) => tx.execute(sql`UPDATE blueprint_instances SET current_stage_key = 'gi_quotation' WHERE tenant_id = ${T}::uuid AND subject_id = ${OPP}::uuid`));
    const step = await work((tx, opp) => svc.carryQuotes(tx, me, opp));
    expect(step).toMatchObject({ ok: true, stage: "gi_review" });
    const d = (await db.withTenant(T, (tx) => tx.execute(sql`SELECT step_details->'gi_quotation'->'quotes' AS q FROM client_opportunities WHERE id = ${OPP}::uuid`))).rows[0] as { q: Array<{ insurer: string; premium: number; sumAssured: number }> };
    expect(d.q).toMatchObject([{ insurer: "Care", premium: 1100, sumAssured: 500000 }, { insurer: "Star", premium: 1200 }]);
  });

  it("is deleted without the opportunity", async () => {
    await work((tx, opp) => svc.deleteRfq(tx, me, opp));
    expect(await now()).toBeNull();
    expect(await work(async (_tx, opp) => opp.id)).toBe(OPP);
  });

  it("raises one for a new person, once, and sends a repeat back to the client", async () => {
    const { createRfq } = await import("@/lib/insurance/rfq/create");
    const owner = session(U, "owner"), input = { policyType: "motor", nature: "new" as const, sumInsured: null, details: { reg_no: "GJ06AB1" }, insurers: [] };
    const phone = "98" + String(Date.now()).slice(-8);
    const { opportunityId } = await createRfq(owner, { ...input, client: { name: "Ravi  Shah", mobile: `+91 ${phone}`, email: "" } });
    const [c] = (await db.withTenant(T, (tx) => tx.execute(sql`SELECT i.name, i.phone, i.pan, o.product, o.owner_id FROM client_opportunities o JOIN investors i ON i.id = o.investor_id WHERE o.id = ${opportunityId}::uuid`))).rows;
    expect(c).toEqual({ name: "Ravi Shah", phone, pan: null, product: "general_insurance", owner_id: U });
    expect(await db.withTenant(T, (tx) => svc.loadRfq(tx, T, opportunityId))).toMatchObject({ details: { reg_no: "GJ06AB1" }, quotes: [] });
    await expect(createRfq(owner, { ...input, client: { name: "Someone", mobile: phone } })).rejects.toMatchObject({ status: 409 });
    const again = await createRfq(owner, { ...input, client: { id: C } }), third = await createRfq(owner, { ...input, client: { id: C } });
    expect(again.opportunityId).not.toBe(third.opportunityId);
  }, 60_000);

  it("is closed to another firm", async () => {
    const other = { ...session(RM, "owner"), tenantId: crypto.randomUUID() };
    await expect(work(async () => null, OPP, other)).rejects.toThrow("not found");
  });
});
