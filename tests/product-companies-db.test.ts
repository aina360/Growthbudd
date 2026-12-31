/**
 * Settings → Company master against the database: add, refuse a second, rename
 * (agencies follow), delete (agencies keep the name), one firm never sees
 * another's, and migration 0426 gives a firm the General Insurance list once.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureStarterPackage } from "./helpers/starter-package";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("company master against the database", () => {
  const tenant = crypto.randomUUID();
  const other = crypto.randomUUID();
  const owner = crypto.randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  let svc: typeof import("@/lib/product-companies/service");
  let agencies: typeof import("@/lib/agencies/service");
  let entry: typeof import("@/lib/agencies/entry");

  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));
  const session = { tenantId: tenant, userId: owner, roles: ["owner"], name: "Owner", email: "o@t.in" } as any;
  const run = <T>(fn: (tx: Parameters<Parameters<typeof withTenant>[1]>[0]) => Promise<T>) => withTenant(tenant, fn, { userId: owner });
  const list = (tenantId = tenant) => withTenant(tenantId, (tx) => svc.listCompanies(tx, tenantId));
  const insurerOf = async (name: string) =>
    (await q(sql`SELECT insurer FROM insurance_agencies WHERE tenant_id = ${tenant}::uuid AND agency_name = ${name}`)).rows[0]?.insurer;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    svc = await import("@/lib/product-companies/service");
    agencies = await import("@/lib/agencies/service");
    entry = await import("@/lib/agencies/entry");
    await ensureStarterPackage(q, sql);
    for (const t of [tenant, other]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Company Firm', 'Company Firm', ${"ARN-CO-" + t.slice(0, 8)})`);
    }
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${owner}::uuid, ${tenant}::uuid, ${"co-" + owner.slice(0, 8) + "@t.in"}, 'Person', ARRAY['owner']::text[], 'active')`);
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of [tenant, other]) {
      for (const table of ["insurance_agencies", "master_values", "audit_log", "users"]) {
        await q(sql.raw(`DELETE FROM ${table} WHERE tenant_id = '${t}'`)).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
  });

  it("adds per section, carries a rename to agencies and keeps their name on delete", async () => {
    const lic = await run((tx) => svc.addCompany(tx, session, "LIC", "life"));
    await expect(run((tx) => svc.addCompany(tx, session, "lic", "life"))).rejects.toMatchObject({ status: 409 });
    // The same name may stand in another section.
    await run((tx) => svc.addCompany(tx, session, "LIC", "fixed_deposits"));

    for (const [agencyName, segment] of [["Shah Agency", "life"], ["Desai Deposits", "fixed_deposits"]]) {
      await run((tx) => agencies.createAgency(tx, session, entry.AgencyBody.parse({ agencyName, insurer: "LIC", segment })));
    }
    const renamed = await run((tx) => svc.renameCompany(tx, session, lic.id, "Life Insurance Corporation"));
    expect(renamed.agencies).toBe(1);
    expect(await insurerOf("Shah Agency")).toBe("Life Insurance Corporation");
    expect(await insurerOf("Desai Deposits")).toBe("LIC");

    // A new "LIC" after the rename gets its own key.
    await run((tx) => svc.addCompany(tx, session, "LIC", "life"));
    await run((tx) => svc.deleteCompany(tx, session, lic.id));
    expect((await list()).map((c) => `${c.section}:${c.name}`).sort()).toEqual(["fixed_deposits:LIC", "life:LIC"]);
    expect(await insurerOf("Shah Agency")).toBe("Life Insurance Corporation");
    expect(await list(other)).toEqual([]);
  });

  it("gives a firm the General Insurance list once (migration 0426)", async () => {
    const file = readFileSync(join(process.cwd(), "drizzle/migrations/0426_company_master_general_insurers.sql"), "utf8").replace(/\r\n/g, "\n");
    // This firm only: the other test files add and delete firms at the same time.
    const own = file.replace("FROM tenants t\n", `FROM (SELECT id FROM tenants WHERE id = '${other}') t\n`);
    expect(own).not.toBe(file);
    await withSystem((tx) => tx.execute(sql.raw(own)));
    await withSystem((tx) => tx.execute(sql.raw(own)));
    const { GENERAL_COMPANIES } = await import("@/lib/product-companies/entry");
    const general = (await list(other)).filter((c) => c.section === "general").map((c) => c.name);
    expect(general.sort()).toEqual([...GENERAL_COMPANIES].sort());
  });
});
