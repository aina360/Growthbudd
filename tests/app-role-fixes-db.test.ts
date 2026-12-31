/**
 * Against the database: what testing the app with every login turned up.
 * A branch head logs a call on an RM's client, a phone number is found however
 * it is typed, SIP Health counts SIPs (a daily one by the month), and a lost
 * lead that moves on is no longer lost.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const TEST_DB = process.env.TEST_DATABASE_URL;
const state = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => state.session }));
vi.mock("@/lib/auth/license", async (orig) => ({
  ...(await orig<object>()),
  loadTenantLicense: async () => ({ featureFlags: {}, allowedFields: null, allowedNav: null, restricted: false }),
  assertModuleEnabled: async () => {},
  assertActiveLicense: async () => {},
  assertInvestorQuota: async () => {},
}));

describe.skipIf(!TEST_DB)("the app, login by login", () => {
  const id = () => crypto.randomUUID();
  const tenant = id(), here = id(), away = id(), head = id(), rm = id(), other = id();
  const client = id(), awayClient = id(), lead = id();
  let q: (t: any) => Promise<any>;
  let sql: typeof import("drizzle-orm").sql;
  const as = (userId: string, role: string, branchId: string) =>
    (state.session = { userId, tenantId: tenant, branchId, roles: [role], permissions: null, mobile: true, name: role });
  const logCall = async (subjectId: string) => (await (await import("@/app/api/activities/route")).POST(new NextRequest("http://localhost/api/activities", {
    method: "POST", body: JSON.stringify({ subjectType: "investor", subjectId, kind: "call", direction: "outbound", status: "answered", notes: "Spoke" }),
  }))).status;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    const { withSystem } = await import("@/db/client");
    ({ sql } = await import("drizzle-orm"));
    q = (t) => withSystem((tx) => tx.execute(t));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Roles', 'Roles', ${"ARN-RL-" + tenant.slice(0, 8)})`);
    for (const [b, name] of [[here, "Ahmedabad"], [away, "Surat"]]) await q(sql`INSERT INTO branches (id, tenant_id, name, code) VALUES (${b}::uuid, ${tenant}::uuid, ${name}, ${name!.slice(0, 3).toUpperCase()})`);
    for (const [u, role, b] of [[head, "branch_head", here], [rm, "rm", here], [other, "rm", away]])
      await q(sql`INSERT INTO users (id, tenant_id, branch_id, email, name, roles, status) VALUES (${u}::uuid, ${tenant}::uuid, ${b}::uuid, ${`${u.slice(0, 8)}@example.test`}, ${role}, ARRAY[${role}]::text[], 'active')`);
    for (const [c, name, phone, owner, b] of [[client, "Pooja Shah", "98123 45610", rm, here], [awayClient, "Naina Rao", "9812345699", other, away]])
      await q(sql`INSERT INTO investors (id, tenant_id, branch_id, name, phone, status, rm_id) VALUES (${c}::uuid, ${tenant}::uuid, ${b}::uuid, ${name}, ${phone}, 'active', ${owner}::uuid)`);
    await q(sql`INSERT INTO leads (id, tenant_id, branch_id, name, phone, stage, source, owner_id, lost_reason, lost_at)
      VALUES (${lead}::uuid, ${tenant}::uuid, ${here}::uuid, 'Neha Trivedi', '9825011110', 'not_qualified', 'other', ${rm}::uuid, 'not interested', now())`);
  }, 90_000);
  afterAll(async () => {
    if (!q) return;
    await q(sql`UPDATE tenants SET deleted_at = now() WHERE id = ${tenant}::uuid`).catch(() => {});
    const { withSystem } = await import("@/db/client");
    await withSystem(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenant}, true)`);
      await tx.execute(sql`SELECT platform_purge_tenant(${tenant}::uuid)`);
    }).catch((e) => console.error("cleanup", e));
  }, 60_000);

  it("lets a branch head log a call on an RM's client, not on another branch's", async () => {
    as(head, "branch_head", here);
    expect(await logCall(client)).toBe(201);
    expect(await logCall(awayClient)).toBe(403);
    as(other, "rm", away);
    expect(await logCall(client)).toBe(403);
  });

  it("finds a phone however it is typed, and a lead's name in any order", async () => {
    as(rm, "rm", here);
    const leads = await import("@/app/api/leads/route"), clients = await import("@/app/api/investors/route");
    for (const typed of ["98250 11110", "+91 9825011110", "09825011110", "trivedi neha", "9825011110"]) {
      const r = await (await leads.GET(new NextRequest(`http://localhost/api/leads?q=${encodeURIComponent(typed)}`))).json();
      expect([typed, r.leads.map((l: any) => l.name)]).toEqual([typed, ["Neha Trivedi"]]);
    }
    for (const typed of ["9812345610", "09812345610", "+91 98123 45610", "98123 45610", "shah pooja"]) {
      const r = await (await clients.GET(new NextRequest(`http://localhost/api/investors?q=${encodeURIComponent(typed)}`))).json();
      expect([typed, r.rows.map((c: any) => c.name)]).toEqual([typed, ["Pooja Shah"]]);
    }
  });

  it("counts SIPs in SIP Health, a daily one by the month", async () => {
    for (const f of ["monthly", "daily"])
      await q(sql`INSERT INTO sips (id, tenant_id, investor_id, amount, frequency, status, start_date) VALUES (gen_random_uuid(), ${tenant}::uuid, ${client}::uuid, 100, ${f}, 'active', '2026-12-01')`);
    const entry = id();
    await q(sql`INSERT INTO business_entries (id, tenant_id, investor_id, client_name, rm_id, business_date, status, product_type) VALUES (${entry}::uuid, ${tenant}::uuid, ${client}::uuid, 'Pooja Shah', ${rm}::uuid, '2026-12-10', 'confirmed', 'mutual_fund')`);
    await q(sql`INSERT INTO business_entry_lines (id, tenant_id, entry_id, scheme_name, txn_type, amount, frequency) VALUES (gen_random_uuid(), ${tenant}::uuid, ${entry}::uuid, 'Fund', 'sip', 100, 'daily')`);
    const { withTenant } = await import("@/db/client");
    const { loadSipHealth } = await import("@/lib/finance/sip-health");
    const { monthlySipAmount } = await import("@/lib/metrics/sip");
    const h = await withTenant(tenant, (tx) => loadSipHealth(tx, "2026-12", { tenantId: tenant }));
    const daily = monthlySipAmount(100, "daily");
    expect(daily).toBeGreaterThan(1000);
    expect(h.liveSip.count).toBe(2);
    expect(h.liveSip.amount).toBeCloseTo(100 + daily, 0);
    expect(h.fresh.amount).toBeCloseTo(daily, 0);
    expect(h.freshNew).toBeCloseTo(daily, 0);
    const none = await withTenant(tenant, (tx) => loadSipHealth(tx, "2026-12", { tenantId: tenant, branchId: away }));
    expect(none.liveSip).toEqual({ amount: 0, count: 0 });
  });

  it("brings a converted lead's open tasks onto the client's page", async () => {
    as(rm, "rm", here);
    const asked = id(), task = id();
    await q(sql`INSERT INTO leads (id, tenant_id, branch_id, name, phone, stage, source, owner_id) VALUES (${asked}::uuid, ${tenant}::uuid, ${here}::uuid, 'Kiran Mehta', '9825022220', 'won_lead', 'other', ${rm}::uuid)`);
    await q(sql`INSERT INTO tasks (id, tenant_id, title, type, status, assignee_id, subject_type, subject_id) VALUES (${task}::uuid, ${tenant}::uuid, 'Collect cheque', 'other', 'open', ${rm}::uuid, 'lead', ${asked}::uuid)`);
    const { POST } = await import("@/app/api/leads/[id]/convert/route");
    const res = await POST(new NextRequest("http://localhost/x", { method: "POST", body: "{}" }), { params: Promise.resolve({ id: asked }) });
    expect(res.status).toBe(201);
    const { investorId } = await res.json();
    const [row] = (await q(sql`SELECT related_investor_id, related_lead_id, subject_type FROM tasks WHERE id = ${task}::uuid`)).rows;
    expect(row).toEqual({ related_investor_id: investorId, related_lead_id: asked, subject_type: "lead" });
  });

  it("clears the lost reason when a lost lead moves on", async () => {
    const { withTenant } = await import("@/db/client");
    const { transitionTo } = await import("@/lib/blueprints/engine");
    const moved = await withTenant(tenant, (tx) => transitionTo(tx, tenant, lead, "call_done", { systemBypass: true, suppressAutomations: true }));
    expect(moved.ok).toBe(true);
    const [row] = (await q(sql`SELECT stage, lost_reason, lost_at FROM leads WHERE id = ${lead}::uuid`)).rows;
    expect(row).toEqual({ stage: "call_done", lost_reason: null, lost_at: null });
  });
});
