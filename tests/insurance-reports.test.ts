import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { INSURANCE_DESK_PERMISSIONS } from "@/lib/auth/insurance-desk";
import { AHEAD_PERIODS, calendarWeeks, earlierPeriod, monthOf, PAST_PERIODS, periodName, resolveInsPeriod, shiftMonth } from "@/lib/reports/insurance/period";
import { INSURANCE_REPORTS } from "@/lib/reports/insurance/specs";
import { BLANK, mayOpen, readInsQuery, reportHref, runInsuranceRecords, runInsuranceReport, seesInsuranceReports } from "@/lib/reports/insurance/engine";
import { inReportAccess, isAccessKey, loadReportAccess } from "@/lib/reports/insurance/access";
import { fyStartOfMonth, lastDay, loadInsuranceTargets, loadMonthTargets, saveMonthTargets, targetRows } from "@/lib/reports/insurance/targets";

const desk = (over: Partial<SessionUser> = {}) => ({ userId: crypto.randomUUID(), tenantId: crypto.randomUUID(), branchId: null, roles: ["insurance_team"], permissions: INSURANCE_DESK_PERMISSIONS as string[], email: "a@x.test", name: "A", ...over }) as unknown as SessionUser;

describe("the period of an insurance report", () => {
  const at = (k: string | null, fb: Parameters<typeof resolveInsPeriod>[2], range = { from: null as string | null, to: null as string | null }) => {
    const p = resolveInsPeriod(k, range, fb, "2026-12-30");
    return [p.key, p.from, p.to];
  };
  it("covers the days ahead for renewals", () => {
    expect(at(null, "whole_month")).toEqual(["whole_month", "2026-12-01", "2026-12-31"]);
    expect(at("next_month", "whole_month")).toEqual(["next_month", "2027-01-01", "2027-01-31"]);
    expect(at("next_30", "whole_month")).toEqual(["next_30", "2026-12-30", "2027-01-29"]);
    expect(at("whole_fy", "whole_month")).toEqual(["whole_fy", "2026-04-01", "2027-03-31"]);
    expect(at("custom", "whole_month", { from: "2027-03-31", to: "2027-01-01" })).toEqual(["custom", "2027-01-01", "2027-03-31"]);
  });
  it("falls back on anything it does not know", () => {
    expect(at("nonsense", "fy")).toEqual(["fy", "2026-04-01", "2026-12-30"]);
    expect(at("custom", "fy", { from: "2026-13-40", to: "x" })).toEqual(["fy", "2026-04-01", "2026-12-30"]);
    for (const k of [...PAST_PERIODS, ...AHEAD_PERIODS]) expect(periodName(k), k).toBeTruthy();
  });
  it("steps back to an earlier period", () => {
    const back = (from: string, to: string, how: "before" | "year" = "before") => { const p = earlierPeriod({ from, to, unbounded: false }, how)!; return [p.from, p.to]; };
    expect(back("2026-12-01", "2026-12-31")).toEqual(["2026-11-01", "2026-11-30"]);
    expect(back("2026-12-01", "2026-12-15")).toEqual(["2026-11-01", "2026-11-15"]);
    expect(back("2026-04-01", "2027-03-31")).toEqual(["2025-04-01", "2026-03-31"]);
    expect(back("2026-12-25", "2026-12-31")).toEqual(["2026-12-18", "2026-12-24"]);
    expect(back("2028-02-01", "2028-02-29", "year")).toEqual(["2027-02-01", "2027-02-28"]);
    expect(earlierPeriod({ from: "", to: "", unbounded: true }, "before")).toBeNull();
    expect([readInsQuery("claims", { compare: "toString" })!.compare, readInsQuery("claims", { compare: "year" })!.compare]).toEqual([null, "year"]);
  });
  it("lays a month out in whole weeks", () => {
    const w = calendarWeeks("2026-12");
    expect(w[0][0]).toBe("2026-11-30");
    expect(w.at(-1)!.at(-1)).toBe("2027-01-03");
    expect(calendarWeeks("2027-02")).toHaveLength(4);
    expect(monthOf("2026-13", "2026-12-30")).toBe("2026-12");
    expect([shiftMonth("2026-12", 1), shiftMonth("2026-01", -1)]).toEqual(["2027-01", "2025-12"]);
  });
});

