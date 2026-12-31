/**
 * Against the database: the app's "by team member" counts (?team=1 on the task,
 * lead and opportunity lists) are what a tap on that person lists, whoever is
 * chosen now; nobody is counted without the firm's switch.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const TEST_DB = process.env.TEST_DATABASE_URL;
const state = vi.hoisted(() => ({ session: null as any, flags: {} as Record<string, unknown> }));
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => state.session }));
vi.mock("@/lib/auth/license", async (orig) => ({
  ...(await orig<object>()),
  loadTenantLicense: async () => ({ featureFlags: state.flags, allowedFields: null, allowedNav: null, restricted: false }),
  assertModuleEnabled: async () => {},
}));

describe.skipIf(!TEST_DB)("counts by team member", () => {
  const tenant = crypto.randomUUID();
  const [owner, a, b, left] = [1, 2, 3, 4].map(() => crypto.randomUUID());
  let q: (t: any) => Promise<any>;
  let sql: typeof import("drizzle-orm").sql;
  const get = async (module: "tasks" | "leads" | "opportunities", qs: string) => {
    const { GET } = module === "tasks" ? await import("@/app/api/tasks/route") : module === "leads" ? await import("@/app/api/leads/route") : await import("@/app/api/opportunities/route");
    const res = await GET(new NextRequest(`http://localhost/api/${module}?${qs}`));
    expect(res.status).toBe(200);
    return res.json();
  };
  const counts = (r: any) => Object.fromEntries(r.team.map((x: any) => [x.id, x.count]));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    const { withSystem } = await import("@/db/client");
    ({ sql } = await import("drizzle-orm"));
    q = (t) => withSystem((tx) => tx.execute(t));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Team', 'Team', ${"ARN-TC-" + tenant.slice(0, 8)})`);
    for (const [id, name, role, status] of [[owner, "Owner", "owner", "active"], [a, "Asha", "rm", "active"], [b, "Bala", "rm", "active"], [left, "Leena", "rm", "suspended"]]) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${tenant}::uuid, ${`${id.slice(0, 8)}@example.test`}, ${name}, ARRAY[${role}]::text[], ${status})`);
    }
    for (const [who, title, status] of [[a, "One", "open"], [a, "Two", "open"], [a, "Done", "completed"], [b, "Three", "open"], [left, "Four", "open"]]) {
      await q(sql`INSERT INTO tasks (id, tenant_id, title, type, subject_type, status, assignee_id, created_by_id) VALUES (gen_random_uuid(), ${tenant}::uuid, ${title}, 'custom', 'internal', ${status}, ${who}::uuid, ${owner}::uuid)`);
    }
    for (const [who, name] of [[a, "Lead A1"], [b, "Lead B1"], [b, "Lead B2"]]) {
      await q(sql`INSERT INTO leads (id, tenant_id, name, stage, source, owner_id) VALUES (gen_random_uuid(), ${tenant}::uuid, ${name}, 'new', 'other', ${who}::uuid)`);
    }
    state.session = { userId: owner, tenantId: tenant, branchId: null, roles: ["owner"], permissions: null, mobile: true };
  }, 60_000);
  beforeEach(() => { state.flags = { taskTeamStrip: true, leadTeamStrip: true, opportunityTeamStrip: true }; });
  afterAll(async () => {
    if (!q) return;
    for (const t of ["tasks", "leads", "users"]) await q(sql.raw(`DELETE FROM ${t} WHERE tenant_id = '${tenant}'`)).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("tasks: each count is the list a tap opens, with the person filter set aside", async () => {
    const team = await get("tasks", `team=1&status=open&assignee=${a}`);
    expect(counts(team)).toEqual({ [a]: 2, [b]: 1, [left]: 1, [owner]: 0 });
    expect(team.team.find((x: any) => x.id === left).former).toBe(true);
    for (const id of [a, b, left]) expect((await get("tasks", `status=open&assignee=${id}`)).total).toBe(counts(team)[id]);
    expect(counts(await get("tasks", "team=1&status=completed"))[a]).toBe(1);
  });

  it("leads: the same, and a search narrows the counts too", async () => {
    const team = await get("leads", "team=1");
    expect(counts(team)).toEqual({ [b]: 2, [a]: 1, [owner]: 0 }); // someone who left with nothing is not listed
    for (const id of [a, b]) expect((await get("leads", `owner=${id}`)).total).toBe(counts(team)[id]);
    expect(counts(await get("leads", "team=1&q=B1"))).toMatchObject({ [b]: 1, [a]: 0 });
  });

  it("opportunities: every active person, with none yet", async () => {
    expect(counts(await get("opportunities", "team=1&status=open"))).toEqual({ [a]: 0, [b]: 0, [owner]: 0 });
  });

  it("nobody without the switch, and nobody but an owner", async () => {
    state.flags = {};
    for (const m of ["tasks", "leads", "opportunities"] as const) expect(await get(m, "team=1")).toEqual({ team: [] });
    state.flags = { taskTeamStrip: true };
    state.session = { ...state.session, userId: a, roles: ["rm"] };
    expect(await get("tasks", "team=1")).toEqual({ team: [] });
    state.session = { ...state.session, userId: owner, roles: ["owner"] };
  });
});
