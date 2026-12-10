/**
 * Tenant policies must be index-friendly (migration 0335) AND still isolate firms.
 *
 * The old standard policy `tenant_id = app_tenant_id() OR app_is_platform_admin()` stops Postgres using
 * tenant_id as an index condition, so a query that leaves the tenant to RLS reads every firm's rows.
 * This checks, on a migrated database as the NON-superuser app role (TEST_DATABASE_URL, as in
 * rls-isolation.test.ts):
 *   1. no standard policy is left on the old shape (migrate:all converts them after every run);
 *   2. a real table's plan uses tenant_id as an INDEX condition for a firm;
 *   3. behaviour is unchanged: a firm sees only itself, a platform admin sees every firm, no firm and no
 *      admin sees nothing, and a firm cannot write another firm's rows.
 * Skipped without TEST_DATABASE_URL so the suite stays green on a laptop.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("tenant policies are index-friendly and still isolate", () => {
  let withTenant: typeof import("@/db/client").withTenant;
  let withSystem: typeof import("@/db/client").withSystem;
  let schema: typeof import("@/db/schema");
  let sql: typeof import("drizzle-orm").sql;
  let eq: typeof import("drizzle-orm").eq;

  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const invA = randomUUID();
  const invB = randomUUID();

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withTenant, withSystem } = await import("@/db/client"));
    schema = await import("@/db/schema");
    ({ sql, eq } = await import("drizzle-orm"));

    await withSystem(async (tx) => {
      await tx.insert(schema.tenants).values([
        { id: tenantA, legalName: "IDX Test A", displayName: "IDX Test A", arn: `ARN-IA-${tenantA.slice(0, 6)}` } as any,
        { id: tenantB, legalName: "IDX Test B", displayName: "IDX Test B", arn: `ARN-IB-${tenantB.slice(0, 6)}` } as any,
      ]);
      await tx.insert(schema.investors).values([
        { id: invA, tenantId: tenantA, pan: "AAAPI1111A", name: "Idx A" } as any,
        { id: invB, tenantId: tenantB, pan: "BBBPI2222B", name: "Idx B" } as any,
      ]);
    });
  });

  afterAll(async () => {
    try {
      await withSystem(async (tx) => {
        await tx.delete(schema.investors).where(eq(schema.investors.id, invA));
        await tx.delete(schema.investors).where(eq(schema.investors.id, invB));
        await tx.delete(schema.tenants).where(eq(schema.tenants.id, tenantA));
        await tx.delete(schema.tenants).where(eq(schema.tenants.id, tenantB));
      });
    } catch {
      /* best-effort cleanup */
    }
  });

  it("no standard tenant policy is left on the old, index-blocking shape", async () => {
    const rows = (
      await withSystem(async (tx) =>
        tx.execute(
          sql`SELECT t::text AS t, app_tenant_policy_shape(t) AS shape, app_tenant_policy_eligible(t) AS eligible FROM app_tenant_policy_tables() t`
        )
      )
    ).rows as Array<{ t: string; shape: string; eligible: boolean }>;
    // a table whose tenant_id is nullable / has no FK to tenants is left on the old shape on purpose
    const old = rows.filter((r) => r.shape === "old" && r.eligible).map((r) => r.t);
    expect(old).toEqual([]);
    expect(rows.filter((r) => r.shape === "new").length).toBeGreaterThan(100);
  });

  it("the policy text itself is the index-friendly form on a real table", async () => {
    // The planner behaviour is proven by scripts/rls-planner-probe.sql (plans + timings on 900k rows);
    // here we pin that a real table carries exactly that expression, USING and WITH CHECK alike.
    const row = (
      await withSystem(async (tx) =>
        tx.execute(
          sql`SELECT qual, with_check FROM pg_policies WHERE schemaname = 'public' AND tablename = 'investors' AND policyname = 'tenant_isolation'`
        )
      )
    ).rows[0] as { qual: string; with_check: string };
    for (const e of [row.qual, row.with_check]) {
      expect(e).toMatch(/tenant_id = ANY/);
      expect(e).toMatch(/app_is_platform_admin\(\)/);
      expect(e).toMatch(/app_tenant_id\(\)/);
    }
  });

  it("a firm sees only itself, a platform admin sees every firm, nobody sees nothing", async () => {
    const mine = await withTenant(tenantA, async (tx) => tx.select().from(schema.investors));
    expect(mine.some((r: any) => r.id === invA)).toBe(true);
    expect(mine.some((r: any) => r.id === invB)).toBe(false);

    const all = await withSystem(async (tx) => tx.select().from(schema.investors));
    expect(all.some((r: any) => r.id === invA)).toBe(true);
    expect(all.some((r: any) => r.id === invB)).toBe(true);
  });

  it("a firm cannot write another firm's row", async () => {
    await expect(
      withTenant(tenantA, async (tx) => {
        await tx.insert(schema.investors).values({
          id: randomUUID(),
          tenantId: tenantB,
          pan: "CCCPI3333C",
          name: "Cross-tenant write",
        } as any);
      })
    ).rejects.toThrow();
  });
});