describe("opening an insurance report", () => {
  it("only picks what the report defines", () => {
    expect(readInsQuery("constructor", {})).toBeNull();
    const q = readInsQuery("claims", { by: "toString", rm: "1; DROP", line: "x", only: "claims" })!;
    expect([q.by, q.ownerId, q.line, q.only]).toEqual(["status", null, null, null]);
    expect(readInsQuery("claims", { only: "settled", line: "personal" })).toMatchObject({ only: "settled", line: "personal" });
  });
  it("is for the insurance team and the firm's report readers", () => {
    expect(seesInsuranceReports(desk())).toBe(true);
    expect(seesInsuranceReports(desk({ roles: ["rm"], permissions: undefined }))).toBe(false);
    expect(mayOpen(desk(), INSURANCE_REPORTS.commission)).toBe(true);
    // Attendance and leave stay with the owner, as in WCA.
    expect(mayOpen(desk(), INSURANCE_REPORTS.attendance)).toBe(false);
    expect(mayOpen(desk({ roles: ["owner"], permissions: undefined }), INSURANCE_REPORTS.leave)).toBe(true);
  });
  it("opens where the firm keeps it, and not at all without its switch", () => {
    const { commission, business } = INSURANCE_REPORTS, quotes = INSURANCE_REPORTS["insurer-quotes"];
    expect(reportHref("commission", commission, {})).toBe("/dashboard/reports/insurance/commission");
    expect(reportHref("commission", commission, { insuranceCommissionFlow: true })).toBe("/dashboard/insurance/commission?view=report");
    expect(reportHref("business", business, { insuranceCommissionFlow: true })).toBe("/dashboard/reports/insurance/business");
    expect([reportHref("insurer-quotes", quotes, {}), reportHref("insurer-quotes", quotes, { insuranceRfq: true })]).toEqual([null, "/dashboard/reports/insurance/insurer-quotes"]);
  });

  it("names a default grouping, a sort and chart figures that exist", () => {
    for (const [key, r] of Object.entries(INSURANCE_REPORTS)) {
      const figures = r.metrics.map((m) => m.key);
      expect(Object.keys(r.dims), key).toContain(r.defaultBy);
      for (const k of [r.sort, ...r.chart]) expect(figures, key).toContain(k);
      expect(new Set([...figures, ...r.records.map((f) => f.key)]).has("value"), key).toBe(false);
    }
  });
});

