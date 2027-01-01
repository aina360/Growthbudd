import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { INSURANCE_DESK_PERMISSIONS, permissionsAfterChange, startingPermissions } from "@/lib/auth/insurance-desk";
import { areKnownCapabilities, can, type Capability } from "@/lib/auth/rbac";
import { cleanMenu, cleanRoles, INSURANCE_DESK_MENU, MENU_CHOICES, MENU_HREFS, menuChoices, onePolicyItem, onlyTheirModules, POLICIES_HREF, POLICY_SIDES, shortMenuFor, withInsuranceDesk } from "@/lib/nav/short-menu";
import { expandReplaced } from "@/lib/nav/insurance-items";
import { registerSeesAll } from "@/lib/insurance/register-access";
import type { SessionUser } from "@/lib/auth/session";

const ON = { insuranceDesk: true };
const DESK = INSURANCE_DESK_PERMISSIONS as string[], HEAD = [...DESK, "insurance.view.all"];
const has = (c: Capability) => can(["insurance_team"], c, DESK);

describe("an insurance desk login", () => {
  it("starts with the insurance work and without investment amounts", () => {
    expect(areKnownCapabilities(DESK)).toBe(true);
    const given: Capability[] = ["insurance.write", "insurance.claims.write", "insurance.quotes.write",
      "investor.view.insurance", "lead.view.insurance", "lead.edit.assigned", "review_meeting.manage.assigned", "dashboard.view.insurance", "reports.insurance"];
    for (const c of given) expect(has(c), c).toBe(true);
    // The whole team's book is the head's, ticked by hand.
    const kept: Capability[] = ["insurance.view.all", "investor.amounts.view", "investor.view.all", "lead.view.all", "proposal.view", "transactions.execute", "reports.business", "settings.users", "dashboard.view.owner"];
    for (const c of kept) expect(has(c), c).toBe(false);
  });

  it("is only for a firm that has the desk, and a person with no other role", () => {
    expect(startingPermissions(["insurance_team"], ON)).toEqual(DESK);
    expect(startingPermissions(["insurance_team"], {})).toBeNull();
    expect(startingPermissions(["insurance_team", "rm"], ON)).toBeNull();
    expect(startingPermissions([], ON)).toBeNull();
  });

  it("follows a change of role, and never undoes ticks made by hand", () => {
    const own = ["insurance.view"], rm = { roles: ["rm"], permissions: null }, desk = { roles: ["insurance_team"], permissions: DESK };
    expect(permissionsAfterChange(rm, { roles: ["insurance_team"], permissions: null }, ON)).toEqual(DESK);
    expect(permissionsAfterChange(rm, { roles: ["insurance_team"], permissions: own }, ON)).toEqual(own);
    expect(permissionsAfterChange(desk, { roles: ["rm"], permissions: DESK }, ON)).toBeNull();
    expect(permissionsAfterChange({ ...desk, permissions: HEAD }, { roles: ["rm"], permissions: HEAD }, ON)).toBeNull();
    expect(permissionsAfterChange({ ...desk, permissions: own }, { roles: ["rm"], permissions: own }, ON)).toEqual(own);
    expect(permissionsAfterChange(desk, desk, ON)).toEqual(DESK);
    // A firm without the desk: whatever was sent.
    expect(permissionsAfterChange(rm, { roles: ["insurance_team"], permissions: null }, {})).toBeNull();
    expect(permissionsAfterChange(rm, { roles: ["insurance_team"], permissions: [] }, {})).toEqual([]);
  });

  it("changes nothing for a role that already sees every client and lead", () => {
    expect(can(["viewer"], "investor.view.insurance")).toBe(false);
    expect(can(["insurance_team"], "investor.view.insurance")).toBe(false);
    expect(can(["insurance_team"], "lead.view.insurance")).toBe(false);
  });

  it("counts the whole-insurance-book tick on every insurance screen", () => {
    expect(registerSeesAll({ roles: ["insurance_team"], permissions: HEAD } as SessionUser)).toBe(true);
    expect(registerSeesAll({ roles: ["insurance_team"], permissions: DESK } as SessionUser)).toBe(false);
    expect(registerSeesAll({ roles: ["insurance_team"], permissions: null } as unknown as SessionUser)).toBe(false);
  });
});

