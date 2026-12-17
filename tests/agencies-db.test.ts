/**
 * Agency Master against the database: add, edit, delete, search and Advanced
 * filter, that one firm never sees another's, that an export imports into
 * another firm, and that migration 0352 fills the list from the policies.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureStarterPackage } from "./helpers/starter-package";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("agency master against the database", () => {
  const tenant = crypto.randomUUID();
  const other = crypto.randomUUID();
  const owner = crypto.randomUUID();
  const outsider = crypto.randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  let svc: typeof import("@/lib/agencies/service");
  let entry: typeof import("@/lib/agencies/entry");

  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));
  const session = { tenantId: tenant, userId: owner, roles: ["owner"], name: "Owner", email: "o@t.in" } as any;
  const theirs = { tenantId: other, userId: outsider, roles: ["owner"], name: "Other", email: "x@t.in" } as any;
  const run = <T>(fn: (tx: Parameters<Parameters<typeof withTenant>[1]>[0]) => Promise<T>) => withTenant(tenant, fn, { userId: owner });
  const add = (input: Record<string, unknown>) => run((tx) => svc.createAgency(tx, session, entry.AgencyBody.parse(input)));

  async function names(params: string, tenantId = tenant): Promise<string[]> {
    const { agencyConditions } = await import("@/lib/agencies/list-filter");
    const res = await withTenant(tenantId, (tx) =>
      tx.execute(sql`SELECT agency_name FROM insurance_agencies
        WHERE ${sql.join(agencyConditions(tenantId, new URLSearchParams(params)), sql` AND `)} ORDER BY agency_name`));
    return (res.rows as Array<{ agency_name: string }>).map((r) => r.agency_name);
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    svc = await import("@/lib/agencies/service");
    entry = await import("@/lib/agencies/entry");
    await ensureStarterPackage(q, sql);
    for (const t of [tenant, other]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Agency Firm', 'Agency Firm', ${"ARN-AG-" + t.slice(0, 8)})`);
      await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status)
        SELECT ${t}::uuid, p.id, p.key, 'active' FROM packages p WHERE p.key = 'starter'`);
    }
    for (const [id, t] of [[owner, tenant], [outsider, other]]) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${t}::uuid, ${"ag-" + id.slice(0, 8) + "@t.in"}, 'Person', ARRAY['owner']::text[], 'active')`);
    }
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of [tenant, other]) {
      for (const table of ["insurance_agencies", "insurance_policies", "investors", "audit_log", "subscriptions", "users"]) {
        await q(sql.raw(`DELETE FROM ${table} WHERE tenant_id = '${t}'`)).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
  });

  it("adds, refuses a second with the same code, edits and searches", async () => {
    const shah = await add({ agencyName: "Shah Agency", agencyCode: "A1", insurer: "LIC", segment: "life", contactNo: "98765 43210" });
    await add({ agencyName: "Desai Agency", agencyCode: "G7", insurer: "Star Health", segment: "general" });
    await expect(add({ agencyName: "Another", agencyCode: "a1", insurer: "lic" })).rejects.toMatchObject({ status: 409 });

    await run((tx) => svc.updateAgency(tx, session, shah.id, entry.AgencyBody.parse({
      agencyName: "Shah Agency", agencyCode: "A1", insurer: "LIC", segment: "both", isActive: false,
    })));
    expect(await names("q=shah")).toEqual(["Shah Agency"]);
    expect(await names("status=active")).toEqual(["Desai Agency"]);
    expect(await names("segment=general,both")).toEqual(["Desai Agency", "Shah Agency"]);
    expect(await names("insurer=LIC")).toEqual(["Shah Agency"]);
    const af = JSON.stringify({ type: "group", op: "AND", children: [{ type: "predicate", field: { kind: "attr", path: "agency_code" }, op: "contains", value: "g" }] });
    expect(await names(new URLSearchParams({ af }).toString())).toEqual(["Desai Agency"]);
    expect((await run((tx) => svc.activeAgencies(tx, tenant))).map((a) => a.agencyName)).toEqual(["Desai Agency"]);
  });

  it("is invisible to another firm", async () => {
    expect(await names("", other)).toEqual([]);
    const [mine] = await run((tx) => svc.activeAgencies(tx, tenant));
    await expect(withTenant(other, (tx) => svc.deleteAgency(tx, theirs, mine.id))).rejects.toMatchObject({ status: 404 });
  });

  it("deletes the ticked agencies, and only this firm's", async () => {
    const a = await add({ agencyName: "Tick One", agencyCode: "T1" });
    const b = await add({ agencyName: "Tick Two", agencyCode: "T2" });
    await expect(withTenant(other, (tx) => svc.deleteAgencies(tx, theirs, [a.id, b.id]))).rejects.toMatchObject({ status: 404 });
    expect(await run((tx) => svc.deleteAgencies(tx, session, [a.id, b.id]))).toBe(2);
    expect(await names("q=tick")).toEqual([]);
  });

  it("exports the list, and the file imports into another firm", async () => {
    const { runExport } = await import("@/lib/export/run");
    const { agenciesExport } = await import("@/lib/export/modules/agencies");
    const { runSheetImport } = await import("@/lib/imports/sheet/run");
    const { agenciesImport } = await import("@/lib/imports/sheet/agencies");
    const all = await runExport(session, agenciesExport, agenciesExport.columns.map((c) => c.key), "csv", new URLSearchParams());
    expect(all.rows).toBe(2);

    const upload = (mode: "check" | "import") => {
      const form = new FormData();
      form.append("file", new File([new Uint8Array(all.body)], "agencies.csv"));
      return runSheetImport(new Request("http://test", { method: "POST", body: form }), theirs, agenciesImport, mode);
    };
    expect(await upload("check")).toMatchObject({ total: 2, valid: 2, invalid: 0, missing: [], problems: [] });
    expect(await names("", other)).toEqual([]);
    expect(await upload("import")).toMatchObject({ imported: 2 });
    expect(await names("", other)).toEqual(["Desai Agency", "Shah Agency"]);
    expect(await upload("check")).toMatchObject({ valid: 0, invalid: 2 });
  });

  it("migration 0352 fills the list from the agencies written on policies", async () => {
    const client = crypto.randomUUID();
    await q(sql`INSERT INTO investors (id, tenant_id, name) VALUES (${client}::uuid, ${tenant}::uuid, 'Client')`);
    for (const [type, code] of [["term", "Z9"], ["health", "z9"], ["motor", "Z9"]]) {
      await q(sql`INSERT INTO insurance_policies (tenant_id, investor_id, insurer, plan_name, policy_type, details)
        VALUES (${tenant}::uuid, ${client}::uuid, 'Tata AIA', 'Plan', ${type},
                ${JSON.stringify({ agencyName: "From Policy", agencyCode: code })}::jsonb)`);
    }
    const file = readFileSync(join(__dirname, "../drizzle/migrations/0352_insurance_agencies.sql"), "utf8");
    // The fill only (the table is already there), kept to this test's firm.
    const fill = file
      .slice(file.indexOf("SELECT set_config('app.is_platform_admin'"))
      .replace("FROM insurance_policies p", `FROM insurance_policies p WHERE p.tenant_id = '${tenant}'`);
    for (let pass = 0; pass < 2; pass++) await withSystem((tx) => tx.execute(sql.raw(fill)));
    const rows = await q(sql`SELECT segment, insurer FROM insurance_agencies WHERE tenant_id = ${tenant}::uuid AND agency_name = 'From Policy'`);
    expect(rows.rows).toEqual([{ segment: "both", insurer: "Tata AIA" }]);
  });
});