describe("targets", () => {
  it("holds a month to a twelfth of the year", () => {
    const book = (premium: number, policies: number) => new Map([["a", { premium, policies }]]);
    const rows = targetRows([{ id: "a", name: "Asha", annual: 1200000, team: true }, { id: "b", name: "Bina", annual: null, team: true }, { id: "c", name: "Chirag", annual: null, team: false }], book(50000, 3), book(600000, 20));
    expect(rows.map((r) => r.name)).toEqual(["Asha", "Bina"]);
    expect(rows[0]).toMatchObject({ monthTarget: 100000, monthDone: 50000, monthPct: 50, policies: 3, yearPct: 50 });
    expect(rows[1]).toMatchObject({ monthTarget: null, monthPct: null, yearPct: null });
    expect([fyStartOfMonth("2027-02"), fyStartOfMonth("2026-04"), lastDay("2027-02")]).toEqual(["2026-04-01", "2026-04-01", "2027-02-28"]);
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("insurance reports on a database", () => {
  const T = crypto.randomUUID(), O = crypto.randomUUID(), A = crypto.randomUUID(), RM = crypto.randomUUID();
  const c1 = crypto.randomUUID(), c2 = crypto.randomUUID(), p1 = crypto.randomUUID();
  const owner = desk({ userId: O, tenantId: T, roles: ["owner"], permissions: undefined }), team = desk({ userId: A, tenantId: T }), rm = desk({ userId: RM, tenantId: T, roles: ["rm"], permissions: undefined });
  let db: typeof import("@/db/client");
  const run = (key: string, sp: Record<string, string> = {}, s = team) => db.withTenant(T, (tx) => runInsuranceReport(tx, s, readInsQuery(key, { period: "all", ...sp })!));
  const records = (key: string, sp: Record<string, string>, s = team) => db.withTenant(T, (tx) => runInsuranceRecords(tx, s, readInsQuery(key, { period: "all", ...sp })!));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB; process.env.APP_DATABASE_URL = TEST_DB;
    db = await import("@/db/client");
    await db.withTenant(T, async (tx) => {
      const x = (q: ReturnType<typeof sql>) => tx.execute(q);
      await x(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      await x(sql`INSERT INTO tenants (id, display_name, legal_name) VALUES (${T}::uuid, 'Reports test', 'Reports test')`);
      for (const [id, name, role] of [[O, "Owner", "owner"], [A, "Asha", "insurance_team"], [RM, "Ravi", "rm"]])
        await x(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${T}::uuid, ${`${id}@x.test`}, ${name}, ARRAY[${role}]::text[], 'active')`);
      for (const [id, name, by] of [[c1, "One", A], [c2, "Two", RM]]) await x(sql`INSERT INTO investors (id, tenant_id, name, rm_id) VALUES (${id}::uuid, ${T}::uuid, ${name}, ${by}::uuid)`);
      const policy = (id: string, inv: string, type: string, status: string, premium: number, due: string, nature: string, extra = sql`NULL::date`) => x(sql`
        INSERT INTO insurance_policies (id, tenant_id, investor_id, policy_type, insurer, plan_name, status, annual_premium, policy_start_date, next_premium_due_date, sold_by_user_id, details, last_premium_date)
        VALUES (${id}::uuid, ${T}::uuid, ${inv}::uuid, ${type}, 'Star', 'P', ${status}, ${premium}, '2026-01-05', ${due}::date, ${A}::uuid, ${JSON.stringify({ businessType: nature, gstAmount: "18.5", basicPremium: "n/a" })}::jsonb, ${extra})`);
      await policy(p1, c1, "health", "active", 1000, "2027-01-04", "new");
      await policy(crypto.randomUUID(), c1, "motor", "matured", 500, "2026-06-10", "renewal");
      await policy(crypto.randomUUID(), c2, "fire", "lapsed", 300, "2026-06-20", "renewal");
      await policy(crypto.randomUUID(), c2, "travel", "cancelled", 90, "2026-06-20", "new");
      // Renewed in place: the due date has moved on a year.
      await policy(crypto.randomUUID(), c2, "health", "active", 200, "2027-06-15", "renewal", sql`'2026-06-14'::date`);
      await x(sql`INSERT INTO insurance_claims (id, tenant_id, proposer_name, investor_id, policy_id, claim_status, claimed_amount, settled_amount, intimation_date, settlement_date, rm_id) VALUES
        (gen_random_uuid(), ${T}::uuid, 'One', ${c1}::uuid, ${p1}::uuid, 'settled_partially', 900, 700, '2026-05-01', '2026-05-11', ${A}::uuid),
        (gen_random_uuid(), ${T}::uuid, 'One', ${c1}::uuid, ${p1}::uuid, 'query', 100, NULL, '2026-06-01', NULL, ${A}::uuid)`);
      await x(sql`INSERT INTO client_opportunities (id, tenant_id, investor_id, product, pipeline, status, expected_value, owner_id, lost_reason, lost_at) VALUES
        (gen_random_uuid(), ${T}::uuid, ${c1}::uuid, 'health_insurance', 'insurance', 'lost', 400, ${A}::uuid, 'Price', now()),
        (gen_random_uuid(), ${T}::uuid, ${c1}::uuid, 'health_insurance', 'insurance', 'open', 250, ${A}::uuid, NULL, NULL)`);
      await x(sql`INSERT INTO leads (id, tenant_id, name, owner_id) VALUES (gen_random_uuid(), ${T}::uuid, 'L1', ${A}::uuid), (gen_random_uuid(), ${T}::uuid, 'Investments only', ${RM}::uuid)`);
    });
  }, 30000);
  afterAll(async () => {
    await db.withTenant(T, async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      for (const t of ["insurance_claims", "insurance_policies", "client_opportunities", "leads", "investors", "users"]) await tx.execute(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${T}::uuid`);
      await tx.execute(sql`DELETE FROM tenants WHERE id = ${T}::uuid`);
    });
  });

  it("runs every report by every grouping, and opens every figure", async () => {
    for (const [key, r] of Object.entries(INSURANCE_REPORTS)) {
      for (const by of Object.keys(r.dims)) {
        const { groups, totals } = await run(key, { by, period: "last_fy" }, owner);
        expect(Array.isArray(groups), `${key} by ${by}`).toBe(true);
        expect(Object.keys(totals).sort(), key).toEqual(r.metrics.map((m) => m.key).sort());
        await records(key, { by, is: BLANK }, owner);
      }
      for (const m of r.metrics.filter((x) => x.only)) await records(key, { only: m.key, records: "1" }, owner);
    }
  }, 60000);

  it("counts business as issued policies, new and renewal apart", async () => {
    const { totals, groups } = await run("business");
    // The cancelled policy is not business; a figure typed as text is not added up.
    expect(totals).toMatchObject({ policies: 4, premium: 2000, new_premium: 1000, renewal_premium: 1000, gst: 74, net: 0 });
    expect(groups).toMatchObject([{ value: A, label: "Asha", share: 100 }]);
    expect((await run("new-business")).totals).toMatchObject({ policies: 1, premium: 1000 });
    expect((await run("business", { line: "commercial" })).totals).toMatchObject({ premium: 800 });
  });

  it("counts a renewal once, however it was renewed", async () => {
    const june = { period: "custom", from: "2026-06-01", to: "2026-06-30" };
    const { totals, groups } = await run("renewals", june);
    expect(totals).toMatchObject({ due: 3, renewed: 2, lost: 1, pending: 0, premium_due: 1000, premium_kept: 700, retention: 66.7 });
    expect(groups.map((g) => [g.label, g.due])).toEqual([["Renewed", 2], ["Lost", 1]]);
    const opened = await records("renewals", { ...june, is: "renewed" });
    expect(opened.rows).toHaveLength(2);
    expect(opened.rows.every((r) => r.outcome === "Renewed" && r.__policy)).toBe(true);
    expect((await run("renewals", { ...june, by: "day" })).groups.map((g) => g.value)).toEqual(["2026-06-20", "2026-06-15", "2026-06-10"]);
    // One that cannot be renewed was never due.
    const renewable = (v: string) => db.withTenant(T, (tx) => tx.execute(sql`UPDATE insurance_policies SET details = details || jsonb_build_object('renewable', ${v}::text) WHERE tenant_id = ${T}::uuid AND policy_type = 'motor'`));
    await renewable("No");
    expect((await run("renewals", june)).totals).toMatchObject({ due: 2, renewed: 1 });
    await renewable("Yes");
    expect((await run("renewals", june)).totals).toMatchObject({ due: 3, renewed: 2 });
  });

  it("adds up claims, leads and lost business", async () => {
    expect((await run("claims")).totals).toMatchObject({ claims: 2, open: 1, settled: 1, claimed: 1000, paid: 700, deducted: 200, days: 10 });
    expect((await run("leads")).totals).toMatchObject({ leads: 1 });
    expect((await run("lost-business")).totals).toMatchObject({ lost: 2, opportunities: 1, renewals: 1, premium: 700 });
    expect((await run("opportunities")).totals).toMatchObject({ opportunities: 2, open: 1, lost: 1, win_rate: 0 });
    expect((await records("claims", { is: "query" })).label).toBe("Insurer query");
  });

  it("counts the quotes clients took, per insurer", async () => {
    const opp = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(4, "0")}${T.slice(-8)}`;
    await db.withTenant(T, async (tx) => {
      const add = async (n: number, chosen: string, status: string) => {
        const rfq = crypto.randomUUID();
        await tx.execute(sql`INSERT INTO client_opportunities (id, tenant_id, investor_id, product, pipeline, status, owner_id, step_details) VALUES (${opp(n)}::uuid, ${T}::uuid, ${c1}::uuid, 'health_insurance', 'insurance', ${status}, ${A}::uuid, ${JSON.stringify({ gi_review: { chosen: { insurer: chosen } } })}::jsonb)`);
        await tx.execute(sql`INSERT INTO insurance_rfqs (id, tenant_id, opportunity_id, rfq_no, policy_type) VALUES (${rfq}::uuid, ${T}::uuid, ${opp(n)}::uuid, ${`CHOSEN-${n}`}, 'health')`);
        for (const [who, state, premium] of [["Star", "quoted", 9000], ["Care", "quoted", 11000], ["Niva", "declined", null]] as const) await tx.execute(sql`INSERT INTO insurance_rfq_quotes (tenant_id, rfq_id, insurer, status, premium, asked_at, replied_at) VALUES (${T}::uuid, ${rfq}::uuid, ${who}, ${state}, ${premium}, '2026-11-01', '2026-11-03')`);
      };
      // Won, chosen and still open, chosen but lost later, nothing chosen.
      await add(1, " star", "won"); await add(2, "Star", "open"); await add(3, "Care", "lost"); await add(4, "", "open");
    });
    const { groups } = await run("insurer-quotes");
    expect(groups.map((g) => [g.label, g.quoted, g.taken, g.win_rate, g.avg_premium]).sort()).toEqual([["Care", 4, 0, 0, 11000], ["Niva", 0, 0, null, null], ["Star", 4, 2, 50, 9000]]);
    expect((await records("insurer-quotes", { is: "Star", only: "taken" })).rows).toHaveLength(2);
    // An answer with no reply date is still an answer; one not in yet is not.
    const replies = async () => (await run("insurer-quotes")).groups.find((g) => g.label === "Star");
    await db.withTenant(T, (tx) => tx.execute(sql`UPDATE insurance_rfq_quotes SET asked_at = now(), replied_at = NULL WHERE tenant_id = ${T}::uuid AND insurer = 'Star'`));
    expect(await replies()).toMatchObject({ asked: 4, waiting: 0, reply_rate: 100, reply_days: null });
    await db.withTenant(T, (tx) => tx.execute(sql`UPDATE insurance_rfq_quotes SET status = 'awaited', premium = NULL WHERE tenant_id = ${T}::uuid AND insurer = 'Star' AND rfq_id IN (SELECT id FROM insurance_rfqs WHERE rfq_no = 'CHOSEN-4')`));
    expect(await replies()).toMatchObject({ asked: 4, waiting: 1, reply_rate: 75 });
    await db.withTenant(T, (tx) => tx.execute(sql`DELETE FROM client_opportunities WHERE tenant_id = ${T}::uuid AND id::text LIKE '00000000-0000-4000-8000-%'`));
  }, 30000);

  it("lists everyone who booked business, so targets add up to the business report", async () => {
    await db.withTenant(T, async (tx) => {
      await tx.execute(sql`UPDATE users SET status = 'offboarded' WHERE id = ${A}::uuid`);
      const rows = await loadInsuranceTargets(tx, owner, "2026-01");
      expect(rows).toMatchObject([{ name: "Asha", monthDone: 2000, policies: 4, yearDone: 2000, monthTarget: null }]);
      await tx.execute(sql`UPDATE users SET status = 'active' WHERE id = ${A}::uuid`);
    });
  });

  it("holds a person to the month's own target, and to a twelfth of the year without one", async () => {
    await db.withTenant(T, async (tx) => {
      const mine = async (month = "2026-01") => (await loadInsuranceTargets(tx, owner, month)).find((r) => r.id === A);
      await tx.execute(sql`INSERT INTO kra_targets (tenant_id, user_id, fiscal_year, metric_key, annual_target) VALUES (${T}::uuid, ${A}::uuid, '2025-26', 'insurance_business', 48000)`);
      expect(await mine()).toMatchObject({ monthTarget: 4000, monthPct: 50, policyTarget: null, policyPct: null });
      // Someone from another firm is left out.
      expect(await saveMonthTargets(tx, T, "2026-01", [{ userId: A, premium: 2500, policies: 5 }, { userId: crypto.randomUUID(), premium: 1, policies: 1 }])).toEqual([A]);
      expect(await mine()).toMatchObject({ monthTarget: 2500, monthPct: 80, policyTarget: 5, policies: 4, policyPct: 80, yearTarget: 48000 });
      expect(await mine("2026-02")).toMatchObject({ monthTarget: 4000, policyTarget: null });
      // Only the policies: the premium goes back to the year's twelfth.
      await saveMonthTargets(tx, T, "2026-01", [{ userId: A, premium: null, policies: 8 }]);
      expect(await mine()).toMatchObject({ monthTarget: 4000, policyTarget: 8 });
      await saveMonthTargets(tx, T, "2026-01", [{ userId: A, premium: null, policies: null }]);
      expect((await loadMonthTargets(tx, T, "2026-01")).size).toBe(0);
      await tx.execute(sql`DELETE FROM kra_targets WHERE tenant_id = ${T}::uuid`);
      // One person's row, for someone who sees everybody; nobody else's for someone who does not.
      expect((await loadInsuranceTargets(tx, owner, "2026-01", A)).map((r) => [r.id, r.policies])).toEqual([[A, 4]]);
      expect(await loadInsuranceTargets(tx, rm, "2026-01", A)).toEqual([]);
      expect((await loadInsuranceTargets(tx, rm, "2026-01", rm.userId)).every((r) => r.id === rm.userId)).toBe(true);
    });
  });

  it("keeps a report to the people named, and always opens it for the owner", async () => {
    await db.withTenant(T, async (tx) => {
      await tx.execute(sql`INSERT INTO insurance_report_access (tenant_id, report_key, user_ids) VALUES (${T}::uuid, 'commission', ARRAY[${A}]::uuid[]), (${T}::uuid, 'export', '{}')`);
      const access = await loadReportAccess(tx, T), opens = (userId: string, roles: string[], key: string) => inReportAccess({ userId, roles } as SessionUser, access, key);
      expect([opens(A, ["insurance_team"], "commission"), opens(rm.userId, ["rm"], "commission"), opens(owner.userId, ["owner"], "commission")]).toEqual([true, false, true]);
      expect([opens(rm.userId, ["rm"], "business"), opens(A, ["insurance_team"], "export")]).toEqual([true, false]);
      await tx.execute(sql`DELETE FROM insurance_report_access WHERE tenant_id = ${T}::uuid`);
    });
    expect(["business", "targets", "export", "toString", "nothing"].map(isAccessKey)).toEqual([true, true, true, false, false]);
  });

  it("shows an RM their own book only", async () => {
    // Ravi's client has the fire, the travel and the health policy; the first and last are business.
    expect((await run("business", {}, rm)).totals).toMatchObject({ policies: 2, premium: 500 });
    expect((await records("business", { records: "1", only: "renewal_premium" }, rm)).rows.map((r) => r.client)).toEqual(["Two", "Two"]);
  });
});
