/** A report's schedule to everyone in the team, and We Care's Daily Business Report at 6 PM. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("a report emailed to everyone — database", () => {
  const tenant = randomUUID(), older = randomUUID(), today = randomUUID();
  const tag = tenant.slice(0, 8);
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
    // The migration matches the ARN's digits; the letters keep this firm's ARN its own.
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Daily', 'Daily', 'DAILY-ARN-249212')`);
    for (const [who, roles, status] of [
      ["owner", "{owner}", "active"], ["rm", "{rm}", "active"], ["gone", "{rm}", "inactive"],
      ["client", "{investor}", "active"], ["support", "{platform_admin}", "active"],
    ]) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status)
                  VALUES (${randomUUID()}::uuid, ${tenant}::uuid, ${`${who}-${tag}@example.com`}, ${who}, ${roles}::text[], ${status})`);
    }
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status)
                VALUES (${randomUUID()}::uuid, ${tenant}::uuid, ${`desk${tag}@login.invalid`}, 'No email', '{rm}'::text[], 'active')`);
    await q(sql`INSERT INTO saved_reports (id, tenant_id, name, subject, created_at)
                VALUES (${older}::uuid, ${tenant}::uuid, 'Daily Business Report', 'investor', now() - interval '2 days')`);
    await q(sql`INSERT INTO saved_reports (id, tenant_id, name, subject, chart_options, schedule)
                VALUES (${today}::uuid, ${tenant}::uuid, 'Daily Business Report', 'investor', '{"openPeriod":"today"}'::jsonb,
                        '{"freq":"weekly","hour":9,"day":1,"emails":["ca@example.com"],"enabled":false}'::jsonb)`);
    const file = readFileSync("drizzle/migrations/0498_wecare_daily_business_report.sql", "utf8");
    await withSystem(async (tx) => { await tx.execute(sql.raw(file)); });
  });

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of ["audit_log", "saved_reports", "users"]) await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("schedules one Daily Business Report, at 6 PM to everyone", async () => {
    const rows = await q(sql`SELECT id::text AS id, schedule FROM saved_reports WHERE tenant_id = ${tenant}::uuid`);
    const by = new Map(rows.map((r: any) => [r.id, r.schedule]));
    expect(by.get(older)).toBeNull();
    expect(by.get(today)).toEqual({ freq: "daily", hour: 18, everyone: true, attach: true, enabled: true, userIds: [], emails: ["ca@example.com"] });
  });

  it("sends to the team's active members with an email, and the typed ones", async () => {
    const { reportRecipients } = await import("@/lib/reports/deliver");
    const to = await withTenant(tenant, (tx) => reportRecipients(tx, {
      tenantId: tenant,
      schedule: { freq: "daily", hour: 18, enabled: true, everyone: true, emails: ["ca@example.com"] },
    }));
    expect(to.sort()).toEqual(["ca@example.com", `owner-${tag}@example.com`, `rm-${tag}@example.com`]);
  });

  it("records how a send went, for the report page", async () => {
    const { deliverReport, lastReportEmail } = await import("@/lib/reports/deliver");
    const { savedReports } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const [report] = await withTenant(tenant, (tx) => tx.select().from(savedReports).where(eq(savedReports.id, today)));
    const result = await deliverReport({ ...report!, schedule: { freq: "daily", hour: 18, enabled: true, attach: true, emails: ["ca@example.com"] } });
    const last = await withTenant(tenant, (tx) => lastReportEmail(tx, tenant, today));
    expect(last).toMatchObject({ sent: result.sent, failed: result.errors.length });
    expect(last!.sent + last!.failed).toBe(1);
  });
});
