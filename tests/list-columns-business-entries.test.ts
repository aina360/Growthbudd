/**
 * Business Entries' "Manage columns": the fields on offer, and the loader against the database.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BUSINESS_ENTRY_EXTRA_FIELDS, businessEntryExtraOptions } from "@/lib/list-columns/business-entry-fields";

const keys = (allowed: (f: string) => boolean, on: (f: string) => boolean) => businessEntryExtraOptions(allowed, on).map((o) => o.key);

describe("business entry extra fields", () => {
  it("every field has a unique key, a label and an expression", () => {
    const all = BUSINESS_ENTRY_EXTRA_FIELDS.map((f) => f.key);
    expect(new Set(all).size).toBe(all.length);
    expect(BUSINESS_ENTRY_EXTRA_FIELDS.every((f) => f.label && f.expr)).toBe(true);
  });

  it("no field repeats a default column's key", () => {
    const defaults = ["date", "client", "product", "schemes", "amount", "rm", "status", "rta"];
    expect(BUSINESS_ENTRY_EXTRA_FIELDS.some((f) => defaults.includes(f.key))).toBe(false);
  });

  it("withholds personal data the licence does not allow", () => {
    const got = keys((f) => f === "phone", () => true);
    expect(got).toContain("phone");
    expect(got).not.toContain("pan");
    expect(got).not.toContain("email");
  });

  it("offers a field only at a firm that records it", () => {
    expect(keys(() => true, () => false)).not.toContain("associate");
    expect(keys(() => true, (f) => f === "entryAssociateName")).toContain("associate");
    expect(keys(() => true, () => false)).not.toContain("cheque_no");
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("loadBusinessEntryExtra against the database", () => {
  const tenant = crypto.randomUUID();
  const rm = crypto.randomUUID();
  const branch = crypto.randomUUID();
  const client = crypto.randomUUID();
  const entry = crypto.randomUUID();
  const bare = crypto.randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  let load: typeof import("@/lib/list-columns/business-entry-fields").loadBusinessEntryExtra;
  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    ({ loadBusinessEntryExtra: load } = await import("@/lib/list-columns/business-entry-fields"));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Entry Firm', 'Entry Firm', ${"ARN-BE-" + tenant.slice(0, 6)})`);
    await q(sql`INSERT INTO branches (id, tenant_id, name, code) VALUES (${branch}::uuid, ${tenant}::uuid, 'Surat', 'SRT')`);
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${rm}::uuid, ${tenant}::uuid, ${"be-" + rm.slice(0, 6) + "@t.in"}, 'Riya RM', ARRAY['rm']::text[], 'active')`);
    await q(sql`INSERT INTO investors (id, tenant_id, pan, name, rm_id, branch_id)
                VALUES (${client}::uuid, ${tenant}::uuid, ${"ZZZPB" + tenant.slice(0, 4).toUpperCase() + "9Z"}, 'Test Client', ${rm}::uuid, ${branch}::uuid)`);
    await q(sql`INSERT INTO business_entries (id, tenant_id, investor_id, client_name, rm_id, business_date, status, product_type, cheque_date, liquid_net, notes, created_by_id)
                VALUES (${entry}::uuid, ${tenant}::uuid, ${client}::uuid, 'Test Client', ${rm}::uuid, '2026-12-10', 'confirmed', 'mutual_fund', '2026-12-09', 250000, 'Call first', ${rm}::uuid),
                       (${bare}::uuid, ${tenant}::uuid, NULL, 'No Client', NULL, '2026-12-11', 'draft', 'mutual_fund', NULL, 0, NULL, NULL)`);
    await q(sql`INSERT INTO business_entry_lines (tenant_id, entry_id, scheme_name, amc_name, folio_no, txn_type, amount)
                VALUES (${tenant}::uuid, ${entry}::uuid, 'Fund A', 'AMC One', 'F1', 'lumpsum', 100), (${tenant}::uuid, ${entry}::uuid, 'Fund B', 'AMC One', 'F2', 'lumpsum', 200)`);
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of ["business_entry_lines", "business_entries", "investors", "users", "branches"]) {
      await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("runs EVERY field without a SQL error, and reads the ones set", async () => {
    const all = BUSINESS_ENTRY_EXTRA_FIELDS.map((f) => f.key);
    const got = await withTenant(tenant, (tx) => load(tx as any, [entry, bare], all, sql`TRUE`));
    const v = got[entry];
    expect(v.pan).toMatch(/^ZZZPB/);
    expect(v.branch).toBe("Surat");
    expect(v.client_rm).toBe("Riya RM");
    expect(v.amc).toBe("AMC One");
    expect(v.scheme_names).toBe("Fund A, Fund B");
    expect(v.folio).toBe("F1, F2");
    expect(v.cheque_date).toBe("09 Dec 2026");
    expect(v.liquid_net).toMatch(/2,50,000/);
    expect(v.notes).toBe("Call first");
    expect(v.entered_by).toBe("Riya RM");
    expect(got[bare].pan).toBeUndefined();
    expect(got[bare].liquid_net).toBeUndefined();
  });

  it("shows nothing of a client the viewer may not see", async () => {
    const got = await withTenant(tenant, (tx) => load(tx as any, [entry], ["pan", "branch", "client_rm", "notes"], sql`i.rm_id = ${branch}::uuid`));
    expect(got[entry]).toEqual({ notes: "Call first" });
  });

  it("a key that is not offered is never run", async () => {
    const got = await withTenant(tenant, (tx) => load(tx as any, [entry], ["notes", "pan; drop table business_entries"], sql`TRUE`));
    expect(Object.keys(got[entry])).toEqual(["notes"]);
  });
});
