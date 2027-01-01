/** The Birthday report's list against a real database. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("birthday report — database", () => {
  const tenant = randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  const q = async (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem(async (tx) => (await tx.execute(t)).rows);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Birthdays', 'Birthdays', ${"ARN-BD-" + tenant.slice(0, 6)})`);
    const rows: Array<[string, string, string, string, string | null]> = [
      // name, date of birth, status, type, date of demise
      ["January Ten", "1975-01-10", "active", "individual", null],
      ["December Thirty", "1990-12-30", "dormant", "nri", null],
      ["December Two", "2015-12-02", "active", "minor", null],
      ["March", "1960-03-03", "active", "individual", null],
      ["Exited", "1970-12-05", "exited", "individual", null],
      ["Passed Away", "1940-12-06", "inactive", "individual", "2026-05-01"],
      ["A Company", "2001-12-07", "active", "company", null],
    ];
    // "January Ten" has a relationship manager; the others have none.
    const rm = randomUUID();
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${rm}::uuid, ${tenant}::uuid, ${"rm-" + rm + "@example.com"}, 'Ravi Mehta', ARRAY['rm']::text[], 'active')`);
    for (const [name, dob, status, type, demise] of rows) {
      await q(sql`
        INSERT INTO investors (tenant_id, name, phone, email, dob, status, investor_category, date_of_demise, rm_id)
        VALUES (${tenant}::uuid, ${name}, '9800000000', 'c@example.com', ${dob}::date, ${status}, ${type}, ${demise}::date,
                ${name === "January Ten" ? rm : null}::uuid)`);
    }
  });

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of ["client_history", "investors", "users"]) await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("lists current people with a birthday between the dates, in birthday order", async () => {
    const { loadBirthdays } = await import("@/lib/reports/birthdays");
    const scope = { inv: () => sql`TRUE`, limit: sql.raw("2000") } as any;
    const show = { mobile: true, email: false, year: true };
    const load = (from: string, to: string) => withTenant(tenant, (tx) => loadBirthdays(tx, tenant, scope, { from, to }, show));
    const list = await load("2026-12-01", "2027-01-31");
    expect(list.rows.map((r) => r.name)).toEqual(["December Two", "December Thirty", "January Ten"]);
    expect(list.total).toBe(3);
    expect(list.rows.map((r) => r.cfe)).toEqual([null, null, "Ravi Mehta"]);
    expect(list.rows[0]).toMatchObject({ mobile: "9800000000", email: null, dob: "2015-12-02" });
    // The days count, not only the months; a year or more is everyone.
    expect((await load("2026-12-03", "2027-01-09")).rows.map((r) => r.name)).toEqual(["December Thirty"]);
    expect((await load("2026-12-30", "2026-12-30")).rows.map((r) => r.name)).toEqual(["December Thirty"]);
    expect((await load("2026-03-01", "2027-03-01")).rows.map((r) => r.name)).toEqual(["March", "December Two", "December Thirty", "January Ten"]);
  });
});
