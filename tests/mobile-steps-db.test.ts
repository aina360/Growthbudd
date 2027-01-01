/**
 * Against the database: the app's "Pending steps" lists each open journey once,
 * under the lead or the client it became; what waits for a later day is not
 * pending; nobody sees a lead or client that is not in their own lists.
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

describe.skipIf(!TEST_DB)("pending steps in the app", () => {
  const tenant = crypto.randomUUID();
  const [owner, a, b] = [1, 2, 3].map(() => crypto.randomUUID());
  let q: (t: any) => Promise<any>;
  let sql: typeof import("drizzle-orm").sql;
  const as = (userId: string, role: string) => { state.session = { userId, tenantId: tenant, branchId: null, roles: [role], permissions: null, mobile: true }; };
  const get = async (qs = "") => {
    const { GET } = await import("@/app/api/mobile/steps/route");
    const res = await GET(new NextRequest(`http://localhost/api/mobile/steps?${qs}`));
    expect(res.status).toBe(200);
    return res.json();
  };
  const names = (r: any) => r.rows.map((x: any) => x.name);
  const lead = async (name: string, stage: string, who: string, o: { days?: number; followUp?: string; client?: string; lost?: string } = {}) => {
    const id = crypto.randomUUID();
    await q(sql`INSERT INTO leads (id, tenant_id, name, phone, stage, source, owner_id, stage_changed_at, next_follow_up_at, converted_investor_id, lost_reason)
      VALUES (${id}::uuid, ${tenant}::uuid, ${name}, '9876500000', ${stage}, 'other', ${who}::uuid, now() - make_interval(days => ${o.days ?? 1}::int),
              now() + ${o.followUp ?? null}::interval, ${o.client ?? null}::uuid, ${o.lost ?? null})`);
    return id;
  };
  const client = async (name: string, who: string, status = "active") => {
    const id = crypto.randomUUID();
    await q(sql`INSERT INTO investors (id, tenant_id, name, status, rm_id) VALUES (${id}::uuid, ${tenant}::uuid, ${name}, ${status}, ${who}::uuid)`);
    return id;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    const { withSystem } = await import("@/db/client");
    ({ sql } = await import("drizzle-orm"));
    q = (t) => withSystem((tx) => tx.execute(t));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Steps', 'Steps', ${"ARN-ST-" + tenant.slice(0, 8)})`);
    for (const [id, name, role] of [[owner, "Owner", "owner"], [a, "Asha", "rm"], [b, "Bala", "rm"]]) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${tenant}::uuid, ${`${id.slice(0, 8)}@example.test`}, ${name}, ARRAY[${role}]::text[], 'active')`);
    }
    await lead("Old new", "new", a, { days: 9 });
    await lead("Fresh new", "new", a, { days: 1 });
    await lead("Call due", "call_back_later", a, { days: 3, followUp: "-1 hour" });
    await lead("Call next week", "call_back_later", a, { days: 3, followUp: "7 days" });
    const met = await lead("Meeting ahead", "meeting_scheduled", a, { days: 2 });
    await q(sql`INSERT INTO review_meetings (id, tenant_id, lead_id, rm_id, meeting_type, meeting_mode, meeting_date, status) VALUES (gen_random_uuid(), ${tenant}::uuid, ${met}::uuid, ${a}::uuid, 'discovery_call', 'phone', now() + interval '2 days', 'scheduled')`);
    await lead("Meeting over", "meeting_scheduled", a, { days: 2 });
    await lead("Closed", "not_qualified", a);
    await lead("Trashed", "new", a, { lost: "__deleted__" });
    // The step comes from the journey record; the lead's own column stays at the step it converted on.
    const blueprint = crypto.randomUUID();
    await q(sql`INSERT INTO blueprint_definitions (id, tenant_id, module_name, blueprint_name) VALUES (${blueprint}::uuid, ${tenant}::uuid, 'leads', 'Journey')`);
    await q(sql`INSERT INTO blueprint_stages (tenant_id, blueprint_id, stage_key, stage_name, stage_order) VALUES (${tenant}::uuid, ${blueprint}::uuid, 'ucc_create', 'UCC Create', 21)`);
    const journey = async (leadId: string, step: string, days = 1) => q(sql`INSERT INTO lead_blueprint_instances (tenant_id, lead_id, blueprint_id, current_stage_key, stage_entered_at)
      VALUES (${tenant}::uuid, ${leadId}::uuid, ${blueprint}::uuid, ${step}, now() - make_interval(days => ${days}::int))`);
    await journey(await lead("Lead name", "won_lead", a, { client: await client("Client name", a) }), "ucc_create", 5);
    await journey(await lead("Left", "won_lead", a, { client: await client("Exited client", a, "exited") }), "ucc_create");
    await journey(await lead("Finished", "won_lead", a, { client: await client("Active client", a) }), "add_in_review_sheet");
    // Brought in with the firm's old data: no journey on record, so an active client.
    await lead("Imported", "won_lead", a, { client: await client("Imported client", a) });
    await lead("Bala's lead", "new", b);
  }, 60_000);
  afterAll(async () => {
    if (!q) return;
    for (const t of ["lead_blueprint_instances", "blueprint_stages", "blueprint_definitions", "review_meetings", "leads", "investors", "users"]) await q(sql.raw(`DELETE FROM ${t} WHERE tenant_id = '${tenant}'`)).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("lists my open journeys, longest wait first, and a converted lead as its client", async () => {
    as(a, "rm");
    const r = await get();
    expect(names(r)).toEqual(["Old new", "Client name", "Call due", "Meeting over", "Fresh new"]);
    expect(r.total).toBe(5);
    expect(r.wider).toBe(false);
    const c = r.rows.find((x: any) => x.name === "Client name");
    expect(c).toMatchObject({ step: "ucc_create", stepName: "UCC Create", ownerName: "Asha" });
    expect(c.investorId).toBeTruthy();
    expect(r.steps.map((s: any) => [s.key, s.phase, s.pending, s.later])).toEqual([
      ["new", "lead", 2, 0], ["call_back_later", "lead", 1, 1], ["meeting_scheduled", "lead", 1, 1], ["ucc_create", "client", 1, 0],
    ]);
  });

  it("keeps what waits for a later day apart, soonest first", async () => {
    as(a, "rm");
    const r = await get("later=1");
    expect(names(r)).toEqual(["Meeting ahead", "Call next week"]);
    expect(r.rows.every((x: any) => Date.parse(x.until) > Date.now())).toBe(true);
    expect(r.total).toBe(2);
  });

  it("one step, and only within the person's own lists", async () => {
    as(a, "rm");
    expect(names(await get("step=new"))).toEqual(["Old new", "Fresh new"]);
    expect(names(await get("step=new&all=1"))).toEqual(["Old new", "Fresh new"]);
    as(b, "rm");
    expect(names(await get("all=1"))).toEqual(["Bala's lead"]);
    as(owner, "owner");
    const all = await get("step=new&all=1");
    expect(all.wider).toBe(true);
    expect(names(all).sort()).toEqual(["Bala's lead", "Fresh new", "Old new"]);
    expect((await get()).total).toBe(0);
    expect(await get("all=1&count=1")).toMatchObject({ rows: [], total: 6 });
  });
});