describe("one Policies item", () => {
  it("stands for Life and General in every role's menu, saved ones too", () => {
    const saved = { enabled: true, menus: { rm: ["/dashboard/tasks", ...POLICY_SIDES], back_office: ["/dashboard/insurance/general"] } };
    const firm = withInsuranceDesk(saved, true);
    expect([...shortMenuFor(["rm"], firm)!]).toEqual(["/dashboard", "/dashboard/tasks", POLICIES_HREF]);
    expect(shortMenuFor(["back_office"], firm)!.has(POLICIES_HREF)).toBe(true);
    expect(shortMenuFor(["insurance_team"], firm)!.has("/dashboard/insurance/life")).toBe(false);
    // Another firm keeps its two items.
    expect(shortMenuFor(["rm"], withInsuranceDesk(saved, false))!.has("/dashboard/insurance/life")).toBe(true);
  });

  it("is what Settings offers and stores there", () => {
    const offered = (one: boolean) => menuChoices(one).flatMap((g) => g.items.map((i) => i.href));
    expect(offered(true).filter((h) => h === POLICIES_HREF || POLICY_SIDES.includes(h))).toEqual([POLICIES_HREF]);
    expect(menuChoices(false)).toBe(MENU_CHOICES);
    expect(cleanMenu([POLICIES_HREF])).toEqual([POLICIES_HREF]);
  });

  it("takes the place of both in a sidebar someone arranged", () => {
    const items = [{ href: POLICIES_HREF, replaces: POLICY_SIDES }, { href: "/dashboard/insurance/renewals" }];
    expect(expandReplaced(["/dashboard/insurance/life", "/dashboard/insurance/general", "/dashboard/insurance/renewals"], items)).toEqual([POLICIES_HREF, "/dashboard/insurance/renewals"]);
  });
});

