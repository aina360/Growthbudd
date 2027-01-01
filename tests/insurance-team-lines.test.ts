/** A team member on Personal or Commercial Lines: the rules, and what the screens and saves do with them. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { PgDialect } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { assertOwnLeadProduct, assertOwnType, lineProblem, opportunityLine, ownLeadSql, ownOpportunitySql, ownTypeSql, staffLine, worksOnType } from "@/lib/insurance/staff-line";
import { LEAD_PRODUCT_GROUPS } from "@/lib/insurance/leads/core";

const TEST_DB = process.env.TEST_DATABASE_URL;
let session: any = null;
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => session, getSession: async () => session }));

const personal = { insuranceLine: "personal" as const }, commercial = { insuranceLine: "commercial" as const }, both = {};
const productOf = (line: string) => LEAD_PRODUCT_GROUPS.find((g) => g.line === line)!.products[0];
const text = (q: ReturnType<typeof ownTypeSql>) => new PgDialect().sqlToQuery(q);

describe("a team member's insurance line", () => {
  it("leaves everything as it was for someone on both", () => {
    expect(staffLine(both)).toBeNull();
    for (const q of [ownTypeSql(both, sql`x`), ownLeadSql(both, "l"), ownOpportunitySql(both, "o")]) expect(text(q).sql).toBe("TRUE");
    expect(() => assertOwnType(both, "motor")).not.toThrow();
    expect(worksOnType(both, "motor")).toBe(true);
  });
  it("keeps the other line's business out, and what has no line in", () => {
    expect([worksOnType(personal, "term"), worksOnType(personal, "motor"), worksOnType(commercial, "motor"), worksOnType(commercial, "term")]).toEqual([true, false, true, false]);
    expect([worksOnType(personal, null), worksOnType(commercial, "something new")]).toEqual([true, true]);
    expect(text(ownTypeSql(personal, sql`x`)).params).toContain("motor");
    expect(text(ownTypeSql(personal, sql`x`)).params).not.toContain("term");
  });
  it("says whose business it is", () => {
    expect(lineProblem(personal, "commercial")).toBe("This is Commercial Lines business. You work on Personal Lines.");
    expect(() => assertOwnType(personal, "motor")).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => assertOwnLeadProduct(commercial, productOf("personal"))).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => assertOwnLeadProduct(commercial, null)).not.toThrow();
  });
  it("takes an opportunity's line from its request, and only life is known without one", () => {
    expect([opportunityLine("general_insurance", "motor"), opportunityLine("general_insurance", null), opportunityLine("health_insurance", null), opportunityLine("life_insurance", null)])
      .toEqual(["commercial", null, null, "personal"]);
  });
  it("never travels in the login token", async () => {
    process.env.NEXTAUTH_SECRET ||= "test-secret-test-secret-test-secret-00";
    const { signSession } = await import("@/lib/auth/jwt");
    const token = await signSession({ tenantId: randomUUID(), userId: randomUUID(), branchId: null, roles: ["insurance_team"], insuranceLine: "personal", insuranceOwnBook: true } as any), claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    expect(claims).not.toHaveProperty("insuranceLine");
    expect(claims).not.toHaveProperty("insuranceOwnBook");
  });
});

describe.skipIf(!TEST_DB)("one line — database", () => {
  const [T, pkg, OWNER, STAFF, C, LIFE, MOTOR, CLAIM_L, CLAIM_M, OPP_M, OPP_NEW, LEAD_P, LEAD_C] = Array.from({ length: 13 }, () => randomUUID());
  let db: typeof import("@/db/client");
  const q = (t: any) => db.withSystem((tx) => tx.execute(t));
  const tx = <R,>(f: (t: any) => Promise<R>) => db.withTenant(T, f);
  const as = (line: "personal" | "commercial" | undefined) => { session = { tenantId: T, userId: STAFF, branchId: null, roles: ["owner"], ...(line ? { insuranceLine: line } : {}) }; return session; };
  const req = async (method: string, body?: unknown, qs = "") => { const { NextRequest } = await import("next/server"); return new NextRequest(`http://localhost/x${qs}`, { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) }); };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!; process.env.APP_DATABASE_URL = ""; process.env.ALLOW_SYSTEM_TX = "1";
    db = await import("@/db/client");
    await q(sql`INSERT INTO packages (id, key, name) VALUES (${pkg}::uuid, ${"tl-" + pkg.slice(0, 6)}, 'Tl')`);
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${T}::uuid, 'Tl', 'Tl', ${"ARN-TL-" + T.slice(0, 6)})`);
    await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status, feature_flags_override) VALUES (${T}::uuid, ${pkg}::uuid, 'tl', 'active', '{"insuranceTeamLines":true,"insuranceLeads":true,"insuranceDesk":true}'::jsonb)`);
    await tx(async (t) => {
      for (const [id, role, line] of [[OWNER, "owner", "personal"], [STAFF, "insurance_team", "commercial"]]) await t.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status, insurance_line) VALUES (${id}::uuid, ${T}::uuid, ${"tl-" + id.slice(0, 8) + "@t.in"}, 'U', ARRAY[${role}]::text[], 'active', ${line})`);
      await t.execute(sql`INSERT INTO investors (id, tenant_id, name, rm_id) VALUES (${C}::uuid, ${T}::uuid, 'Asha Test', ${OWNER}::uuid)`);
      for (const [id, type, claim] of [[LIFE, "term", CLAIM_L], [MOTOR, "motor", CLAIM_M]]) {
        await t.execute(sql`INSERT INTO insurance_policies (id, tenant_id, investor_id, policy_type, plan_name, insurer, policy_number, status) VALUES (${id}::uuid, ${T}::uuid, ${C}::uuid, ${type}, 'Plan', 'Star', ${"N-" + type}, 'active')`);
        await t.execute(sql`INSERT INTO insurance_claims (id, tenant_id, investor_id, policy_id, proposer_name) VALUES (${claim}::uuid, ${T}::uuid, ${C}::uuid, ${id}::uuid, 'Asha Test')`);
      }
      for (const id of [OPP_M, OPP_NEW]) await t.execute(sql`INSERT INTO client_opportunities (id, tenant_id, investor_id, product, pipeline, owner_id) VALUES (${id}::uuid, ${T}::uuid, ${C}::uuid, 'general_insurance', 'insurance', ${OWNER}::uuid)`);
      await t.execute(sql`INSERT INTO insurance_rfqs (tenant_id, opportunity_id, rfq_no, policy_type) VALUES (${T}::uuid, ${OPP_M}::uuid, 'RFQ-1', 'motor')`);
      for (const [id, product] of [[LEAD_P, productOf("personal")], [LEAD_C, productOf("commercial")]]) await t.execute(sql`INSERT INTO leads (id, tenant_id, name, insurance_product, pipeline, owner_id) VALUES (${id}::uuid, ${T}::uuid, 'Lead', ${product}, 'insurance', ${OWNER}::uuid)`);
    });
  }, 90_000);

  afterAll(async () => {
    if (!db) return;
    for (const table of ["waiting_owners", "audit_log", "insurance_person_targets", "insurance_rfqs", "client_opportunities", "insurance_claims", "insurance_policies", "lead_stage_history", "leads", "investors", "subscriptions", "users"]) await q(sql`DELETE FROM ${sql.raw(table)} WHERE tenant_id = ${T}::uuid`).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${T}::uuid`).catch(() => {});
    await q(sql`DELETE FROM packages WHERE id = ${pkg}::uuid`).catch(() => {});
  }, 60_000);

  it("is put on the request for staff, never for the owner", async () => {
    const { applyInsuranceLine } = await import("@/lib/auth/insurance-line");
    const staff: any = { tenantId: T, userId: STAFF, roles: ["insurance_team"] }, owner: any = { tenantId: T, userId: OWNER, roles: ["owner"], insuranceLine: "personal" };
    await applyInsuranceLine(staff, "commercial"); await applyInsuranceLine(owner, "personal");
    expect([staff.insuranceLine, owner.insuranceLine]).toEqual(["commercial", undefined]);
    await applyInsuranceLine(staff, null);
    expect(staff.insuranceLine).toBeUndefined();
  });

  it("opens only that line's policies, claims, opportunities and leads", async () => {
    const reg = await import("@/lib/insurance/register-access"), opp = await import("@/lib/opportunities/access"), leads = await import("@/lib/leads/access");
    const opens = (line?: "personal" | "commercial") => tx(async (t) => {
      const s = as(line), ok = (p: Promise<unknown>) => p.then((v) => !!v, () => false), out: boolean[] = [];
      for (const p of [() => reg.loadViewablePolicy(t, s, LIFE), () => reg.loadViewablePolicy(t, s, MOTOR), () => reg.loadViewableClaim(t, s, CLAIM_L), () => reg.loadViewableClaim(t, s, CLAIM_M),
        () => opp.loadViewableOpportunity(t, s, OPP_M), () => opp.loadViewableOpportunity(t, s, OPP_NEW), () => leads.loadViewableLead(t, s, LEAD_P), () => leads.loadViewableLead(t, s, LEAD_C)]) out.push(await ok(p()));
      return out;
    });
    expect(await opens("personal")).toEqual([true, false, true, false, false, true, true, false]);
    expect(await opens("commercial")).toEqual([false, true, false, true, true, true, false, true]);
    expect(await opens()).toEqual(Array(8).fill(true));
  });

  it("keeps each person to their own work, and shows a head everything", async () => {
    const { applyInsuranceLine } = await import("@/lib/auth/insurance-line"), { INSURANCE_DESK_PERMISSIONS: DESK } = await import("@/lib/auth/insurance-desk");
    const reg = await import("@/lib/insurance/register-access"), { loadRfqRows } = await import("@/lib/insurance/rfq/list"), { loadBoardRows } = await import("@/lib/opportunities/board");
    const { claimsAccess } = await import("@/lib/dashboard/claims/access"), { insuranceAccess } = await import("@/lib/dashboard/insurance/access"), { searchClaims } = await import("@/lib/dashboard/claims/search");
    const { GET: policies } = await import("@/app/api/insurance/route"), { GET: claims } = await import("@/app/api/insurance-claims/route");
    const login = async (permissions: string[]) => { session = { tenantId: T, userId: STAFF, branchId: null, roles: ["insurance_team"], permissions }; await applyInsuranceLine(session, null); return session; };
    const sees = async () => {
      const s = session, lists = JSON.stringify([await (await policies()).json(), await (await claims()).json()]);
      return tx(async (t) => ({
        policies: [LIFE, MOTOR].filter((id) => lists.includes(id)).length,
        claims: [CLAIM_L, CLAIM_M].filter((id) => lists.includes(id)).length,
        opens: [!!(await reg.loadViewablePolicy(t, s, LIFE)), !!(await reg.loadViewablePolicy(t, s, MOTOR)), !!(await reg.loadViewableClaim(t, s, CLAIM_L)), !!(await reg.loadViewableClaim(t, s, CLAIM_M))],
        rfqs: (await loadRfqRows(t, s)).length, board: (await loadBoardRows(t, s, {})).length,
        found: (await searchClaims(t, T, claimsAccess(s).scope, "Asha")).length,
        dashboards: [insuranceAccess(s).scope.kind, claimsAccess(s).scope.kind],
      }));
    };
    const all = { policies: 2, claims: 2, opens: [true, true, true, true], rfqs: 1, board: 2, found: 2, dashboards: ["firm", "firm"] };
    const none = { policies: 0, claims: 0, opens: [false, false, false, false], rfqs: 0, board: 0, found: 0, dashboards: ["self", "self"] };
    expect((await login([...DESK, "insurance.view.all"])).insuranceOwnBook).toBeUndefined();
    expect(await sees()).toEqual(all);
    expect((await login([...DESK])).insuranceOwnBook).toBe(true);
    expect(await sees()).toEqual(none);
    // One policy they sold: it, its claim, and nothing else of that client.
    await q(sql`UPDATE insurance_policies SET sold_by_user_id = ${STAFF}::uuid WHERE id = ${MOTOR}::uuid`);
    expect(await sees()).toEqual({ ...none, policies: 1, claims: 1, opens: [false, true, false, true], found: 1 });
    // An opportunity of theirs brings its request.
    await q(sql`UPDATE client_opportunities SET owner_id = ${STAFF}::uuid WHERE id = ${OPP_M}::uuid`);
    expect(await sees()).toMatchObject({ policies: 1, rfqs: 1, board: 1 });
    // Their own client: everything of it.
    await q(sql`UPDATE investors SET rm_id = ${STAFF}::uuid WHERE id = ${C}::uuid`);
    expect(await sees()).toEqual({ ...all, dashboards: ["self", "self"] });
    await q(sql`UPDATE investors SET rm_id = ${OWNER}::uuid WHERE id = ${C}::uuid`);
    await q(sql`UPDATE client_opportunities SET owner_id = ${OWNER}::uuid WHERE id = ${OPP_M}::uuid`);
    await q(sql`UPDATE insurance_policies SET sold_by_user_id = NULL WHERE id = ${MOTOR}::uuid`);
  });

  it("lists only that line", async () => {
    const { GET } = await import("@/app/api/insurance/route"), { loadRfqRows } = await import("@/lib/insurance/rfq/list"), { ownIds } = await import("@/lib/insurance/staff-line");
    const { loadBoardRows } = await import("@/lib/opportunities/board"), { searchClaims } = await import("@/lib/dashboard/claims/search"), { ownClaimSql } = await import("@/lib/insurance/staff-line");
    const s = as("personal");
    expect(JSON.stringify(await (await GET()).json())).toContain("N-term");
    expect(JSON.stringify(await (await GET()).json())).not.toContain("N-motor");
    await tx(async (t) => {
      expect(await loadRfqRows(t, s)).toHaveLength(0);
      expect((await loadBoardRows(t, s, {})).map((r) => r.id)).toEqual([OPP_NEW]);
      expect((await searchClaims(t, T, { kind: "firm" } as any, "Asha", ownClaimSql(s, "c", T))).map((c) => c.id)).toEqual([CLAIM_L]);
      expect([...(await ownIds(t, s, "policy", [LIFE, MOTOR]))]).toEqual([LIFE]);
      const { loadInsuranceTargets } = await import("@/lib/reports/insurance/targets");
      await t.execute(sql`INSERT INTO insurance_person_targets (tenant_id, user_id, month, premium) VALUES (${T}::uuid, ${OWNER}::uuid, '2027-01-01', 1000)`);
      expect((await loadInsuranceTargets(t, s, "2027-01")).every((r) => r.id === STAFF)).toBe(true);
      expect((await loadInsuranceTargets(t, as(undefined), "2027-01")).map((r) => r.id)).toContain(OWNER);
      expect([...(await ownIds(t, s, "opportunity", [OPP_M, OPP_NEW]))]).toEqual([OPP_NEW]);
    });
  });

  it("refuses the other line's business on save", async () => {
    const policies = await import("@/app/api/insurance/route"), policy = await import("@/app/api/insurance/[id]/route"), leads = await import("@/app/api/leads/route"), lead = await import("@/app/api/leads/[id]/route");
    const at = (id: string) => ({ params: Promise.resolve({ id }) });
    as("personal");
    expect((await policies.POST(await req("POST", { investorId: C, insurer: "Star", planName: "P", policyType: "motor" }))).status).toBe(403);
    expect((await policy.PATCH(await req("PATCH", { policyType: "motor" }), at(LIFE))).status).toBe(403);
    expect((await policy.PATCH(await req("PATCH", { remarks: "x" }), at(MOTOR))).status).toBe(404);
    expect((await leads.POST(await req("POST", { name: "New", phone: "9000000001", source: "referral", insuranceProduct: productOf("commercial") }))).status).toBe(403);
    expect((await lead.PATCH(await req("PATCH", { insuranceProduct: productOf("commercial") }), at(LEAD_P))).status).toBe(403);
    expect((await lead.PATCH(await req("PATCH", { name: "Renamed" }), at(LEAD_C))).status).toBe(403);
    expect((await q(sql`SELECT count(*)::int AS n FROM insurance_policies WHERE tenant_id = ${T}::uuid`)).rows[0]).toMatchObject({ n: 2 });
  });

  it("gives waiting imported work to its owner once the name is corrected", async () => {
    const { PATCH } = await import("@/app/api/employees/[id]/route");
    session = { tenantId: T, userId: OWNER, branchId: null, roles: ["owner"] };
    await q(sql`INSERT INTO waiting_owners (tenant_id, record_type, record_id, owner_name, owner_key, held_by) VALUES (${T}::uuid, 'policy', ${LIFE}::uuid, 'Mina Rao', 'mina rao', NULL)`);
    expect((await PATCH(await req("PATCH", { name: "Mina Rao" }), { params: Promise.resolve({ id: STAFF }) })).status).toBe(200);
    expect((await q(sql`SELECT sold_by_user_id AS s FROM insurance_policies WHERE id = ${LIFE}::uuid`)).rows[0]).toEqual({ s: STAFF });
  });

  it("is set on the team member's page", async () => {
    const { PATCH } = await import("@/app/api/employees/[id]/route");
    session = { tenantId: T, userId: OWNER, branchId: null, roles: ["owner"] };
    expect((await PATCH(await req("PATCH", { insuranceLine: "personal" }), { params: Promise.resolve({ id: STAFF }) })).status).toBe(200);
    expect((await q(sql`SELECT insurance_line FROM users WHERE id = ${STAFF}::uuid`)).rows[0]).toEqual({ insurance_line: "personal" });
  });
});
