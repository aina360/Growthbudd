/** The daily attendance report's reads against a real database. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("daily attendance report — database", () => {
  const tenant = randomUUID();
  const other = randomUUID();
  const asha = randomUUID();
  const ravi = randomUUID();
  const DAY = "2026-12-23";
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
    for (const [id, name] of [[tenant, "Attendance"], [other, "Other"]]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${id}::uuid, ${name}, ${name}, ${"ARN-AT-" + id.slice(0, 6)})`);
    }
    for (const [id, firm, name] of [[asha, tenant, "Asha"], [ravi, other, "Ravi"]]) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${firm}::uuid, ${"at-" + id.slice(0, 8) + "@t.in"}, ${name}, ARRAY['rm']::text[], 'active')`);
      await q(sql`
        INSERT INTO attendance (tenant_id, employee_user_id, attendance_date, status, clock_in_at, clock_out_at, total_minutes, source)
        VALUES (${firm}::uuid, ${id}::uuid, ${DAY}::date, 'present', ${`${DAY}T10:00:00+05:30`}::timestamptz, ${`${DAY}T18:30:00+05:30`}::timestamptz, 510, 'clock')
      `);
      await q(sql`INSERT INTO attendance_punches (tenant_id, employee_user_id, attendance_date, kind, at) VALUES (${firm}::uuid, ${id}::uuid, ${DAY}::date, 'in', ${`${DAY}T10:00:00+05:30`}::timestamptz)`);
      await q(sql`INSERT INTO attendance_punches (tenant_id, employee_user_id, attendance_date, kind, at) VALUES (${firm}::uuid, ${id}::uuid, ${DAY}::date, 'out', ${`${DAY}T18:30:00+05:30`}::timestamptz)`);
    }
  });

  afterAll(async () => {
    if (!withSystem) return;
    for (const id of [tenant, other]) {
      for (const t of ["attendance_punches", "attendance", "audit_log", "users"]) {
        await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${id}::uuid`).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${id}::uuid`).catch(() => {});
    }
  });

  it("reads one firm's entry and exit times", async () => {
    const { loadAttendanceReport } = await import("@/lib/attendance/daily-report/load");
    const { report } = await withTenant(tenant, (tx) => loadAttendanceReport(tx, tenant, DAY, new Date("2026-12-24T05:00:00Z")));
    expect(report.lines).toHaveLength(1);
    expect(report.lines[0]).toMatchObject({ name: "Asha", entry: "10:00 am", exit: "6:30 pm" });
  });
});
