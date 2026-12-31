/** Insurance leads against a database: status, conversion to a client, and the follow-up bell. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { INSURANCE_DESK_PERMISSIONS } from "@/lib/auth/insurance-desk";

const TEST_DB = process.env.TEST_DATABASE_URL;
let session: any = null;
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => session, getSession: async () => session }));

describe.skipIf(!TEST_DB)("insurance leads — database", () => {
  const [on, off, pkg] = Array.from({ length: 3 }, () => randomUUID());
  const firm: Record<string, { admin: string; agent: string }> = {
    [on]: { admin: randomUUID(), agent: randomUUID() }, [off]: { admin: randomUUID(), agent: randomUUID() },
  };
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  const q = (t: any) => withSystem((tx) => tx.execute(t));
  const one = async (t: any) => (await q(t)).rows[0] as any;
  const as = (t: string, who: "admin" | "agent" = "admin") => {
    session = { tenantId: t, userId: firm[t][who], branchId: null, roles: [who === "admin" ? "owner" : "insurance_team"], permissions: who === "agent" ? INSURANCE_DESK_PERMISSIONS : null, email: "", name: "U" };
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    await q(sql`INSERT INTO packages (id, key, name) VALUES (${pkg}::uuid, ${"il-" + pkg.slice(0, 6)}, 'Il')`);
    for (const t of [on, off]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Il', 'Il', ${"ARN-IL-" + t.slice(0, 6)})`);
      await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status, feature_flags_override)
                  VALUES (${t}::uuid, ${pkg}::uuid, 'il', 'active', ${JSON.stringify(t === on ? { insuranceLeads: true } : {})}::jsonb)`);
      for (const [u, role] of [[firm[t].admin, "owner"], [firm[t].agent, "insurance_team"]]) {
        await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status)
                    VALUES (${u}::uuid, ${t}::uuid, ${"il-" + u.slice(0, 8) + "@t.in"}, 'U', ARRAY[${role}]::text[], 'active')`);
      }
    }
  }, 90_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of [on, off]) {
      for (const table of ["notifications", "communications", "consents", "events_outbox", "activities", "tasks", "lead_stage_history", "lead_blueprint_instances", "leads", "insurance_policies", "investors", "families", "users", "subscriptions"]) {
        await q(sql`DELETE FROM ${sql.raw(table)} WHERE tenant_id = ${t}::uuid`).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM packages WHERE id = ${pkg}::uuid`).catch(() => {});
  }, 60_000);

  const call = async (path: string, id: string | null, body: unknown, method: "POST" | "PATCH" = "POST") => {
    const { NextRequest } = await import("next/server");
    const mod: any = await (path === "create" ? import("@/app/api/leads/route")
      : path === "edit" ? import("@/app/api/leads/[id]/route")
      : path === "status" ? import("@/app/api/leads/[id]/insurance-status/route")
      : path === "import" ? import("@/app/api/leads/import/commit/route")
      : path === "advance" ? import("@/app/api/leads/[id]/blueprint/advance/route")
      : import("@/app/api/leads/[id]/convert/route"));
    const req = new NextRequest("http://localhost/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const res = await mod[method](req, { params: Promise.resolve({ id }) });
    return { status: res.status, json: await res.json() };
  };
  const phone = () => "9" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0");
  const make = async (t: string, extra: object = {}) => {
    const r = await call("create", null, { name: "Asha Test", phone: phone(), source: "referral", insuranceProduct: "Health", ...extra });
    expect(r.status, JSON.stringify(r.json)).toBeLessThan(300);
    return (await one(sql`SELECT * FROM leads WHERE tenant_id = ${t}::uuid ORDER BY created_at DESC LIMIT 1`));
  };

  it("saves the product for a firm with the switch and ignores it for others", async () => {
    as(on, "agent");
    const l = await make(on, { companyName: "Test Mills" });
    expect(l).toMatchObject({ insurance_product: "Health", policy_nature: "New", company_name: "Test Mills", pipeline: "insurance", owner_id: firm[on].agent });
    as(off);
    const o = await make(off, { companyName: "Test Mills" });
    expect(o).toMatchObject({ insurance_product: null, policy_nature: null, company_name: null, pipeline: "mf" });
    expect((await call("status", o.id, { status: "contacted" })).status).toBe(404);
  });

  it("sends nothing to a lead who asked not to be contacted, before or after they become a client", async () => {
    as(on);
    const l = await make(on, { email: "asha@c.test" });
    const { composeAndSendEmail } = await import("@/lib/comms/compose"), { dispatch } = await import("@/lib/comms/pipeline");
    const mail = () => withTenant(on, (tx) => composeAndSendEmail(tx, { tenantId: on, subject: "Hello", body: "Dear Asha", category: "transactional", recipient: "asha@c.test", recipientName: "Asha", leadId: l.id, actorUserId: firm[on].admin }));
    expect((await mail()).reason).not.toBe("skipped_consent");
    expect((await call("edit", l.id, { doNotContact: true }, "PATCH")).status).toBe(200);
    expect(await mail()).toMatchObject({ status: "skipped", reason: "skipped_consent" });
    await withTenant(on, (tx) => dispatch(tx, { tenantId: on, leadId: l.id, channel: "whatsapp", category: "transactional", freeformText: "Hello", recipient: l.phone } as never));
    expect(await one(sql`SELECT status, status_reason FROM communications WHERE tenant_id = ${on}::uuid AND channel = 'whatsapp'`)).toMatchObject({ status: "skipped_consent", status_reason: expect.stringContaining("not to be contacted") });
    const done = await call("convert", l.id, {});
    expect(done.status, JSON.stringify(done.json)).toBe(201);
    expect((await q(sql`SELECT c.channel, c.scope, c.status FROM consents c JOIN leads l ON l.converted_investor_id = c.investor_id WHERE l.id = ${l.id}::uuid ORDER BY 1`)).rows).toEqual(["call", "email", "sms", "whatsapp"].map((channel) => ({ channel, scope: "all", status: "revoked" })));
    // Another firm's lead has no such setting.
    as(off); const o = await make(off);
    await call("edit", o.id, { doNotContact: true }, "PATCH");
    expect(await one(sql`SELECT do_not_contact FROM leads WHERE id = ${o.id}::uuid`)).toEqual({ do_not_contact: false });
  }, 60_000);

  it("leaves out an imported row that is already an open lead, and reads Do not contact", async () => {
    const mapping = { N: "name", M: "phone", E: "email", D: "doNotContact", P: "insuranceProduct" };
    const open = phone(), lost = phone(), twice = phone();
    as(on);
    await make(on, { phone: open });
    const gone = await make(on, { phone: lost });
    await call("status", gone.id, { status: "lost", reason: "Premium too high" });
    const rows = [
      { N: "Open Again", M: `+91 ${open}`, P: "Health" }, { N: "Lost Before", M: lost, P: "Motor", D: "Yes" },
      { N: "First", M: twice, E: "First@C.test" }, { N: "Same Mobile", M: twice }, { N: "Same Mail", M: phone(), E: " first@c.test" }, { N: "No Details" }, { N: "No Details" },
    ];
    const r = await call("import", null, { mapping, rows });
    expect(r.json).toMatchObject({ inserted: 4, skipped: 3, errored: 0 });
    expect(r.json.errors.map((e: any) => e.rowIndex)).toEqual([0, 3, 4]);
    expect(await one(sql`SELECT do_not_contact, phone_normalized FROM leads WHERE tenant_id = ${on}::uuid AND name = 'Lost Before'`)).toEqual({ do_not_contact: true, phone_normalized: lost });
    as(off);
    expect((await call("import", null, { mapping, rows })).json).toMatchObject({ inserted: 7, skipped: 0, errored: 0 });
  }, 60_000);

  it("moves the status by hand, needs a reason for lost, and has no KYC step", async () => {
    as(on);
    const l = await make(on);
    const now = () => one(sql`SELECT stage, lost_reason, lost_at FROM leads WHERE id = ${l.id}::uuid`);
    expect((await call("status", l.id, { status: "qualified" })).status).toBe(200);
    expect(await now()).toMatchObject({ stage: "meeting_scheduled" });
    expect((await call("status", l.id, { status: "lost" })).status).toBe(400);
    expect((await call("status", l.id, { status: "junk" })).status).toBe(200);
    expect(await now()).toMatchObject({ stage: "not_qualified", lost_reason: "Duplicate or junk" });
    expect((await call("status", l.id, { status: "lost", reason: "Premium too high" })).status).toBe(200);
    expect(await now()).toMatchObject({ lost_reason: "Premium too high" });
    expect((await call("status", l.id, { status: "follow_up" })).status).toBe(200);
    expect(await now()).toEqual({ stage: "contact_in_future", lost_reason: null, lost_at: null });
    for (const toStageKey of ["kyc_validated", "won_lead"]) {
      expect((await call("advance", l.id, { toStageKey, force: true })).status).toBe(409);
    }
    expect((await one(sql`SELECT count(*)::int AS n FROM tasks WHERE tenant_id = ${on}::uuid`)).n).toBe(0);
  });

  it("becomes a client from New with only a name, notes and tasks along", async () => {
    as(on);
    const l = await make(on, { companyName: "Test Mills", insuranceProduct: "Marine Cargo" });
    await q(sql`INSERT INTO activities (tenant_id, subject_type, subject_id, kind, notes) VALUES (${on}::uuid, 'lead', ${l.id}::uuid, 'note', 'Asked for a quote')`);
    await q(sql`INSERT INTO tasks (tenant_id, type, title, subject_type, subject_id, related_lead_id, assignee_id) VALUES (${on}::uuid, 'follow_up', 'Send quote', 'lead', ${l.id}::uuid, ${l.id}::uuid, ${firm[on].agent}::uuid)`);
    const r = await call("convert", l.id, { clientName: "Test Mills", investorCategory: "corporate" });
    expect(r.status, JSON.stringify(r.json)).toBeLessThan(300);
    const c = await one(sql`SELECT name, pan, notes, status FROM investors WHERE id = ${r.json.investorId}::uuid`);
    expect(c.name).toBe("Test Mills");
    expect(c.notes).toContain("Contact person: Asha Test");
    expect(await one(sql`SELECT stage, converted_investor_id FROM leads WHERE id = ${l.id}::uuid`)).toEqual({ stage: "won_lead", converted_investor_id: r.json.investorId });
    expect((await one(sql`SELECT subject_type, subject_id FROM activities WHERE notes = 'Asked for a quote' AND tenant_id = ${on}::uuid`))).toEqual({ subject_type: "investor", subject_id: r.json.investorId });
    expect((await one(sql`SELECT related_investor_id, related_lead_id FROM tasks WHERE title = 'Send quote' AND tenant_id = ${on}::uuid`))).toEqual({ related_investor_id: r.json.investorId, related_lead_id: l.id });

    // The same person asks again: linked, never a twin.
    const again = await make(on);
    await call("status", again.id, { status: "junk" }); // closed by mistake: converting takes the reason off
    const linked = await call("convert", again.id, { linkInvestorId: r.json.investorId });
    expect(linked.json.investorId).toBe(r.json.investorId);
    expect(await one(sql`SELECT stage, lost_reason, lost_at FROM leads WHERE id = ${again.id}::uuid`)).toEqual({ stage: "won_lead", lost_reason: null, lost_at: null });
    expect((await one(sql`SELECT count(*)::int AS n FROM investors WHERE tenant_id = ${on}::uuid AND email IS DISTINCT FROM 'asha@c.test'`)).n).toBe(1);
    // Another firm's client, or an ordinary lead, cannot be linked this way.
    as(off);
    const plain = await make(off);
    expect((await call("convert", plain.id, { linkInvestorId: r.json.investorId })).status).toBe(400);
  });

  it("the insurance desk converts its own lead and can open the client", async () => {
    as(on, "agent");
    const l = await make(on, { name: "Desk Test" });
    const r = await call("convert", l.id, {});
    expect(r.status, JSON.stringify(r.json)).toBeLessThan(300);
    const { loadViewableInvestor } = await import("@/lib/investors/access");
    expect(await withTenant(on, (tx) => loadViewableInvestor(tx, session, r.json.investorId))).toMatchObject({ name: "Desk Test" });
  });

  it("keeps a lead already in the investment steps off the insurance path", async () => {
    as(on);
    const l = await make(on, { insuranceProduct: undefined });
    await q(sql`UPDATE leads SET stage = 'documents_pending' WHERE id = ${l.id}::uuid`);
    expect((await call("edit", l.id, { insuranceProduct: "Health" }, "PATCH")).status).toBe(409);
    await q(sql`UPDATE leads SET stage = 'new' WHERE id = ${l.id}::uuid`);
    expect((await call("edit", l.id, { insuranceProduct: "Health" }, "PATCH")).status).toBe(200);
    expect(await one(sql`SELECT insurance_product, policy_nature, pipeline FROM leads WHERE id = ${l.id}::uuid`)).toEqual({ insurance_product: "Health", policy_nature: "New", pipeline: "insurance" });
    expect((await call("edit", l.id, { insuranceProduct: null }, "PATCH")).status).toBe(200);
    expect(await one(sql`SELECT insurance_product, policy_nature, pipeline FROM leads WHERE id = ${l.id}::uuid`)).toEqual({ insurance_product: null, policy_nature: null, pipeline: "mf" });
  });

  it("opens a lead from the client page: one per product, and back to the same client", async () => {
    const { loadInsuranceCrossSell } = await import("@/lib/insurance/leads/cross-sell");
    const { loadViewableInvestor } = await import("@/lib/investors/access");
    const [c, wife, fam] = [randomUUID(), randomUUID(), randomUUID()];
    const add = (id: string, name: string, rm: string | null) => q(sql`INSERT INTO investors (id, tenant_id, name, phone, email, rm_id, family_id, status)
      VALUES (${id}::uuid, ${on}::uuid, ${name}, ${phone()}, 'cs@t.in', ${rm}::uuid, ${fam}::uuid, 'active')`);
    await q(sql`INSERT INTO families (id, tenant_id, head_name) VALUES (${fam}::uuid, ${on}::uuid, 'Cs Family')`);
    await add(c, "Cross Sell Test", firm[on].agent);
    await add(wife, "Cross Sell Spouse", null);
    const policy = (who: string, type: string, status: string) => q(sql`INSERT INTO insurance_policies (tenant_id, investor_id, insurer, plan_name, policy_type, status)
      VALUES (${on}::uuid, ${who}::uuid, 'Test Insurer', 'Test Plan', ${type}, ${status})`);
    await policy(wife, "health", "active");
    await policy(c, "term", "lapsed");
    as(on);
    const card = () => withTenant(on, async (tx) => loadInsuranceCrossSell(tx, session, (await loadViewableInvestor(tx, session, c))!));
    const before = (await card())!;
    expect(before.held).toEqual([{ product: "Health", family: true }]);
    expect(before.offers.map((o) => [o.product, o.lead])).toEqual([["Life / Term", null], ["Personal Accident", null], ["Super Top Up", null], ["Householder", null]]);

    const ask = { name: "Typed name", phone: "9000000000", source: "existing_client", insuranceProduct: "Life / Term", clientInvestorId: c };
    const r = await call("create", null, ask);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    // The client's own name goes on it, and it is with the client's RM.
    expect(await one(sql`SELECT name, email, owner_id, client_investor_id, source, pipeline FROM leads WHERE id = ${r.json.id}::uuid`))
      .toEqual({ name: "Cross Sell Test", email: "cs@t.in", owner_id: firm[on].agent, client_investor_id: c, source: "existing_client", pipeline: "insurance" });
    expect((await call("create", null, ask)).status).toBe(409);
    expect((await card())!.offers[0].lead).toEqual({ id: r.json.id, status: "New", canOpen: true });
    expect((await call("create", null, { ...ask, insuranceProduct: undefined })).status).toBe(400);

    const clients = async () => (await one(sql`SELECT count(*)::int AS n FROM investors WHERE tenant_id = ${on}::uuid`)).n;
    const n = await clients();
    expect((await call("convert", r.json.id, {})).json.investorId).toBe(c);
    expect(await clients()).toBe(n);
    expect((await card())!.offers[0].lead).toBeNull();

    // Another firm's client, or a firm without the switch, gets nothing linked.
    as(off);
    const o = await call("create", null, ask);
    expect(await one(sql`SELECT name, client_investor_id FROM leads WHERE id = ${o.json.id}::uuid`)).toEqual({ name: "Typed name", client_investor_id: null });
    await q(sql`UPDATE investors SET status = 'exited' WHERE id = ${c}::uuid`);
    as(on);
    expect(await card()).toBeNull();
  });

  it("rings once per follow-up date, from 9 in the morning, only for that firm", async () => {
    const { runLeadFollowUpScan } = await import("@/lib/insurance/leads/scan");
    const scan = (t: string, at: string) => withTenant(t, (tx) => runLeadFollowUpScan(tx, t, new Date(at)));
    as(on);
    await q(sql`UPDATE leads SET next_follow_up_at = NULL WHERE tenant_id IN (${on}::uuid, ${off}::uuid)`);
    const l = await make(on);
    await q(sql`UPDATE leads SET next_follow_up_at = '2026-12-31T05:00:00Z', owner_id = ${firm[on].agent}::uuid WHERE id = ${l.id}::uuid`);
    await q(sql`UPDATE leads SET next_follow_up_at = '2026-12-31T05:00:00Z' WHERE tenant_id = ${off}::uuid`);
    expect((await scan(on, "2026-12-31T03:00:00Z")).told).toBe(0); // 8:30 in India
    expect((await scan(on, "2026-12-31T04:00:00Z")).told).toBe(1);
    expect((await scan(on, "2027-01-01T04:00:00Z")).told).toBe(0); // told already
    expect((await scan(off, "2026-12-31T04:00:00Z")).told).toBe(0);
    await q(sql`UPDATE leads SET next_follow_up_at = '2027-01-01T05:00:00Z' WHERE id = ${l.id}::uuid`);
    expect((await scan(on, "2027-01-02T04:00:00Z")).told).toBe(1); // a new date rings again
    const rows = (await q(sql`SELECT user_id, title FROM notifications WHERE tenant_id = ${on}::uuid AND kind = 'lead.follow_up' ORDER BY created_at`)).rows;
    expect(rows).toEqual([{ user_id: firm[on].agent, title: "Lead follow-up today" }, { user_id: firm[on].agent, title: "Lead follow-up overdue" }]);
  });
});
