/** Quotations typed in directly, and those made from an RFQ's replies. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { LEAD_PRODUCTS } from "@/lib/insurance/leads/core";
import { clientMail, received, type QuoteView, type RfqView } from "@/lib/insurance/rfq/core";
import { categoryOfLead, DirectCreate, DirectSave, repeated, suggested } from "@/lib/insurance/rfq/direct-core";
import { RFQ_CATEGORIES } from "@/lib/insurance/rfq/form";
import { addDays, istToday } from "@/lib/insurance/rfq/renewal-core";
import { describeRfqEvent } from "@/lib/opportunities/history-format";

const TEST_DB = process.env.TEST_DATABASE_URL;
let session: any = null;
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => session, getSession: async () => session }));

describe("a direct quotation", () => {
  const option = { insurer: "Star", premium: 100 };
  const base = { policyType: "motor", nature: "new", options: [option] };

  it("needs an insurer with a premium, and a client", () => {
    expect(DirectSave.safeParse(base).success).toBe(true);
    for (const options of [[], [{ ...option, premium: 0 }], [{ ...option, insurer: " " }]]) expect(DirectSave.safeParse({ ...base, options }).success).toBe(false);
    expect(DirectSave.safeParse({ ...base, nature: "endorsement" }).success).toBe(false);
    const ok = (client: unknown) => DirectCreate.safeParse({ ...base, client }).success;
    expect([ok({ id: randomUUID() }), ok({ leadId: randomUUID(), mobile: "", email: "" }), ok({ name: "Asha", mobile: "9000000001" }), ok({ name: "Asha" }), ok(undefined)]).toEqual([true, true, true, false, false]);
  });
  it("suggests the ticked quote, else the cheapest", () => {
    const list = [{ premium: 300 }, { premium: 100 }, { premium: 200, recommended: true }];
    expect(suggested(list)).toBe(list[2]);
    expect(suggested(list.slice(0, 2))).toBe(list[1]);
  });
  it("spots an insurer listed twice", () => {
    expect(repeated([{ insurer: "Star" }, { insurer: "Care" }])).toBeNull();
    expect(repeated([{ insurer: "Star" }, { insurer: " star " }])).toBe("star");
  });
  it("knows the category of every insurance a lead can ask for", () => {
    for (const p of LEAD_PRODUCTS.filter((x) => x !== "Fixed Deposit")) expect(RFQ_CATEGORIES.map((c) => c.value), p).toContain(categoryOfLead(p));
    expect(categoryOfLead("Fixed Deposit")).toBeNull();
  });
  it("leaves out a quote that is not offered, and tells the client our note", () => {
    const q = (insurer: string, premium: number, offered: boolean) => ({ id: insurer, insurer, status: "quoted", premium, offered, covers: [], recommended: false }) as unknown as QuoteView;
    const rfq = { policyType: "health", quotes: [q("Star", 100, false), q("Care", 200, true)], clientNote: "Pay before Friday", details: {}, covers: [] } as unknown as RfqView;
    expect(received(rfq.quotes).map((x) => x.insurer)).toEqual(["Care"]);
    expect(JSON.stringify(clientMail({ client: "Asha", sender: "R", firm: "F", rfq } as never))).toContain("Pay before Friday");
  });
  it("is named as a quotation in the timeline", () => {
    expect([describeRfqEvent("insurance_rfq.create", { direct: true })[0].label, describeRfqEvent("insurance_rfq.update", { direct: true })[0].label]).toEqual(["Quotation entered", "Quotation edited"]);
  });
});

describe.skipIf(!TEST_DB)("quotations — database", () => {
  const [on, off, pkg, client] = Array.from({ length: 4 }, () => randomUUID());
  const owner: Record<string, string> = { [on]: randomUUID(), [off]: randomUUID() };
  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  const q = (t: any) => withSystem((tx) => tx.execute(t));
  const rows = async (t: any) => (await q(t)).rows as any[];
  const as = (t: string, roles = ["owner"]) => { session = { tenantId: t, userId: owner[t], branchId: null, roles, permissions: null, email: "", name: "U" }; };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    await q(sql`INSERT INTO packages (id, key, name) VALUES (${pkg}::uuid, ${"dq-" + pkg.slice(0, 6)}, 'Dq')`);
    for (const t of [on, off]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Dq', 'Dq', ${"ARN-DQ-" + t.slice(0, 6)})`);
      await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status, feature_flags_override)
                  VALUES (${t}::uuid, ${pkg}::uuid, 'dq', 'active', ${JSON.stringify(t === on ? { insuranceRfq: true, insuranceJourneys: true, insuranceLeads: true } : {})}::jsonb)`);
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${owner[t]}::uuid, ${t}::uuid, ${"dq-" + owner[t].slice(0, 8) + "@t.in"}, 'U', ARRAY['owner']::text[], 'active')`);
    }
    await q(sql`INSERT INTO investors (id, tenant_id, name, phone) VALUES (${client}::uuid, ${on}::uuid, 'Test Client', '9000000001')`);
  }, 90_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of [on, off]) {
      for (const table of ["insurance_rfq_quotes", "insurance_rfqs", "notifications", "events_outbox", "activities", "tasks", "blueprint_stage_history", "blueprint_instances", "client_opportunities", "lead_stage_history", "lead_blueprint_instances", "leads", "investors", "families", "users", "subscriptions"]) {
        await q(sql`DELETE FROM ${sql.raw(table)} WHERE tenant_id = ${t}::uuid`).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM packages WHERE id = ${pkg}::uuid`).catch(() => {});
  }, 60_000);

  const send = async (mod: Promise<any>, method: "POST" | "PUT", body: unknown, id?: string) => {
    const { NextRequest } = await import("next/server");
    const res = await (await mod)[method](new NextRequest("http://localhost/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
    return { status: res.status as number, body: await res.json() };
  };
  const create = (body: object) => send(import("@/app/api/insurance/quotations/route"), "POST", body);
  const edit = (id: string, body: object) => send(import("@/app/api/insurance/quotations/[id]/route"), "PUT", body, id);
  const act = (id: string, body: object) => send(import("@/app/api/opportunities/[id]/rfq/route"), "POST", body, id);
  const stage = async (id: string) => (await rows(sql`SELECT current_stage_key AS k FROM blueprint_instances WHERE subject_type = 'opportunity' AND subject_id = ${id}::uuid`))[0].k;
  const quotes = (id: string) => rows(sql`SELECT q.* FROM insurance_rfq_quotes q JOIN insurance_rfqs r ON r.id = q.rfq_id WHERE r.opportunity_id = ${id}::uuid ORDER BY q.insurer`);
  const motor = (o: object = {}) => ({
    policyType: "motor", nature: "new", plan: "Private car", idv: 500000, validTill: addDays(istToday(), 7), clientNote: "Pay before Friday",
    options: [{ insurer: "Star", premium: 12000, terms: { od: "7000", tp: "5000" }, covers: ["Zero dep"] }, { insurer: "Care", premium: 11000 }], ...o,
  });
  let id = "";

  it("is made at the Quotation step, numbered QT, with the cheapest suggested", async () => {
    as(on);
    const r = await create({ ...motor(), client: { id: client, email: "test.client@example.com" } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    id = r.body.opportunityId;
    expect(r.body.quotes.map((x: any) => x.insurer).sort()).toEqual(["Care", "Star"]);
    const [rfq] = await rows(sql`SELECT * FROM insurance_rfqs WHERE opportunity_id = ${id}::uuid`);
    expect(rfq).toMatchObject({ direct: true, plan: "Private car", client_note: "Pay before Friday", shared_at: null });
    expect(rfq.rfq_no).toMatch(/^QT-\d{4}-0001$/);
    expect(rfq.details).toEqual({ idv: "500000" });
    expect((await quotes(id)).map((x) => [x.insurer, x.status, Number(x.premium), x.recommended, x.asked_at])).toEqual([["Care", "quoted", 11000, true, null], ["Star", "quoted", 12000, false, null]]);
    expect(await stage(id)).toBe("gi_quotation");
    const [c] = await rows(sql`SELECT phone, email FROM investors WHERE id = ${client}::uuid`);
    expect(c).toEqual({ phone: "9000000001", email: "test.client@example.com" });
    expect(Number((await rows(sql`SELECT expected_value FROM client_opportunities WHERE id = ${id}::uuid`))[0].expected_value)).toBe(11000);
  }, 60_000);

  it("is on the Quotations page, not on the RFQ page", async () => {
    const { withTenant } = await import("@/db/client");
    const { loadQuotationRows } = await import("@/lib/insurance/rfq/quotations");
    const { loadRfqRows } = await import("@/lib/insurance/rfq/list");
    const [made, asked] = await withTenant(on, async (tx) => [await loadQuotationRows(tx, session, false), await loadRfqRows(tx, session)] as const);
    expect(made.map((r) => [r.opportunityId, r.direct, r.options.length])).toEqual([[id, true, 2]]);
    expect(asked).toEqual([]);
  }, 60_000);

  it("is edited until the client has it", async () => {
    const before = await quotes(id);
    const r = await edit(id, motor({ options: [{ insurer: "Star", premium: 12500, recommended: true }, { insurer: "Niva", premium: 9000 }] }));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const after = await quotes(id);
    expect(after.map((x) => [x.insurer, Number(x.premium), x.recommended])).toEqual([["Niva", 9000, false], ["Star", 12500, true]]);
    expect(after.find((x) => x.insurer === "Star").id).toBe(before.find((x) => x.insurer === "Star").id);
    expect((await edit(id, motor({ policyType: "term" }))).status).toBe(400);
    expect((await edit(id, motor({ options: [{ insurer: "Star", premium: 1 }, { insurer: "STAR", premium: 2 }] }))).body.error).toContain("twice");
    expect((await edit(id, motor({ validTill: "2020-01-01" }))).status).toBe(400);

    expect((await act(id, { do: "shared" })).status).toBe(200);
    expect(await stage(id)).toBe("gi_review");
    expect((await edit(id, motor())).status).toBe(409);
  }, 60_000);

  it("keeps a lead's client for when it is converted", async () => {
    const lead = randomUUID();
    await q(sql`INSERT INTO leads (id, tenant_id, name, phone, stage, source, owner_id, insurance_product) VALUES (${lead}::uuid, ${on}::uuid, 'Test Lead', '9000000002', 'new', 'manual', ${owner[on]}::uuid, 'Life / Term')`);
    const r = await create({ policyType: "term", nature: "new", sumInsured: 10000000, client: { leadId: lead }, options: [{ insurer: "LifeCo", premium: 15000 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const [l] = await rows(sql`SELECT stage, client_investor_id, converted_investor_id FROM leads WHERE id = ${lead}::uuid`);
    expect(l).toMatchObject({ stage: "proposal_sent", converted_investor_id: null });
    const [o] = await rows(sql`SELECT investor_id, product FROM client_opportunities WHERE id = ${r.body.opportunityId}::uuid`);
    expect(o).toEqual({ investor_id: l.client_investor_id, product: "life_insurance" });
    expect(await stage(r.body.opportunityId)).toBe("li_quotation");
    // A second one goes to the same client.
    const again = await create({ policyType: "health", nature: "new", client: { leadId: lead }, options: [{ insurer: "Star", premium: 9000 }] });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect((await rows(sql`SELECT investor_id FROM client_opportunities WHERE id = ${again.body.opportunityId}::uuid`))[0].investor_id).toBe(l.client_investor_id);
  }, 60_000);

  it("adds someone new, and refuses a mobile that is already a client's", async () => {
    const r = await create({ ...motor(), client: { name: "New Person", mobile: "90000 00003" } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await create({ ...motor(), client: { name: "Copy Person", mobile: "9000000003" } })).status).toBe(409);
  }, 60_000);

  it("is made from an RFQ with only the quotes picked", async () => {
    const made = await send(import("@/app/api/insurance/rfq/route"), "POST", { client: { id: client }, policyType: "motor", nature: "new", insurers: [{ insurer: "Star" }, { insurer: "Care" }, { insurer: "Niva" }] });
    expect(made.status, JSON.stringify(made.body)).toBeLessThan(300);
    const opp = made.body.opportunityId as string;
    const { withTenant } = await import("@/db/client");
    const { offerableRfqs } = await import("@/lib/insurance/rfq/direct");
    const list = () => withTenant(on, (tx) => offerableRfqs(tx, session));
    expect(await list()).toEqual([]);
    const [care, niva, star] = await quotes(opp);
    for (const [x, premium] of [[star, 300], [care, 100]] as const) expect((await act(opp, { do: "reply", quoteId: x.id, status: "quoted", premium })).status).toBe(200);
    expect((await list()).map((x) => [x.opportunityId, x.quotes.map((y) => y.insurer)])).toEqual([[opp, ["Care", "Star"]]]);

    const offer = (quoteIds: string[]) => create({ from: "rfq", opportunityId: opp, quoteIds, recommendedId: null, validTill: addDays(istToday(), 7), clientNote: "Hi" });
    expect((await offer([niva.id])).status).toBe(400);
    expect((await offer([star.id])).status).toBe(200);
    expect((await quotes(opp)).map((x) => [x.insurer, x.offered, x.recommended])).toEqual([["Care", false, false], ["Niva", true, false], ["Star", true, true]]);
    expect(await stage(opp)).toBe("gi_quotation");
    // Suggesting one that was left out puts it back in.
    expect((await act(opp, { do: "suggest", quoteId: care.id })).status).toBe(200);
    expect((await quotes(opp))[0]).toMatchObject({ insurer: "Care", offered: true, recommended: true });
    expect((await edit(opp, motor())).status).toBe(404);
    expect((await act(opp, { do: "shared" })).status).toBe(200);
    expect(await list()).toEqual([]);
  }, 60_000);

  it("is not there for a firm without the module, or a role that may not quote", async () => {
    as(off);
    expect((await create({ ...motor(), client: { id: client } })).status).toBe(404);
    as(on, ["marketing"]);
    expect((await create({ ...motor(), client: { id: client } })).status).toBe(403);
    expect((await edit(id, motor())).status).toBe(403);
  }, 60_000);
});
