/** The Transactions page's count and AMC list, against a real database. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { onlyLiveClientRule } from "@/lib/transactions/page-figures";

describe("onlyLiveClientRule", () => {
  it("is off as soon as a filter looks at the client", () => {
    expect(onlyLiveClientRule({})).toBe(true);
    expect(onlyLiveClientRule({ txtype: "sip", status: "processed", date_from: "2026-04-01", amc: "HDFC", source: "cams", cursor: "x" })).toBe(true);
    for (const k of ["q", "rm", "branch", "segment", "category", "fam", "tag", "src", "af"]) expect(onlyLiveClientRule({ [k]: "x" }), k).toBe(false);
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("transactions page figures — database", () => {
  const tenant = randomUUID(), other = randomUUID(), rm = randomUUID();
  const live = randomUUID(), trashed = randomUUID(), merged = randomUUID(), theirs = randomUUID();
  let db: typeof import("@/db/client");
  let lib: typeof import("@/lib/transactions/page-figures");
  const q = (t: ReturnType<typeof sql>) => db.withSystem(async (tx) => (await tx.execute(t)).rows);
  const count = (sp: Record<string, string>, scope?: ReturnType<typeof sql>) => db.withTenant(tenant, (tx) => lib.countTransactions(tx, sp, tenant, scope));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    db = await import("@/db/client");
    lib = await import("@/lib/transactions/page-figures");
    for (const t of [tenant, other]) await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Tx', 'Tx', ${"ARN-TX-" + t.slice(0, 6)})`);
    await q(sql`INSERT INTO users (id, tenant_id, name, email, roles, status) VALUES (${rm}::uuid, ${tenant}::uuid, 'Rm', ${rm + "@example.com"}, ARRAY['rm'], 'active')`);
    await q(sql`INSERT INTO investors (id, tenant_id, name, status, rm_id, deleted_at, merged_into_id) VALUES
      (${live}::uuid, ${tenant}::uuid, 'Live Client', 'active', ${rm}::uuid, NULL, NULL),
      (${trashed}::uuid, ${tenant}::uuid, 'Trashed Client', 'active', NULL, now(), NULL),
      (${merged}::uuid, ${tenant}::uuid, 'Merged Client', 'active', NULL, NULL, ${live}::uuid),
      (${theirs}::uuid, ${other}::uuid, 'Other Firm', 'active', NULL, NULL, NULL)`);
    const add = (t: string, i: string, type: string, status: string, day: string, amc: string | null) => q(sql`
      INSERT INTO transactions (tenant_id, investor_id, type, direction, status, order_date, amc_name, amount)
      VALUES (${t}::uuid, ${i}::uuid, ${type}, 'inflow', ${status}, ${day}::date, ${amc}, 100)`);
    await add(tenant, live, "sip", "processed", "2026-12-01", "HDFC");
    await add(tenant, live, "purchase", "processed", "2026-12-05", "Axis");
    await add(tenant, live, "sip", "rejected", "2026-11-01", "HDFC");
    await add(tenant, live, "opening_balance", "processed", "2026-01-01", null);
    await add(tenant, trashed, "sip", "processed", "2026-12-01", "SBI");
    await add(tenant, merged, "purchase", "processed", "2026-12-02", "");
    await add(other, theirs, "sip", "processed", "2026-12-01", "Their AMC");
  });
  afterAll(async () => {
    if (!db) return;
    for (const t of ["transactions", "client_history", "investors", "users"]) await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id IN (${tenant}::uuid, ${other}::uuid)`).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id IN (${tenant}::uuid, ${other}::uuid)`).catch(() => {});
  });

  it("counts live clients' rows, with and without a client filter", async () => {
    expect(await count({})).toBe(3);
    expect(await count({ txtype: "sip" })).toBe(2);
    expect(await count({ txtype: "opening_balance" })).toBe(1);
    expect(await count({ status: "processed", date_from: "2026-12-01", date_to: "2026-12-31" })).toBe(2);
    expect(await count({ rm })).toBe(3);
    expect(await count({ q: "trashed" })).toBe(0);
    expect(await count({}, sql`investors.rm_id = ${randomUUID()}::uuid`)).toBe(0);
  });

  it("lists the firm's own fund houses, once each, A to Z", async () => {
    expect(await db.withTenant(tenant, (tx) => lib.loadAmcNames(tx, tenant))).toEqual(["Axis", "HDFC", "SBI"]);
  });

  it("a query past its limit gives null and the transaction goes on", async () => {
    const { runCapped } = await import("@/lib/capped-query");
    const r = await db.withTenant(tenant, async (tx) => {
      const before = (await tx.execute(sql`SELECT current_setting('statement_timeout') AS v`)).rows[0];
      const slow = await runCapped(tx, "test", sql`SELECT pg_sleep(2)`, 50);
      const after = (await tx.execute(sql`SELECT current_setting('statement_timeout') AS v`)).rows[0];
      return { slow, same: before.v === after.v };
    });
    expect(r).toEqual({ slow: null, same: true });
  });
});
