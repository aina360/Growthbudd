/**
 * Against the database: the figures on the app's Home and above its Clients
 * list count exactly the rows they open, "See all" on a Home card brings the
 * whole group, and a new lead comes first in the Leads list.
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
}));

describe.skipIf(!TEST_DB)("the app's figures and the lists they open", () => {
  const tenant = crypto.randomUUID();
  const me = crypto.randomUUID();
  let q: (t: any) => Promise<any>;
  let sql: typeof import("drizzle-orm").sql;
  const get = async (load: Promise<any>, url: string) => {
    const res = await (await load).GET(new NextRequest(`http://localhost${url}`));
    expect([url, res.status]).toEqual([url, 200]);
    return res.json();
  };
  const clients = async (params: string) => {
    const r = await get(import("@/app/api/investors/route"), `/api/investors?${params}`);
    expect(r.rows.length).toBe(r.total);
    return r.total as number;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    const { withSystem } = await import("@/db/client");
    ({ sql } = await import("drizzle-orm"));
    q = (t) => withSystem((tx) => tx.execute(t));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Links', 'Links', ${"ARN-LK-" + tenant.slice(0, 8)})`);
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${me}::uuid, ${tenant}::uuid, ${`${me.slice(0, 8)}@example.test`}, 'Me', ARRAY['owner']::text[], 'active')`);
    // status, SIP, AUM, tier, days to the next review, KYC, merged away?
    const people: [string, string, number, number, string | null, number | null, string, boolean][] = [
      ["A", "active", 5000, 900000, "A", -3, "verified", false], ["B", "active", 0, 0, null, 10, "expired", false],
      ["C", "redemption_risk", 2500, 100000, "A", -3, "verified", false], ["D", "exited", 1000, 0, null, null, "verified", false],
      ["E", "dormant", 0, 5000, null, null, "pending", false], ["F", "active", 700, 0, "A", -9, "verified", true],
    ];
    const ids: string[] = people.map(() => crypto.randomUUID());
    for (const [i, [name, status, sip, aum, tier, review, kyc, merged]] of people.entries()) {
      await q(sql`INSERT INTO investors (id, tenant_id, name, pan, status, active_sip_amount, aum, service_tier, next_review_at, kyc_status, rm_id, merged_into_id)
        VALUES (${ids[i]}::uuid, ${tenant}::uuid, ${name}, ${`ABCPK${1000 + i}Z`}, ${status}, ${sip}, ${aum}, ${tier},
          CASE WHEN ${review}::int IS NULL THEN NULL ELSE now() + make_interval(days => ${review}::int) END, ${kyc}, ${me}::uuid, ${merged ? ids[0] : null}::uuid)`);
    }
    for (const [name, stage, hoursAgo, score] of [["Old hot", "contacted", 90, 95], ["Lost", "lost", 80, 0], ["Meeting", "meeting_done", 70, 60], ["Just added", "new", 0, 5]] as const) {
      await q(sql`INSERT INTO leads (id, tenant_id, name, phone, stage, source, owner_id, lead_score, created_at, next_follow_up_at)
        VALUES (gen_random_uuid(), ${tenant}::uuid, ${name}, '9876500000', ${stage}, 'other', ${me}::uuid, ${score}, now() - make_interval(hours => ${hoursAgo}::int),
          CASE ${name} WHEN 'Old hot' THEN now() - interval '3 days' WHEN 'Lost' THEN now() - interval '3 days' WHEN 'Meeting' THEN now() + interval '3 days' END)`);
    }
    for (let i = 1; i <= 7; i++) {
      await q(sql`INSERT INTO service_requests (id, tenant_id, ticket_no, type, channel, subject, description, status, assigned_to_user_id, sla_resolution_at, created_at)
        VALUES (gen_random_uuid(), ${tenant}::uuid, ${`SR-${tenant.slice(0, 6)}-${i}`}, 'other', 'phone', ${`Request ${i}`}, 'x', 'open', ${me}::uuid, now() - interval '1 day', now() - interval '9 days')`);
    }
    state.session = { userId: me, tenantId: tenant, branchId: null, roles: ["owner"], permissions: null, mobile: true };
  }, 90_000);
  afterAll(async () => {
    if (!q) return;
    for (const t of ["service_requests", "leads", "investors", "users"]) await q(sql.raw(`DELETE FROM ${t} WHERE tenant_id = '${tenant}'`)).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("opens the clients each chip counts", async () => {
    const k = await get(import("@/app/api/investors/kpis/route"), "/api/investors/kpis");
    expect(k.totalActive).toBe(2);
    for (const [value, params] of [
      [k.totalActive, "status=active"], [k.tierA, "status=active&tier_a=1"], [k.reviewsDue, "status=active&reviews_due=1"],
      [k.kycExpiring, "status=active&kyc_expiring=1"], [k.nomineeMissing, "status=active&no_nominee=1"], [k.dormant, "status=active&dormant=1"],
    ] as const) expect([params, await clients(params)]).toEqual([params, value]);
    // Monthly SIP and AUM: the clients whose amounts make up the figure, largest first.
    const sip = await get(import("@/app/api/investors/route"), "/api/investors?alive=1&sip=active&sort=sip&dir=desc");
    expect(sip.rows.map((r: any) => r.name)).toEqual(["A", "C"]);
    expect(sip.rows.reduce((n: number, r: any) => n + Number(r.activeSipAmount), 0)).toBe(k.sipBook);
    const aum = await get(import("@/app/api/investors/route"), "/api/investors?alive=1&aum_min=1&sort=aum&dir=desc");
    expect(aum.rows.reduce((n: number, r: any) => n + Number(r.aum), 0)).toBe(k.totalAum);
  }, 90_000);

  it("opens the clients and open leads Home counts", async () => {
    const home = await get(import("@/app/api/dashboard/home/route"), "/api/dashboard/home");
    const kpi = (key: string) => home.kpis.find((x: any) => x.key === key).value;
    expect(kpi("clients")).toBe(3);
    expect(await clients("status=active,redemption_risk")).toBe(3);
    const open = await get(import("@/app/api/leads/route"), `/api/leads?open=1&owner=${me}`);
    expect([kpi("leadsOpen"), open.total]).toEqual([3, 3]);
    const due = await get(import("@/app/api/leads/route"), `/api/leads?open=due&owner=${me}`);
    expect([home.worklist.find((w: any) => w.key === "followupsDue").count, due.leads.map((l: any) => l.name)]).toEqual([1, ["Old hot"]]);
  }, 90_000);

  it("puts the lead just added first", async () => {
    const r = await get(import("@/app/api/leads/route"), `/api/leads?sort=created&dir=desc&owner=${me}`);
    expect(r.leads.map((l: any) => l.name)).toEqual(["Just added", "Meeting", "Lost", "Old hot"]);
  }, 60_000);

  it("brings the whole group behind See all", async () => {
    const url = "/api/command-center";
    const short = (await get(import("@/app/api/command-center/route"), url)).groups.find((g: any) => g.key === "sla_breach");
    expect([short.count, short.items.length]).toEqual([7, 5]);
    const full = (await get(import("@/app/api/command-center/route"), `${url}?group=sla_breach`)).groups;
    expect(full.map((g: any) => [g.key, g.count, g.items.length])).toEqual([["sla_breach", 7, 7]]);
  }, 90_000);
});
