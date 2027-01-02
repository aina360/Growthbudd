/**
 * Who a review is counted for (lib/investors/review-clients.ts), against a real
 * database: with the firm setting on "heads" a family counts once, on its head,
 * in every figure and list — and on the default nothing changes.
 *
 * Needs a migrated Postgres via TEST_DATABASE_URL — skipped otherwise. Builds
 * its own throwaway firm and removes it afterwards.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID as id } from "node:crypto";
import type { Tx } from "@/db/client";
import type { MyWindow } from "@/lib/dashboard/my/window";

const TEST_DB = process.env.TEST_DATABASE_URL;

const T = id(), OTHER = id(), BR = id(), RM = id();
const F1 = id(), F2 = id(), F3 = id();
// f: family. Every review fell due 40 days ago. A minute apart: the queue shows a few, and equal dates left which ones to chance.
const C = [
  { id: id(), name: "Head", f: F1, st: "active" },
  { id: id(), name: "Member one", f: F1, st: "active" },
  { id: id(), name: "Member two", f: F1, st: "active" },
  { id: id(), name: "No head", f: F2, st: "active" },
  { id: id(), name: "Closed head", f: F3, st: "closed" },
  { id: id(), name: "Left behind", f: F3, st: "active" },
  { id: id(), name: "Individual", f: null, st: "active" },
  { id: id(), name: "Said member", f: null, st: "active", hh: "Family Member" },
  { id: id(), name: "New one", f: null, st: "active", on: 100 },
  { id: id(), name: "Old one", f: null, st: "active", on: 200 },
] as Array<{ id: string; name: string; f: string | null; st: string; hh?: string; on?: number }>;
const EVERY = ["Head", "Individual", "Left behind", "Member one", "Member two", "New one", "No head", "Old one", "Said member"];
const HEADS = ["Head", "Individual", "Left behind", "New one", "No head", "Old one"];

describe.skipIf(!TEST_DB)("who a review is counted for (DB)", () => {
  let withTenant: typeof import("@/db/client").withTenant;
  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  const run = <X>(fn: (tx: Tx) => Promise<X>) => withTenant(T, fn);
  const setting = (tenant: string, value: string, newDays?: number) => withSystem((tx) => tx.execute(sql`
    INSERT INTO dashboard_settings (tenant_id, settings) VALUES (${tenant}::uuid, ${JSON.stringify({ reviewClients: value, reviewNewClientDays: newDays })}::jsonb)
    ON CONFLICT (tenant_id) DO UPDATE SET settings = EXCLUDED.settings`));
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withTenant, withSystem } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    await withSystem(async (tx) => {
      for (const [t, n] of [[T, "Reviews"], [OTHER, "Reviews other"]]) {
        await tx.execute(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, ${n}, ${n}, ${`ARN-RC-${t.slice(0, 6)}`})`);
      }
      await tx.execute(sql`INSERT INTO branches (id, tenant_id, name, code) VALUES (${BR}::uuid, ${T}::uuid, 'North', 'N')`);
      await tx.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status, branch_id)
        VALUES (${RM}::uuid, ${T}::uuid, ${`${RM.slice(0, 8)}@reviews.test`}, 'Rm', ARRAY['rm']::text[], 'active', ${BR}::uuid)`);
      for (const f of [F1, F2, F3]) await tx.execute(sql`INSERT INTO families (id, tenant_id, family_name, head_name) VALUES (${f}::uuid, ${T}::uuid, 'Fam', 'Fam')`);
      for (const [k, c] of C.entries()) {
        await tx.execute(sql`INSERT INTO investors (id, tenant_id, name, pan, status, rm_id, branch_id, client_category, aum, family_id, household_type, onboarded_at, next_review_at)
          VALUES (${c.id}::uuid, ${T}::uuid, ${c.name}, ${`RCTPL${1000 + k}A`}, ${c.st}, ${RM}::uuid, ${BR}::uuid, 'A', 100, ${c.f}::uuid, ${c.hh ?? null}, now() - ${c.on ?? null}::int * interval '1 day', now() - interval '40 days' - ${C.length - k}::int * interval '1 minute')`);
      }
      await tx.execute(sql`UPDATE families SET primary_investor_id = ${C[0].id}::uuid WHERE id = ${F1}::uuid`);
      await tx.execute(sql`UPDATE families SET primary_investor_id = ${C[4].id}::uuid WHERE id = ${F3}::uuid`);
    });
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    await withSystem(async (tx) => {
      await tx.execute(sql`UPDATE families SET primary_investor_id = NULL WHERE tenant_id = ${T}::uuid`);
      for (const x of ["investors", "families", "users", "branches", "dashboard_settings"]) {
        await tx.execute(sql`DELETE FROM ${sql.raw(x)} WHERE tenant_id IN (${T}::uuid, ${OTHER}::uuid)`);
      }
      await tx.execute(sql`DELETE FROM tenants WHERE id IN (${T}::uuid, ${OTHER}::uuid)`);
    });
  });

  const names = (sp: Record<string, string>) => run(async (tx) => {
    const { buildInvestorWhere } = await import("@/lib/investors/list-filters");
    const { investors } = await import("@/db/schema");
    const { and, eq, ne } = await import("drizzle-orm");
    const r = await tx.select({ n: investors.name }).from(investors).where(and(eq(investors.tenantId, T), ne(investors.status, "closed"), buildInvestorWhere(sp, RM)));
    return r.map((x) => x.n).sort();
  });

  // Every place a review due is counted, for the whole firm / the RM's book.
  const figures = () => run(async (tx) => {
    const scope = { tenantId: T };
    const m = await import("@/lib/metrics");
    const { getReviewsOverdue } = await import("@/lib/metrics/attention");
    const desk = await import("@/lib/dashboard/my/desk");
    const cl = await import("@/lib/dashboard/my/clients");
    const { loadActionCentre } = await import("@/lib/dashboard/my/actions");
    const { loadRmLedger } = await import("@/lib/dashboard/branch/rm-ledger");
    const { buildCommandQueue } = await import("@/lib/command-center/queue");
    const { DEFAULT_DASHBOARD_THRESHOLDS: t } = await import("@/lib/dashboard/thresholds");
    const w: MyWindow = {
      scope: { kind: "rm", userId: RM }, staff: [RM], possessive: null, from: today, to: today, prevFrom: today, prevTo: today,
      fyStart: today, fiscalYear: "2026-27", fyPace: 0.5, today,
    } as MyWindow;
    const due = await m.getReviewsDue(tx, scope, 20);
    const review = await cl.loadReviewDesk(tx, w);
    const ledger = await loadRmLedger(tx, { ...w, scope: { kind: "branch", branchId: BR } } as MyWindow, { sipRejectionSlaDays: 3 });
    const queue = await buildCommandQueue(tx, { userId: RM, firmWide: true, includeClockIn: false });
    const { getCalendarItems } = await import("@/lib/calendar/items");
    const from = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
    const cal = await getCalendarItems(tx, { fromIso: from, toIso: today, scope: { userId: RM, tasksAll: true, leadsAll: true, investorsAll: true } });
    return {
      metric: due.overdue, metricRows: due.rows.length, attention: await getReviewsOverdue(tx, scope),
      overdueCard: (await desk.loadOverdue(tx, w, t)).find((c) => c.key === "reviews")?.count,
      worklist: (await desk.loadWorklist(tx, w, t, today)).items.filter((x) => /review/i.test(x.kind)).length,
      actionCentre: (await loadActionCentre(tx, w)).find((c) => /review/i.test(c.label))?.count,
      reviewDesk: review.overdue, reviewDeskRows: review.rows.length,
      ledger: ledger.reduce((s, r) => s + r.reviewsOverdue, 0), ledgerDue: ledger.reduce((s, r) => s + r.reviewsDueInPeriod, 0),
      queueHasMember: JSON.stringify(queue).includes("Member one"), calendar: cal.filter((c) => c.kind === "review" && !JSON.stringify(c).includes("Closed head")).length,
    };
  });

  it("counts every client by default, and when another firm chose heads", async () => {
    await setting(OTHER, "heads");
    expect(await names({ reviews_due: "1" })).toEqual(EVERY);
    expect(await names({ review: "overdue" })).toEqual(EVERY);
    const f = await figures();
    expect(f).toMatchObject({ metric: 9, metricRows: 9, attention: 9, overdueCard: 9, worklist: 9, reviewDesk: 9, reviewDeskRows: 9, ledger: 9, ledgerDue: 9, calendar: 9, queueHasMember: true });
    expect(f.actionCentre).toBe(9);
  });

  it("counts heads and clients without a family once the firm chooses it", async () => {
    await setting(T, "heads");
    for (const sp of [{ reviews_due: "1" }, { review: "overdue" }, { review: "due" }] as Record<string, string>[]) expect(await names(sp)).toEqual(HEADS);
    // Other lists still hold every client.
    expect(await names({})).toEqual(expect.arrayContaining(EVERY));
    const f = await figures();
    expect(f).toMatchObject({ metric: 6, metricRows: 6, attention: 6, overdueCard: 6, worklist: 6, reviewDesk: 6, reviewDeskRows: 6, ledger: 6, ledgerDue: 6, calendar: 6, queueHasMember: false });
    expect(f.actionCentre).toBe(6);
  });

  it("leaves a new client's missed review out, and keeps one still ahead", async () => {
    await setting(T, "heads", 180);
    const left = HEADS.filter((n) => n !== "New one");
    for (const sp of [{ reviews_due: "1" }, { review: "overdue" }, { review: "due" }] as Record<string, string>[]) expect(await names(sp)).toEqual(left);
    const f = await figures();
    expect(f).toMatchObject({ metric: 5, metricRows: 5, attention: 5, overdueCard: 5, worklist: 5, reviewDesk: 5, ledger: 5, calendar: 5 });
    expect(f.actionCentre).toBe(5);
    const newOne = C.find((c) => c.name === "New one")!.id;
    await withSystem((tx) => tx.execute(sql`UPDATE investors SET next_review_at = now() + interval '3 days' WHERE id = ${newOne}::uuid`));
    expect((await run(async (tx) => (await import("@/lib/metrics")).getReviewsDue(tx, { tenantId: T }, 20))).due30).toBe(1);
    await withSystem((tx) => tx.execute(sql`UPDATE investors SET next_review_at = now() - interval '40 days' WHERE id = ${newOne}::uuid`));
  });

  it("goes back to every client when the setting is cleared", async () => {
    await setting(T, "all");
    expect(await names({ reviews_due: "1" })).toEqual(EVERY);
  });
});
