/** The header's birthdays and the list "View all" opens, against a real database. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const TEST_DB = process.env.TEST_DATABASE_URL;

const session = { userId: "", tenantId: "", branchId: null as string | null, roles: ["owner"], permissions: null as string[] | null };
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => ({ ...session }) }));

describe.skipIf(!TEST_DB)("birthday views — database", () => {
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
    session.tenantId = tenant;
    session.userId = randomUUID();
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Cakes', 'Cakes', ${"ARN-CK-" + tenant.slice(0, 6)})`);
    const rows: Array<[string, number, string, string | null]> = [
      // name, days from today, status, date of demise
      ["Active Today", 0, "active", null],
      ["Dormant Today", 0, "dormant", null],
      ["Exited Today", 0, "exited", null],
      ["Died Today", 0, "inactive", "2026-05-01"],
      ["Dormant Tomorrow", 1, "dormant", null],
      ["Three Days Ago", -3, "dormant", null],
      ["Ten Days Ago", -10, "active", null],
    ];
    for (const [name, days, status, demise] of rows) {
      // 28 years keeps a 29 February.
      await q(sql`
        INSERT INTO investors (tenant_id, name, phone, email, dob, status, investor_category, date_of_demise)
        VALUES (${tenant}::uuid, ${name}, '9800000000', 'c@example.com',
                (((now() AT TIME ZONE 'Asia/Kolkata')::date + ${days}::int) - interval '28 years')::date,
                ${status}, 'individual', ${demise}::date)`);
    }
  });

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of ["client_history", "investors"]) await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("counts Dormant clients, not those who left or died, and View all lists the same", async () => {
    const { GET } = await import("@/app/api/birthdays/route");
    const j = await (await GET()).json();
    const names = (list: Array<{ name: string }>) => list.map((r) => r.name).sort();
    expect(names(j.today)).toEqual(["Active Today", "Dormant Today"]);
    expect(names(j.tomorrow)).toEqual(["Dormant Tomorrow"]);
    expect(names(j.past)).toEqual(["Three Days Ago"]);
    expect(j.today[0].turning).toBe(28);

    const { buildInvestorWhere } = await import("@/lib/investors/list-filters");
    const { investors } = await import("@/db/schema");
    const listed = (sp: Record<string, string>) => withTenant(tenant, async (tx) =>
      names(await tx.select({ name: investors.name }).from(investors).where(buildInvestorWhere({ live: "1", ...sp }, session.userId))));
    expect(await listed({ birthday_today: "1" })).toEqual(names(j.today));
    expect(await listed({ birthday_tomorrow: "1" })).toEqual(names(j.tomorrow));
    expect(await listed({ birthday_past: "1" })).toEqual(names(j.past));
  });
});
