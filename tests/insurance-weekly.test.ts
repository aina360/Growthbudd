import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { INSURANCE_DESK_PERMISSIONS } from "@/lib/auth/insurance-desk";
import { menuChoices, REPORTS_HREF } from "@/lib/nav/short-menu";
import { buildSheet, claimGroup, claimLine, mondayOf, targetKeys, targetOver, weeklyGroups, weeklyRange, weeksIn } from "@/lib/reports/insurance/weekly";

const T0 = [{ weekStart: "2026-12-07", rowKey: "health_new", target: 100000 }, { weekStart: "2026-12-21", rowKey: "health_new", target: null }];

describe("the weekly meeting", () => {
  it("opens on the week just gone, Monday to Sunday", () => {
    expect(mondayOf("2026-12-31")).toBe("2026-12-28");
    expect(mondayOf("2026-12-27")).toBe("2026-12-21");
    expect(weeklyRange({}, "2026-12-31")).toEqual({ from: "2026-12-21", to: "2026-12-27" });
    expect(weeklyRange({ from: "2026-12-10", to: "2026-12-01" }, "2026-12-31")).toEqual({ from: "2026-12-10", to: "2026-12-16" });
    expect(weeklyRange({ from: "x", to: "2099-01-01" }, "2026-12-31").to).toBe("2027-12-22");
  });
  it("carries a target forward, by the days in the range, until it is ended", () => {
    const over = (from: string, to: string) => targetOver(weeksIn(from, to), T0, "health_new");
    expect(over("2026-11-30", "2026-12-06")).toEqual({ target: 0, set: false, due: false });
    expect(over("2026-12-14", "2026-12-20").target).toBe(100000);
    expect(over("2026-12-07", "2026-12-20").target).toBe(200000);
    expect(over("2026-12-14", "2026-12-14").target).toBe(14286);
    expect(over("2026-12-21", "2026-12-27")).toEqual({ target: 0, set: false, due: false });
  });
  it("uses the premium falling due for a renewal row without a target", () => {
    const d = { siso: true, weeks: weeksIn("2026-12-21", "2026-12-27"), stopped: { premium: 500, policies: 1 },
      booked: [{ group: "health", nature: "new", premium: 7000, policies: 2 }, { group: "siso", nature: "new", premium: 2000, policies: 1 }],
      due: [{ group: "health", week: "2026-12-21", premium: 9000 }], targets: [{ weekStart: "2026-12-21", rowKey: "siso_new", target: 3000 }] };
    const s = buildSheet("personal", d), row = (k: string) => s.rows.find((r) => r.key === k)!;
    expect(row("health_renewal")).toMatchObject({ target: 9000, due: true, actual: 0, gap: -9000 });
    expect(row("siso_net")).toMatchObject({ target: 3000, actual: 1500, policies: 0 });
    expect(row("siso_stop")).toMatchObject({ actual: 500, gap: -500 });
    expect(s.totals.all).toEqual({ target: 12000, actual: 9000, policies: 3, gap: -3000 });
    expect(buildSheet("commercial", d).rows.some((r) => r.group === "siso")).toBe(false);
    expect(weeklyGroups("personal", false).some((g) => g.key === "siso")).toBe(false);
    for (const line of ["personal", "commercial"] as const) for (const r of buildSheet(line, d).rows) expect(targetKeys().has(r.key), r.key).toBe(true);
  });
  it("puts a claim in the meeting's own groups and on its line", () => {
    expect([claimGroup("claim_intimated"), claimGroup("query"), claimGroup("settled_partially"), claimGroup("under_process", "Consumer Court"), claimGroup("settled_fully", "Consumer Court")])
      .toEqual(["pending", "process", "settled", "court", "settled"]);
    expect([claimLine("personal", "Motor"), claimLine(null, "Motor OD"), claimLine("unclassified", "Group Health"), claimLine(null, "Mediclaim"), claimLine(null, null)])
      .toEqual(["personal", "commercial", "commercial", "personal", "personal"]);
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("the weekly meeting on a database", () => {
  const T = crypto.randomUUID(), U = crypto.randomUUID(), C = crypto.randomUUID();
  const me = { userId: U, tenantId: T, branchId: null, roles: ["insurance_team"], permissions: INSURANCE_DESK_PERMISSIONS, email: "a@x.test", name: "A" } as unknown as SessionUser;
  let db: typeof import("@/db/client"), w: typeof import("@/lib/reports/insurance/weekly");
  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB; process.env.APP_DATABASE_URL = TEST_DB;
    db = await import("@/db/client"); w = await import("@/lib/reports/insurance/weekly");
    await db.withTenant(T, async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      await tx.execute(sql`INSERT INTO tenants (id, display_name, legal_name) VALUES (${T}::uuid, 'Weekly test', 'Weekly test')`);
      await tx.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${U}::uuid, ${T}::uuid, ${`${U}@x.test`}, 'A', ARRAY['insurance_team']::text[], 'active')`);
      await tx.execute(sql`INSERT INTO investors (id, tenant_id, name, rm_id) VALUES (${C}::uuid, ${T}::uuid, 'Asha', ${U}::uuid)`);
      const policy = (type: string, plan: string, premium: number, start: string, due: string | null, status = "active", details = "{}") => tx.execute(sql`
        INSERT INTO insurance_policies (tenant_id, investor_id, policy_type, plan_name, insurer, annual_premium, premium_frequency, policy_start_date, next_premium_due_date, status, sold_by_user_id, details)
        VALUES (${T}::uuid, ${C}::uuid, ${type}, ${plan}, 'X', ${premium}, 'annual', ${start}::date, ${due}::date, ${status}, ${U}::uuid, ${details}::jsonb)`);
      await policy("health", "Optima", 10000, "2026-12-22", "2027-12-22");
      await policy("health", "Optima", 4000, "2026-12-23", "2027-12-23", "active", '{"businessType": "renewal"}');
      await policy("health", "Old", 6000, "2025-12-24", "2026-12-24");
      await policy("ulip", "Wealth", 3000, "2026-12-22", null);
      await policy("ulip", "SISO-10000", 2000, "2026-12-22", null);
      await policy("ulip", "SISO", 1000, "2024-12-22", "2026-12-26", "lapsed");
      await policy("motor", "Car", 8000, "2026-12-21", null);
      await policy("motor", "Late", 8000, "2026-12-28", null);
      const claim = (status: string, settled: string | null, details: string) => tx.execute(sql`
        INSERT INTO insurance_claims (tenant_id, investor_id, proposer_name, rm_id, claim_status, intimation_date, settlement_date, details)
        VALUES (${T}::uuid, ${C}::uuid, 'Asha', ${U}::uuid, ${status}, '2026-11-01', ${settled}::date, ${details}::jsonb)`);
      await claim("under_process", null, '{"claimNo": "OPEN-1"}');
      await claim("settled_fully", "2026-12-23", '{"claimNo": "IN-WEEK"}');
      await claim("settled_fully", "2026-12-10", '{"claimNo": "EARLIER"}');
      await claim("withdrawn", null, '{"claimNo": "IMPORTED", "wcaId": "7"}');
      await claim("claim_intimated", null, '{"claimNo": "MOTOR-1", "productName": "Motor"}');
    });
  }, 60000);
  afterAll(async () => {
    await db.withTenant(T, async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      for (const t of ["insurance_week_targets", "insurance_claims", "insurance_policies", "investors"]) await tx.execute(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${T}::uuid`);
    });
  });
  const sheet = (line: "personal" | "commercial") => db.withTenant(T, (tx) => w.loadWeeklyBusiness(tx, me, line, "2026-12-21", "2026-12-27"));

  it("counts the week's business, renewals due and SISO", async () => {
    const p = await sheet("personal"), row = (k: string) => p.rows.find((r) => r.key === k)!;
    expect(row("health_new")).toMatchObject({ actual: 10000, policies: 1, target: 0 });
    expect(row("health_renewal")).toMatchObject({ actual: 4000, policies: 1, target: 6000, due: true });
    expect([row("ulip_new").actual, row("siso_new").actual, row("siso_stop").actual, row("siso_net").actual]).toEqual([3000, 2000, 1000, 1000]);
    expect(p.totals.all.actual).toBe(19000);
    expect((await sheet("commercial")).totals.all).toMatchObject({ actual: 8000, policies: 1 });
  });
  it("adds up to the Business report", async () => {
    const { readInsQuery, runInsuranceReport } = await import("@/lib/reports/insurance/engine");
    const { totals } = await db.withTenant(T, (tx) => runInsuranceReport(tx, me, readInsQuery("business", { period: "custom", from: "2026-12-21", to: "2026-12-27" })!));
    expect((await sheet("personal")).totals.all.actual + (await sheet("commercial")).totals.all.actual).toBe(totals.premium);
  });
  it("uses a set target over the renewals due", async () => {
    await db.withTenant(T, (tx) => tx.execute(sql`INSERT INTO insurance_week_targets (tenant_id, week_start, row_key, target) VALUES (${T}::uuid, '2026-12-14', 'health_renewal', 50000)`));
    expect((await sheet("personal")).rows.find((r) => r.key === "health_renewal")).toMatchObject({ target: 50000, due: false, gap: -46000 });
    await expect(db.withTenant(T, (tx) => tx.execute(sql`INSERT INTO insurance_week_targets (tenant_id, week_start, row_key, target) VALUES (${T}::uuid, '2026-12-15', 'health_new', 1)`))).rejects.toThrow();
  });
  it("lists open claims and those closed in the week, on their line", async () => {
    const list = (line: "personal" | "commercial") => db.withTenant(T, (tx) => w.loadWeeklyClaims(tx, me, line, "2026-12-21", "2026-12-27"));
    expect((await list("personal")).map((c) => [c.no, c.group])).toEqual([["OPEN-1", "process"], ["IN-WEEK", "settled"]]);
    expect((await list("commercial")).map((c) => c.no)).toEqual(["MOTOR-1"]);
  });
});

it("offers Insurance Reports in the menu settings only to a firm that has them", () => {
  const has = (reports: boolean) => [false, true].map((one) => menuChoices(one, false, reports).some((g) => g.items.some((i) => i.href === REPORTS_HREF)));
  expect([has(false), has(true)]).toEqual([[false, false], [true, true]]);
});
