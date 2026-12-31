/**
 * Every dashboard's figures and filters against a real database.
 *
 *   - a figure equals the sum worked out by hand from the seeded records,
 *     under every RM, branch, category and date filter;
 *   - the team and branch columns add up to the tile above them;
 *   - the RM and Branch Head dashboards say what the Owner Dashboard says for
 *     the same people and period;
 *   - a figure's link lists the records it counted;
 *   - every loader runs under every filter it accepts (a filter that breaks a
 *     query leaves its card empty).
 *
 * Needs a migrated Postgres via TEST_DATABASE_URL — skipped otherwise. Builds
 * its own throwaway firm and removes it afterwards.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID as id } from "node:crypto";
import type { Tx } from "@/db/client";
import type { MetricScope } from "@/lib/metrics/scope";
import type { BookScope, MyWindow } from "@/lib/dashboard/my/window";
import type { InsFilter, InsWindow } from "@/lib/dashboard/insurance/window";
import type { OpsFilter, OpsWindow } from "@/lib/dashboard/ops/window";
import type { DataAccess } from "@/lib/dashboards/system/access";
import type { ClaimWindow } from "@/lib/dashboard/claims/window";

const TEST_DB = process.env.TEST_DATABASE_URL;

const T = id();
const N = id(), S = id(); // branches
const rmA = id(), rmB = id(), exRm = id(), opsU = id();
type Client = { id: string; name: string; rm: string | null; br: string | null; cat: string | null; aum: number; status: string; on: string | null };
const C: Client[] = [
  { id: id(), name: "Asha", rm: rmA, br: N, cat: "A", aum: 1_000_000, status: "active", on: "2026-05-10T10:00:00+05:30" },
  // 00:30 on 1 June in India is still 31 May in UTC.
  { id: id(), name: "Bharat", rm: rmA, br: N, cat: "B", aum: 500_000, status: "redemption_risk", on: "2026-06-01T00:30:00+05:30" },
  { id: id(), name: "Chitra", rm: rmB, br: S, cat: "A", aum: 700_000, status: "active", on: "2025-08-01T10:00:00+05:30" },
  { id: id(), name: "Dev", rm: null, br: N, cat: null, aum: 90_000, status: "active", on: null },
  { id: id(), name: "Esha", rm: rmB, br: null, cat: null, aum: 60_000, status: "active", on: null },
  { id: id(), name: "Firoz", rm: rmA, br: N, cat: "A", aum: 999_999, status: "closed", on: "2026-05-20T10:00:00+05:30" },
];
const [asha, bharat, chitra, dev, , firoz] = C;
const live = C.filter((c) => c.status !== "closed");
const sips = [
  { c: asha, amount: 10_000, f: "monthly", st: "active" },
  { c: bharat, amount: 30_000, f: "quarterly", st: "active" },
  { c: chitra, amount: 5_000, f: "monthly", st: "active" },
  { c: dev, amount: 2_000, f: "monthly", st: "active" },
  { c: chitra, amount: 7_000, f: "monthly", st: "stopped" },
  { c: firoz, amount: 9_000, f: "monthly", st: "active" },
];
const perMonth = (s: (typeof sips)[number]) => (s.f === "quarterly" ? s.amount / 3 : s.amount);
// Booked lines: `by` is who booked it — the client's RM still gets the credit.
const booked = [
  { c: asha, by: rmA, day: "2026-06-05", t: "lumpsum", amount: 100_000 },
  { c: asha, by: exRm, day: "2026-06-30", t: "lumpsum", amount: 40_000 },
  { c: bharat, by: rmA, day: "2026-06-10", t: "redemption", amount: 25_000 },
  { c: chitra, by: rmB, day: "2026-06-15", t: "lumpsum", amount: 60_000 },
  { c: dev, by: rmA, day: "2026-06-20", t: "lumpsum", amount: 8_000 },
  { c: asha, by: rmA, day: "2026-05-31", t: "lumpsum", amount: 1_000 },
  { c: chitra, by: rmB, day: "2026-07-01", t: "lumpsum", amount: 2_000 },
];
const policies = [
  { id: id(), c: asha, by: rmA, ins: "HDFC Life", type: "term", prem: 50_000, start: "2026-06-12", due: "2026-07-05", st: "active" },
  { id: id(), c: chitra, by: rmB, ins: "ICICI Lombard", type: "motor", prem: 20_000, start: "2026-06-18", due: "2026-08-20", st: "active" },
  { id: id(), c: bharat, by: rmA, ins: "HDFC Life", type: "health", prem: 30_000, start: "2025-06-18", due: "2026-06-18", st: "active" },
  { id: id(), c: dev, by: null, ins: "HDFC Life", type: "health", prem: 15_000, start: "2026-06-25", due: null, st: "lapsed" },
];
const claims = [
  { id: id(), p: policies[0], st: "under_process", day: "2026-06-14", settledOn: null, claimed: 80_000, settled: 0 },
  { id: id(), p: policies[1], st: "settled_fully", day: "2026-05-02", settledOn: "2026-06-20", claimed: 9_000, settled: 8_000 },
  { id: id(), p: policies[2], st: "file_awaited", day: "2026-06-21", settledOn: null, claimed: 5_000, settled: 0 },
];
const JUNE = { from: "2026-06-01", to: "2026-06-30" };
const today = "2026-06-30";
const sum = <X>(xs: X[], f: (x: X) => number) => xs.reduce((s, x) => s + f(x), 0);

describe.skipIf(!TEST_DB)("dashboard figures (DB)", () => {
  let withTenant: typeof import("@/db/client").withTenant;
  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  let m: typeof import("@/lib/metrics");
  let t: import("@/lib/dashboard/thresholds").DashboardThresholds;
  const run = <X>(fn: (tx: Tx) => Promise<X>) => withTenant(T, fn);

  const win = (scope: BookScope, staff: string[], p = JUNE): MyWindow => ({
    scope, staff, possessive: null, ...p, prevFrom: "2026-05-01", prevTo: "2026-05-31",
    fyStart: "2026-04-01", fiscalYear: "2026-27", fyPace: 0.25, today,
  });
  const ins = (filter: InsFilter = {}, p = JUNE): InsWindow => ({
    tenantId: T, userId: rmA, scope: { kind: "firm" }, filter, ...p, periodLabel: "June", prevFrom: "2026-05-01",
    prevTo: "2026-05-31", prevLabel: "May", fyStart: "2026-04-01", pyFrom: "2025-04-01", pyTo: "2025-06-30", today, t,
  });
  const ops = (filter: OpsFilter = {}): OpsWindow =>
    ({ tenantId: T, userId: opsU, scope: { kind: "firm" }, filter, ...JUNE, today, periodLabel: "June", t });
  const clm = (filter: ClaimWindow["filter"] = {}): ClaimWindow => ({
    tenantId: T, userId: opsU, scope: { kind: "firm" }, filter, ...JUNE, periodLabel: "June", prevFrom: "2026-05-01",
    prevTo: "2026-05-31", prevLabel: "May", fyStart: "2026-04-01", today, t, highValue: 50_000, noUpdateDays: 7, clientUpdateDays: 7,
  });

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withTenant, withSystem } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    m = await import("@/lib/metrics");
    const { loadDashboardThresholds } = await import("@/lib/dashboard/thresholds");
    await withSystem(async (tx) => {
      await tx.execute(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${T}::uuid, 'Numbers', 'Numbers', ${`ARN-DN-${T.slice(0, 6)}`})`);
      for (const [b, name] of [[N, "North"], [S, "South"]]) {
        await tx.execute(sql`INSERT INTO branches (id, tenant_id, name, code) VALUES (${b}::uuid, ${T}::uuid, ${name}, ${name.slice(0, 1)})`);
      }
      for (const [u, name, b, role, st] of [[rmA, "Rm A", N, "rm", "active"], [rmB, "Rm B", S, "rm", "active"],
        [exRm, "Ex Rm", N, "rm", "offboarded"], [opsU, "Ops", N, "ops", "active"]]) {
        await tx.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status, branch_id)
          VALUES (${u}::uuid, ${T}::uuid, ${`${u.slice(0, 8)}@numbers.test`}, ${name}, ARRAY[${role}]::text[], ${st}, ${b}::uuid)`);
      }
      for (const [k, c] of C.entries()) {
        await tx.execute(sql`INSERT INTO investors (id, tenant_id, name, pan, status, rm_id, branch_id, client_category, aum, onboarded_at)
          VALUES (${c.id}::uuid, ${T}::uuid, ${c.name}, ${`DNTPL${1000 + k}A`}, ${c.status}, ${c.rm}::uuid, ${c.br}::uuid, ${c.cat}, ${c.aum}, ${c.on}::timestamptz)`);
      }
      for (const s of sips) {
        await tx.execute(sql`INSERT INTO sips (tenant_id, investor_id, scheme_name, amount, frequency, status, start_date)
          VALUES (${T}::uuid, ${s.c.id}::uuid, 'Test Fund', ${s.amount}, ${s.f}, ${s.st}, '2026-05-01')`);
      }
      for (const b of booked) {
        const e = id();
        await tx.execute(sql`INSERT INTO business_entries (id, tenant_id, investor_id, client_name, product_type, business_date, status, rm_id, total_amount)
          VALUES (${e}::uuid, ${T}::uuid, ${b.c.id}::uuid, ${b.c.name}, 'mf', ${b.day}, 'confirmed', ${b.by}::uuid, ${b.amount})`);
        await tx.execute(sql`INSERT INTO business_entry_lines (tenant_id, entry_id, scheme_name, txn_type, amount)
          VALUES (${T}::uuid, ${e}::uuid, 'Test Fund', ${b.t}, ${b.amount})`);
      }
      for (const p of policies) {
        await tx.execute(sql`INSERT INTO insurance_policies (id, tenant_id, investor_id, insurer, plan_name, policy_type, annual_premium, risk_cover_start_date, next_premium_due_date, status, sold_by_user_id)
          VALUES (${p.id}::uuid, ${T}::uuid, ${p.c.id}::uuid, ${p.ins}, 'Plan', ${p.type}, ${p.prem}, ${p.start}, ${p.due}, ${p.st}, ${p.by}::uuid)`);
      }
      for (const c of claims) {
        await tx.execute(sql`INSERT INTO insurance_claims (id, tenant_id, policy_id, investor_id, insurer, proposer_name, claim_status, claim_type, intimation_date, settlement_date, claimed_amount, settled_amount)
          VALUES (${c.id}::uuid, ${T}::uuid, ${c.p.id}::uuid, ${c.p.c.id}::uuid, ${c.p.ins}, ${c.p.c.name}, ${c.st}, 'health', ${c.day}, ${c.settledOn}, ${c.claimed}, ${c.settled})`);
      }
      // One request each for Asha (Ops) and Chitra (nobody), and a feedback answer that is not a request.
      for (const [c, who, type, n] of [[asha.id, opsU, "bank_update", 1], [chitra.id, null, "complaint", 2], [asha.id, null, "feedback", 3]] as const) {
        await tx.execute(sql`INSERT INTO service_requests (tenant_id, ticket_no, investor_id, type, subject, status, assigned_to_user_id)
          VALUES (${T}::uuid, ${`DN-${n}`}, ${c}::uuid, ${type}, 'S', 'open', ${who}::uuid)`);
      }
      // 00:30 and 23:30 on 30 June in India: both are that day.
      for (const at of ["2026-06-30T00:30:00+05:30", "2026-06-30T23:30:00+05:30", "2026-07-01T00:30:00+05:30"]) {
        await tx.execute(sql`INSERT INTO review_meetings (tenant_id, investor_id, rm_id, category, meeting_type, meeting_mode, status, meeting_date)
          VALUES (${T}::uuid, ${asha.id}::uuid, ${rmA}::uuid, 'review', 'review', 'in_person', 'completed', ${at}::timestamptz)`);
      }
      for (const [who, st, type, c] of [[opsU, "open", "transaction", asha.id], [null, "open", "kyc", chitra.id], [opsU, "completed", "transaction", asha.id]] as const) {
        await tx.execute(sql`INSERT INTO tasks (tenant_id, subject_type, subject_id, related_investor_id, type, title, priority, status, assignee_id, department, due_at)
          VALUES (${T}::uuid, 'investor', ${c}::uuid, ${c}::uuid, ${type}, 'Work', 'normal', ${st}, ${who}::uuid, 'operations', now() - interval '2 days')`);
      }
    });
    t = await run((tx) => loadDashboardThresholds(tx));
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    await withSystem(async (tx) => {
      for (const x of ["tasks", "review_meetings", "service_requests", "insurance_claims", "insurance_policies", "business_entry_lines", "business_entries", "sips", "investors", "users", "branches"]) {
        await tx.execute(sql`DELETE FROM ${sql.raw(x)} WHERE tenant_id = ${T}::uuid`);
      }
      await tx.execute(sql`DELETE FROM tenants WHERE id = ${T}::uuid`);
    }).catch(() => undefined);
  });

  const FILTERS: Array<[string, Partial<MetricScope>, (c: Client) => boolean]> = [
    ["no filter", {}, () => true],
    ["one RM", { rmIds: [rmA] }, (c) => c.rm === rmA],
    ["two RMs", { rmIds: [rmA, rmB] }, (c) => c.rm != null],
    ["one branch", { branchIds: [N] }, (c) => c.br === N],
    ["a category", { categories: ["A"] }, (c) => c.cat === "A"],
    ["no category", { categories: ["none"] }, (c) => !c.cat],
    ["branch and category", { branchIds: [N], categories: ["A"] }, (c) => c.br === N && c.cat === "A"],
  ];

  it.each(FILTERS)("AUM, clients, SIP book and booked business under %s", async (_n, f, keep) => {
    await run(async (tx) => {
      const s: MetricScope = { tenantId: T, ...f };
      const mine = live.filter(keep);
      expect((await m.getAUM(tx, s)).aum).toBe(sum(mine, (c) => c.aum));
      expect((await m.getActiveClients(tx, s)).clients).toBe(mine.length);
      expect((await m.getSipBook(tx, s)).monthly).toBeCloseTo(sum(sips.filter((x) => x.st === "active" && mine.includes(x.c)), perMonth), 2);
      // A client with no RM counts for the RM who booked the business.
      const lines = booked.filter((b) => b.day >= JUNE.from && b.day <= JUNE.to && keep({ ...b.c, rm: b.c.rm ?? b.by }));
      const net = sum(lines, (b) => (b.t === "redemption" ? -b.amount : b.amount));
      expect((await m.getBookedBusiness(tx, s, JUNE)).current?.net).toBe(net);
      // The list a business figure opens holds exactly its entries.
      const rows = (await tx.execute(sql`SELECT COUNT(*)::int AS n FROM business_entries WHERE id IN ${await m.bookedEntryIdsSql(tx, s, JUNE)}`)).rows as Array<{ n: number }>;
      expect(rows[0].n).toBe(lines.length);
      // New clients by India's date, whatever their status today.
      expect(await m.getNewClients(tx, s, JUNE)).toBe([bharat].filter(keep).length);
      expect(await m.getNewClients(tx, s, { from: "2026-05-01", to: "2026-05-31" })).toBe([asha, firoz].filter(keep).length);
    });
  });

  it("the team and branch columns add up to the tiles", async () => {
    await run(async (tx) => {
      const s = { tenantId: T };
      const total = (await m.getBookedBusiness(tx, s, JUNE)).current!.net;
      const aum = (await m.getAUM(tx, s)).aum;
      const sip = (await m.getSipBook(tx, s)).monthly;
      const add = (x: Map<unknown, number>) => sum([...x.values()], (v) => v);
      for (const book of [await m.getBookByRm(tx, s), await m.getBookByBranch(tx, s)]) {
        expect(sum([...book.values()], (v) => v.aum)).toBe(aum);
        expect(sum([...book.values()], (v) => v.clients)).toBe(live.length);
      }
      expect(add(await m.getSipBookByRm(tx, s))).toBeCloseTo(sip, 2);
      expect(add(await m.getSipBookByBranch(tx, s))).toBeCloseTo(sip, 2);
      expect(add((await m.getBookedNetByRm(tx, s, JUNE)).byRm)).toBe(total);
      expect(add((await m.getBookedNetByBranch(tx, s, JUNE)).byBranch)).toBe(total);
    });
  });

  it("the RM and Branch Head dashboards agree with the Owner Dashboard", async () => {
    const { loadMyKpis } = await import("@/lib/dashboard/my/kpis");
    const { loadRmLedger, sumLedger } = await import("@/lib/dashboard/branch/rm-ledger");
    await run(async (tx) => {
      for (const [w, s] of [
        [win({ kind: "rm", userId: rmA }, [rmA]), { tenantId: T, rmIds: [rmA] }],
        [win({ kind: "branch", branchId: N }, [rmA, exRm, opsU]), { tenantId: T, branchIds: [N] }],
        [win({ kind: "rm", userId: rmA, filter: { categories: ["A"] } }, [rmA]), { tenantId: T, rmIds: [rmA], categories: ["A"] }],
      ] as Array<[MyWindow, MetricScope]>) {
        const k = new Map((await loadMyKpis(tx, w)).map((x) => [x.key, x.value]));
        const b = (await m.getBookedBusiness(tx, s, JUNE)).current!;
        expect(k.get("aum")).toBe((await m.getAUM(tx, s)).aum);
        expect(k.get("sip_book")).toBeCloseTo((await m.getSipBook(tx, s)).monthly, 2);
        expect(k.get("gross_investment")).toBe(b.gross);
        expect(k.get("redemption")).toBe(b.redemption);
        expect(k.get("net_business")).toBe(b.net);
        expect(k.get("new_clients")).toBe(await m.getNewClients(tx, s, JUNE));
      }
      const w = win({ kind: "branch", branchId: N }, [rmA, exRm, opsU]);
      const rows = await loadRmLedger(tx, w, { sipRejectionSlaDays: 3 });
      const s = { tenantId: T, branchIds: [N] };
      expect(sumLedger(rows, "aum")).toBe((await m.getAUM(tx, s)).aum);
      expect(sumLedger(rows, "clients")).toBe((await m.getActiveClients(tx, s)).clients);
      expect(sumLedger(rows, "sipBook")).toBeCloseTo((await m.getSipBook(tx, s)).monthly, 2);
      const b = (await m.getBookedBusiness(tx, s, JUNE)).current!;
      expect(sumLedger(rows, "grossInvestment") - sumLedger(rows, "redemption")).toBe(b.net);
      expect(sumLedger(rows, "newClients")).toBe(await m.getNewClients(tx, s, JUNE));
    });
  });

  it("counts a day's meetings on India's calendar", async () => {
    const { onIndiaTime } = await import("@/lib/dashboard/run-limit");
    const { loadWindowMetrics } = await import("@/lib/dashboard/branch/sections");
    const w = win({ kind: "rm", userId: rmA }, [rmA]);
    const day = await run(onIndiaTime((tx) => loadWindowMetrics(tx, w, "2026-06-30", "2026-06-30")));
    expect(day.meetings).toBe(2);
  });

  it("insurance: one premium on the Owner, RM and Insurance dashboards, and filters narrow it", async () => {
    const { loadBiz, pick } = await import("@/lib/dashboard/insurance/business");
    const { loadClaimSnapshot } = await import("@/lib/dashboard/insurance/claims");
    await run(async (tx) => {
      const june = policies.filter((p) => p.start >= JUNE.from && p.start <= JUNE.to);
      expect((await m.getInsurancePremium(tx, { tenantId: T }, JUNE)).premium).toBe(sum(june, (p) => p.prem));
      const total = async (f: InsFilter) => { const x = pick(await loadBiz(tx, ins(f), [{ k: "cur", ...JUNE }]), "cur"); return x.newAmt + x.renAmt; };
      expect(await total({})).toBe(sum(june, (p) => p.prem));
      expect(await total({ insurer: "hdfc life" })).toBe(65_000);
      expect(await total({ line: "commercial" })).toBe(20_000);
      expect(await total({ categories: ["A"] })).toBe(70_000);
      expect(await total({ ownerId: rmA })).toBe(50_000);
      // The RM and Branch desks: the same policies, dated and attributed the same way.
      const { loadMyKpis } = await import("@/lib/dashboard/my/kpis");
      const { loadRmLedger } = await import("@/lib/dashboard/branch/rm-ledger");
      const { loadInsuranceSnapshot } = await import("@/lib/dashboard/branch/sections");
      const tile = async (w: MyWindow) => (await loadMyKpis(tx, w)).find((k) => k.key === "insurance")?.value;
      const branchPremium = (await m.getInsurancePremium(tx, { tenantId: T, branchIds: [N] }, JUNE)).premium;
      const bw = win({ kind: "branch", branchId: N }, [rmA, exRm]);
      expect(await tile(win({ kind: "rm", userId: rmA }, [rmA]))).toBe(50_000);
      expect(branchPremium).toBeGreaterThan(0);
      expect(await tile(bw)).toBe(branchPremium);
      expect((await loadInsuranceSnapshot(tx, bw)).newPremium).toBe(branchPremium);
      expect(sum(await loadRmLedger(tx, bw, { sipRejectionSlaDays: 3 }), (r) => r.insurance ?? 0)).toBe(branchPremium);
      // Claims: logged by the day intimated, settled by the settlement day; the policy's filters reach them.
      const c = await loadClaimSnapshot(tx, ins(), JUNE.from, JUNE.to);
      expect([c.all.logged, c.all.settled, c.all.open]).toEqual([2, 1, 2]);
      const cut = async (f: InsFilter) => (await loadClaimSnapshot(tx, ins(f), JUNE.from, JUNE.to)).all;
      expect((await cut({ claimGroup: "fnr" })).open).toBe(1);
      expect((await cut({ categories: ["A"] })).open).toBe(1);
      expect((await cut({ statuses: ["active"], line: "personal" })).open).toBe(2);
      expect((await cut({ claimGroup: "settled" })).settledAmount).toBe(8_000);
    });
  });

  it("claims: the Claims Dashboard and the Insurance Team Dashboard count the same claims", async () => {
    const { loadClaimSet } = await import("@/lib/dashboard/claims/set");
    const { kpiStrip } = await import("@/lib/dashboard/claims/analysis");
    const { loadClaimSnapshot } = await import("@/lib/dashboard/insurance/claims");
    const { claimClosedOnSql } = await import("@/lib/insurance/book");
    await run(async (tx) => {
      const k = kpiStrip(await loadClaimSet(tx, clm(), "2025-04-01"), clm());
      const c = (await loadClaimSnapshot(tx, ins(), JUNE.from, JUNE.to)).all;
      expect([k.loggedPeriod.n, k.settled.n, k.open.n]).toEqual([c.logged, c.settled, c.open]);
      const r = (await tx.execute(sql`SELECT id FROM insurance_claims c WHERE tenant_id = ${T}::uuid
        AND ${claimClosedOnSql("c", T)} BETWEEN ${JUNE.from}::date AND ${JUNE.to}::date`)).rows as Array<{ id: string }>;
      expect(r.map((x) => x.id)).toEqual([claims[1].id]);
    });
  });

  it("operations: executive and pending-with filters, and feedback is not a request", async () => {
    const x = await import("@/lib/dashboard/ops/exceptions");
    const { loadCommandStrip } = await import("@/lib/dashboard/ops/queue");
    const { loadOpsRequestList } = await import("@/lib/dashboard/ops/request-list");
    await run(async (tx) => {
      expect((await x.loadQueries(tx, ops())).open).toBe(2);
      expect((await x.loadQueries(tx, ops({ execIds: [opsU] }))).open).toBe(1);
      expect((await x.loadUnassigned(tx, ops())).queries).toBe(1);
      expect((await m.getOpenServiceRequests(tx, { tenantId: T })).open).toBe(2);
      const all = await loadOpsRequestList(tx, ops(), "open", 1e6);
      expect(all.total).toBe(2);
      expect((await loadOpsRequestList(tx, ops({ execIds: [opsU] }), "open", 1e6)).total).toBe(1);
      expect((await loadOpsRequestList(tx, ops({ execIds: ["none"] }), "open", 1e6)).total).toBe(1);
      expect((await loadOpsRequestList(tx, ops({ rmIds: [rmB] }), "open", 1e6)).total).toBe(1);
      expect((await loadOpsRequestList(tx, ops(), "no_remarks", 1e6)).total).toBe(2);
      await loadCommandStrip(tx, ops({ pendingWith: ["operations"] }));
    });
  });

  /** Run every job, four at a time and each in its own transaction as the dashboards do; returns what failed. */
  async function failures(jobs: Array<[string, (tx: Tx) => Promise<unknown>]>): Promise<string[]> {
    const failed: string[] = [];
    const next = jobs[Symbol.iterator]();
    await Promise.all([1, 2, 3, 4].map(async () => {
      for (const [name, fn] of next) {
        await run(fn).catch((e: unknown) => {
          const c = (e as { cause?: Error }).cause ?? (e as Error);
          failed.push(`${name}: ${String(c.message).slice(0, 200)}`);
        });
      }
    }));
    return failed;
  }

  it("every Owner Dashboard card runs under every filter it honours", async () => {
    const { widgetRegistry } = await import("@/components/dashboards/system/registry");
    const { SYSTEM_WIDGETS_BY_KEY } = await import("@/lib/dashboards/system/catalog");
    const { scopeFor, stateForWidget } = await import("@/lib/dashboards/system/access");
    const { resolvePeriod } = await import("@/lib/dashboards/system/period");
    const session = { userId: opsU, tenantId: T, roles: ["owner"], branchId: null, permissions: {}, name: "Ops", email: "o@numbers.test" } as never;
    const reg = widgetRegistry("/dashboard/x", session);
    const jobs: Array<[string, (tx: Tx) => Promise<unknown>]> = [];
    for (const values of [{}, { rm: [rmA] }, { branch: [N] }, { segment: ["gold"], category: ["A", "none"], amc: ["HDFC Mutual Fund"] },
      { product: ["mf"], leadSource: ["referral"], tags: ["vip"], family: [id()] }]) {
      for (const access of [{ kind: "firm" }, { kind: "branch", branchId: N }, { kind: "team", userId: rmA, memberIds: [rmA, exRm] }] as DataAccess[]) {
        if (access.kind !== "firm" && Object.keys(values).length > 1) continue;
        for (const [key, w] of Object.entries(reg)) {
          const state = stateForWidget({ period: "custom", ...JUNE, values }, SYSTEM_WIDGETS_BY_KEY[key].supports);
          const ctx = {
            session, tenantId: T, access, state, period: resolvePeriod("custom", { ...JUNE, today }), scope: scopeFor(T, session, access, state),
            thresholds: t, branchCount: 2, userNames: new Map(), branchNames: new Map(),
          } as unknown as Parameters<typeof w.render>[1];
          jobs.push([`${key} · ${access.kind} ${JSON.stringify(Object.keys(values))}`, async (tx) => { await w.render(tx, ctx); await w.csv?.(tx, ctx); }]);
        }
      }
    }
    expect(jobs.length).toBeGreaterThan(200);
    expect(await failures(jobs)).toEqual([]);
  }, 240_000);

  it("every loader runs under every filter", async () => {
    const [kp, cl, pl, dk, ac, sc, lg, ib, ia, ic, il, iq, ir, iv, it2, ip, ig, oq, ofl, oe, op, os, cs, ca] = await Promise.all([
      import("@/lib/dashboard/my/kpis"), import("@/lib/dashboard/my/clients"), import("@/lib/dashboard/my/pipeline"),
      import("@/lib/dashboard/my/desk"), import("@/lib/dashboard/my/actions"), import("@/lib/dashboard/branch/sections"),
      import("@/lib/dashboard/branch/rm-ledger"), import("@/lib/dashboard/insurance/business"), import("@/lib/dashboard/insurance/attention"),
      import("@/lib/dashboard/insurance/clients"), import("@/lib/dashboard/insurance/lost"), import("@/lib/dashboard/insurance/quality"),
      import("@/lib/dashboard/insurance/renewals"), import("@/lib/dashboard/insurance/review"), import("@/lib/dashboard/insurance/team"),
      import("@/lib/dashboard/insurance/pipeline"), import("@/lib/dashboard/insurance/targets"), import("@/lib/dashboard/ops/queue"),
      import("@/lib/dashboard/ops/flow"), import("@/lib/dashboard/ops/exceptions"), import("@/lib/dashboard/ops/people"),
      import("@/lib/dashboard/ops/sip"), import("@/lib/dashboard/claims/set"), import("@/lib/dashboard/insurance/claims"),
    ]);
    type Job = [string, (tx: Tx) => Promise<unknown>];
    const jobs: Job[] = [];
    const add = (label: string, fns: Record<string, (tx: Tx) => Promise<unknown>>) => {
      for (const [k, fn] of Object.entries(fns)) jobs.push([`${k} · ${label}`, fn]);
    };
    const client = { categories: ["A", "none"], type: "individual" as const, cohort: { kind: "new" as const, since: "2026-04-01" }, activity: "active" as const, city: "Surat", source: "referral" };
    for (const [label, w] of [
      ["RM", win({ kind: "rm", userId: rmA }, [rmA])],
      ["RM, client filters", win({ kind: "rm", userId: rmA, filter: client }, [rmA])],
      ["RM, no lead source", win({ kind: "rm", userId: rmA, filter: { source: "__none__", type: "head", activity: "inactive", cohort: { kind: "existing", since: "2026-04-01" }, familyId: id() } }, [rmA])],
      ["branch", win({ kind: "branch", branchId: N }, [rmA, exRm, opsU])],
      ["branch, one RM", win({ kind: "branch", branchId: N, rmId: rmA, filter: client }, [rmA])],
    ] as Array<[string, MyWindow]>) {
      add(label, {
        kpis: (tx) => kp.loadMyKpis(tx, w), meters: (tx) => kp.loadTargetMeters(tx, w), monthly: (tx) => kp.loadMonthlySummary(tx, w), trend: (tx) => kp.loadMyTrend(tx, w),
        book: (tx) => cl.loadClientBook(tx, w), key: (tx) => cl.loadKeyClients(tx, w), opps: (tx) => cl.loadOpportunities(tx, w), risk: (tx) => cl.loadRiskDesk(tx, w),
        quality: (tx) => cl.loadDataQuality(tx, w), contact: (tx) => cl.loadContactGap(tx, w), reviews: (tx) => cl.loadReviewDesk(tx, w),
        meetings: (tx) => pl.loadMeetingDesk(tx, w), funnel: (tx) => pl.loadLeadFunnel(tx, w), proposals: (tx) => pl.loadProposalDesk(tx, w), sip: (tx) => pl.loadSipHealth(tx, w),
        redemptions: (tx) => pl.loadRedemptionWatch(tx, w), tasks: (tx) => pl.loadMyTasks(tx, w), queries: (tx) => pl.loadMyQueries(tx, w), insurance: (tx) => pl.loadInsuranceView(tx, w),
        day: (tx) => dk.loadMyDay(tx, w, t, today), overdue: (tx) => dk.loadOverdue(tx, w, t), worklist: (tx) => dk.loadWorklist(tx, w, t, today), upcoming: (tx) => dk.loadUpcoming(tx, w),
        prep: (tx) => dk.loadMeetingPrep(tx, w), leads: (tx) => dk.loadLeadActions(tx, w, 21), debit: (tx) => dk.loadSipDebitHealth(tx, w, T), onboarding: (tx) => dk.loadOnboarding(tx, w),
        sources: (tx) => dk.loadSourceAnalysis(tx, w), progress: (tx) => dk.loadTodayProgress(tx, w), flow: (tx) => dk.loadFlowByMonth(tx, w),
        actions: (tx) => ac.loadActionCentre(tx, w),
        window: (tx) => sc.loadWindowMetrics(tx, w, w.from, w.to),
        snapshot: (tx) => sc.loadInsuranceSnapshot(tx, w), opsSnap: (tx) => sc.loadOpsSnapshot(tx, w),
        ...(w.scope.kind === "branch" ? {
          // What the Branch Head page builds from its ledger, attention cards and reviews included.
          ledger: async (tx: Tx) => {
            const rows = await lg.loadRmLedger(tx, w, { sipRejectionSlaDays: 3 });
            await sc.loadSipPerformance(tx, w, rows, null, "linear");
            await sc.loadInvestmentFlow(tx, w, "mtd");
            await sc.loadAcquisition(tx, w, rows, null, "linear");
            await sc.loadAttention(tx, w, rows, t, { highValue: 5e5, phase: 0.25 });
            await sc.loadReviewMode(tx, w, "weekly", () => null, "linear");
          },
        } : {}),
      });
    }
    for (const f of [{}, { ownerId: rmA, branchId: N }, { execId: rmA }, { clientType: "individual", mf: "yes" }, { statuses: ["active"], band: "b1" },
      { source: "none", industry: "none" }, { source: "referral", industry: "trader", lossReason: "none" }, { nature: "renewal" }, { groups: ["life"], insurer: "hdfc life" },
      { claimGroup: "query", claimType: "health", categories: ["A", "none"] }] as InsFilter[]) {
      const w = ins(f);
      add(`insurance ${JSON.stringify(f)}`, {
        biz: (tx) => ib.loadBiz(tx, w, [{ k: "cur", ...JUNE }], ["branch", "owner"]), trend: (tx) => ib.loadTrend(tx, w), attention: (tx) => ia.loadRenewalAttention(tx, w), gaps: (tx) => ia.loadBranchGaps(tx, w),
        fresh: (tx) => ic.loadNewClients(tx, w, w.from, w.to), corp: (tx) => ic.loadCorporateClients(tx, w, w.from, w.to), cover: (tx) => ic.loadCoverage(tx, w), cuts: (tx) => ic.loadBookCuts(tx, w), industry: (tx) => ic.loadIndustry(tx, w),
        lost: (tx) => il.loadLost(tx, w, w.from, w.to), quality: (tx) => iq.loadQuality(tx, w), buckets: (tx) => ir.loadRenewalBuckets(tx, w), retention: (tx) => ir.loadRetention(tx, w, w.fyStart, today), atRisk: (tx) => ir.loadAtRisk(tx, w), timeline: (tx) => ir.loadRenewalTimeline(tx, w),
        mom: (tx) => iv.loadMoM(tx, w), monthly: (tx) => iv.loadMonthly(tx, w), people: (tx) => it2.loadPeople(tx, w), team: (tx) => it2.loadInsuranceTeam(tx, w), meetings: (tx) => it2.loadMeetings(tx, w), insurers: (tx) => it2.loadInsurers(tx, w, new Map()),
        pipeline: (tx) => ip.loadPipeline(tx, w), issuance: (tx) => ip.loadIssuance(tx, w), proposals: (tx) => ip.loadInsuranceProposals(tx, w), targets: (tx) => ig.loadAnnualTargets(tx, w), scorecard: (tx) => ig.loadFyScorecard(tx, w),
        claims: (tx) => ca.loadClaimSnapshot(tx, w, w.from, w.to), settlement: (tx) => ca.loadSettlement(tx, w, w.from, w.to), ageing: (tx) => ca.loadClaimAgeing(tx, w), escalations: (tx) => ca.loadEscalations(tx, w), byInsurer: (tx) => ca.loadOpenClaimsByInsurer(tx, w),
      });
    }
    for (const f of [{}, { branchIds: [N], rmIds: [rmA] }, { mine: opsU, categories: ["A"] }, { execIds: ["none", opsU] }, { pendingWith: ["operations"], statuses: ["open"] }, { kinds: ["kyc"], priorities: ["normal"], due: ["overdue"] }] as OpsFilter[]) {
      const w = ops(f);
      add(`operations ${JSON.stringify(f)}`, {
        strip: (tx) => oq.loadCommandStrip(tx, w), attention: (tx) => oq.loadAttention(tx, w, 5e5), queue: (tx) => oq.loadQueue(tx, w, 5e5), day: (tx) => oq.loadDayCounts(tx, w, 5e5),
        volume: (tx) => ofl.loadVolume(tx, w, w.from, w.to), value: (tx) => ofl.loadFeedValue(tx, w, w.from, w.to), funnel: (tx) => ofl.loadFunnel(tx, w), due: (tx) => ofl.loadDueView(tx, w), ageing: (tx) => ofl.loadAgeing(tx, w), tat: (tx) => ofl.loadTatByKind(tx, w), carry: (tx) => ofl.loadCarryForward(tx, w), review: (tx) => ofl.loadReview(tx, w, "weekly"),
        pending: (tx) => oe.loadPendingWith(tx, w), queries: (tx) => oe.loadQueries(tx, w), unassigned: (tx) => oe.loadUnassigned(tx, w), stale: (tx) => oe.loadNoUpdate(tx, w, 3), docs: (tx) => oe.loadDocs(tx, w), external: (tx) => oe.loadExternal(tx, w), rejected: (tx) => oe.loadRejected(tx, w), dq: (tx) => oe.loadOpsDataQuality(tx, w),
        team: (tx) => op.loadTeam(tx, w), productivity: (tx) => op.loadProductivity(tx, w), branches: (tx) => op.loadBranchWise(tx, w), rms: (tx) => op.loadRmWise(tx, w), sip: (tx) => os.loadSipControl(tx, w), rejections: (tx) => os.loadRejections(tx, w),
      });
    }
    for (const f of [{}, { line: "personal", branchId: N }, { rmId: rmA, ownerId: "none", insurer: "hdfc life" }] as ClaimWindow["filter"][]) {
      add(`claims ${JSON.stringify(f)}`, { set: (tx) => cs.loadClaimSet(tx, clm(f), "2025-04-01") });
    }
    expect(jobs.length).toBeGreaterThan(400);
    expect(await failures(jobs)).toEqual([]);
  }, 240_000);
});