describe("only these modules", () => {
  it("is the insurance team's rule where the firm has the desk", () => {
    const firm = withInsuranceDesk(null, true);
    expect(onlyTheirModules(["insurance_team"], firm)).toBe(true);
    expect([...shortMenuFor(["insurance_team"], firm)!].sort()).toEqual(["/dashboard", ...onePolicyItem(INSURANCE_DESK_MENU)].sort());
    expect(onlyTheirModules(["rm"], firm)).toBe(false);
    expect(onlyTheirModules(["insurance_team", "rm"], firm)).toBe(false);
    expect(onlyTheirModules(["owner"], firm)).toBe(false);
    for (const h of INSURANCE_DESK_MENU) expect(MENU_HREFS.has(h), h).toBe(true);
  });

  it("gives way to what the firm saved, and is off for other firms", () => {
    const saved = { enabled: true, menus: { insurance_team: ["/dashboard/tasks"] }, only: [] };
    const firm = withInsuranceDesk(saved, true);
    expect(onlyTheirModules(["insurance_team"], firm)).toBe(false);
    expect([...shortMenuFor(["insurance_team"], firm)!]).toEqual(["/dashboard", "/dashboard/tasks"]);
    expect(withInsuranceDesk(null, false)).toBeNull();
    expect(onlyTheirModules(["insurance_team"], null)).toBe(false);
    expect(onlyTheirModules(["rm"], { enabled: true, menus: {}, only: ["rm"] })).toBe(true);
    // The short menu switched off = the full menu for everyone.
    expect(onlyTheirModules(["rm"], { enabled: false, menus: {}, only: ["rm"] })).toBe(false);
    expect(cleanRoles(["rm", "rm", "owner", 4])).toEqual(["rm"]);
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("what the insurance desk sees, on a database", () => {
  const T = crypto.randomUUID(), RM = crypto.randomUUID(), I1 = crypto.randomUUID(), I2 = crypto.randomUUID();
  const ids = { mf: crypto.randomUUID(), policy: crypto.randomUUID(), team: crypto.randomUUID(), opp: crypto.randomUUID() };
  const leadIds = { mf: crypto.randomUUID(), asks: crypto.randomUUID(), form: crypto.randomUUID(), team: crypto.randomUUID() };
  const me = { userId: I1, tenantId: T, branchId: null, roles: ["insurance_team"], permissions: DESK, email: "i1@x.test", name: "I1" } as unknown as SessionUser;
  const plain = { ...me, permissions: DESK.filter((c) => !c.endsWith(".insurance")) } as SessionUser;
  let db: typeof import("@/db/client"), inv: typeof import("@/lib/investors/access"), lead: typeof import("@/lib/leads/access");

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB; process.env.APP_DATABASE_URL = TEST_DB;
    db = await import("@/db/client"); inv = await import("@/lib/investors/access"); lead = await import("@/lib/leads/access");
    await db.withTenant(T, async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      await tx.execute(sql`INSERT INTO tenants (id, display_name, legal_name) VALUES (${T}::uuid, 'Desk test', 'Desk test')`);
      for (const [id, role] of [[RM, "rm"], [I1, "insurance_team"], [I2, "insurance_team"]])
        await tx.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${T}::uuid, ${`${id}@x.test`}, ${role}, ARRAY[${role}]::text[], 'active')`);
      for (const [k, rm] of [["mf", RM], ["policy", RM], ["team", I2], ["opp", RM]] as const)
        await tx.execute(sql`INSERT INTO investors (id, tenant_id, name, rm_id) VALUES (${ids[k]}::uuid, ${T}::uuid, ${k}, ${rm}::uuid)`);
      await tx.execute(sql`INSERT INTO insurance_policies (id, tenant_id, investor_id, policy_type, insurer, plan_name, status) VALUES (gen_random_uuid(), ${T}::uuid, ${ids.policy}::uuid, 'health', 'X', 'Y', 'active')`);
      await tx.execute(sql`INSERT INTO client_opportunities (id, tenant_id, investor_id, product, pipeline) VALUES (gen_random_uuid(), ${T}::uuid, ${ids.opp}::uuid, 'health_insurance', 'insurance')`);
      await tx.execute(sql`INSERT INTO leads (id, tenant_id, name, owner_id) VALUES (${leadIds.mf}::uuid, ${T}::uuid, 'mf', ${RM}::uuid)`);
      await tx.execute(sql`INSERT INTO leads (id, tenant_id, name, owner_id, interest_products) VALUES (${leadIds.asks}::uuid, ${T}::uuid, 'asks', ${RM}::uuid, '["sip","insurance"]'::jsonb)`);
      await tx.execute(sql`INSERT INTO leads (id, tenant_id, name, owner_id, interest_products) VALUES (${leadIds.form}::uuid, ${T}::uuid, 'form', ${RM}::uuid, '["Insurance"]'::jsonb)`);
      await tx.execute(sql`INSERT INTO leads (id, tenant_id, name, owner_id) VALUES (${leadIds.team}::uuid, ${T}::uuid, 'team', ${I2}::uuid)`);
    });
  });
  afterAll(async () => {
    await db.withTenant(T, async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      for (const t of ["insurance_policies", "client_opportunities", "leads", "investors", "users"]) await tx.execute(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${T}::uuid`);
      await tx.execute(sql`DELETE FROM tenants WHERE id = ${T}::uuid`);
    });
  });

  const clients = (s: SessionUser) => db.withTenant(T, async (tx) =>
    (await tx.execute(sql`SELECT name FROM investors WHERE tenant_id = ${T}::uuid AND ${await inv.investorScopeSql(tx, s)} ORDER BY name`)).rows.map((r) => r.name));
  const leadNames = (s: SessionUser) => db.withTenant(T, async (tx) =>
    (await tx.execute(sql`SELECT name FROM leads WHERE tenant_id = ${T}::uuid AND ${lead.leadScopeSql(s)} ORDER BY name`)).rows.map((r) => r.name));

  it("sees clients with insurance and the team's own, not an investment-only client", async () => {
    expect(await clients(me)).toEqual(["opp", "policy", "team"]);
    expect(await clients(plain)).toEqual([]);
    await db.withTenant(T, async (tx) => {
      expect(await inv.loadViewableInvestor(tx, me, ids.policy)).not.toBeNull();
      expect(await inv.loadViewableInvestor(tx, me, ids.mf)).toBeNull();
      // Editing is shared inside the team; an investment RM's client stays theirs.
      expect(await inv.isInsuranceTeamClient(tx, me, { id: ids.team, rmId: I2 })).toBe(true);
      expect(await inv.isInsuranceTeamClient(tx, me, { id: ids.policy, rmId: RM })).toBe(false);
      expect(await inv.isInsuranceTeamClient(tx, plain, { id: ids.team, rmId: I2 })).toBe(false);
    });
  });

  it("sees only the clients they work with, where the firm keeps each person to their own book", async () => {
    const own = { ...me, insuranceOwnBook: true } as SessionUser;
    expect(await clients(own)).toEqual([]);
    expect(await leadNames(own)).toEqual([]);
    await db.withTenant(T, async (tx) => {
      await tx.execute(sql`UPDATE insurance_policies SET sold_by_user_id = ${I1}::uuid WHERE tenant_id = ${T}::uuid`);
      await tx.execute(sql`UPDATE leads SET owner_id = ${I1}::uuid WHERE id = ${leadIds.team}::uuid`);
      expect(await inv.isInsuranceTeamClient(tx, own, { id: ids.team, rmId: I2 })).toBe(false);
    });
    expect(await clients(own)).toEqual(["policy"]);
    expect(await leadNames(own)).toEqual(["team"]);
    await db.withTenant(T, async (tx) => {
      await tx.execute(sql`UPDATE insurance_policies SET sold_by_user_id = NULL WHERE tenant_id = ${T}::uuid`);
      await tx.execute(sql`UPDATE leads SET owner_id = ${I2}::uuid WHERE id = ${leadIds.team}::uuid`);
    });
  });

  it("sees and works insurance leads, not the investment ones", async () => {
    expect(await leadNames(me)).toEqual(["asks", "form", "team"]);
    expect(await leadNames(plain)).toEqual([]);
    await db.withTenant(T, async (tx) => {
      expect(await lead.loadViewableLead(tx, me, leadIds.team)).not.toBeNull();
      expect(await lead.loadViewableLead(tx, me, leadIds.mf)).toBeNull();
      expect((await lead.loadEditableLead(tx, me, leadIds.asks)).id).toBe(leadIds.asks);
      // As the New lead form saves it.
      expect((await lead.loadEditableLead(tx, me, leadIds.form)).id).toBe(leadIds.form);
      await expect(lead.loadEditableLead(tx, me, leadIds.mf)).rejects.toThrow("not assigned to you");
    });
  });
});
