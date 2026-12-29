import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTableColumns } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { branches, families, investors, leads, users } from "@/db/schema";
import { columnChoice, moveKeyTo, orderKeys, parsePrefs, serializePrefs, MAX_EXTRA_COLUMNS } from "@/lib/list-columns/prefs";
import { INVESTOR_EXTRA_FIELDS, investorExtraOptions } from "@/lib/list-columns/investor-fields";
import { LEAD_EXTRA_FIELDS } from "@/lib/list-columns/lead-fields";
import { FAMILY_EXTRA_FIELDS, familyExtraOptions } from "@/lib/list-columns/family-fields";

describe("Manage columns — what Save keeps", () => {
  const builtIn = ["pan", "aum", "status"];

  it("hides what is unticked and adds fields in the order ticked, keeping the default order", () => {
    const got = columnChoice({
      builtIn,
      shown: ["name", "pan", "aum", "status"],
      ticked: ["name", "pan", "status", "x:city", "x:dob"],
      keepOrder: false,
    });
    expect(got).toEqual({ hidden: ["aum"], extra: ["city", "dob"], order: [] });
  });

  it("keeps a moved order, with an unticked built-in in its place and a dropped field gone", () => {
    const got = columnChoice({
      builtIn,
      shown: ["name", "x:city", "aum", "pan", "status"],
      ticked: ["name", "pan", "status", "x:dob"],
      keepOrder: true,
    });
    expect(got.order).toEqual(["name", "aum", "pan", "status", "x:dob"]);
    expect(got.extra).toEqual(["dob"]);
    expect(got.hidden).toEqual(["aum"]);
    expect(orderKeys(["name", "pan", "aum", "status", "x:dob"], got.order, ["name"])).toEqual(["name", "aum", "pan", "status", "x:dob"]);
  });

  it("reads a cookie saved in the old JSON shape, and writes a short one", () => {
    const old = encodeURIComponent(JSON.stringify({ order: ["name", "x:city"], extra: ["city"] }));
    expect(parsePrefs(old)).toEqual({ order: ["name", "x:city"], extra: ["city"] });
    const full = {
      order: Array.from({ length: 90 }, (_, i) => `x:a_longish_field_${i}`),
      extra: Array.from({ length: MAX_EXTRA_COLUMNS }, (_, i) => `a_longish_field_${i}`),
    };
    const cookie = serializePrefs(full);
    expect(parsePrefs(cookie)).toEqual(full);
    expect(cookie.length).toBeLessThan(3000);
  });
});

/** Every `alias.column` a field's SQL names must be a column of that table. */
function unknownColumns(fields: Array<{ key: string; expr: string }>, tables: Record<string, PgTable>): string[] {
  const names = Object.fromEntries(
    Object.entries(tables).map(([alias, t]) => [alias, new Set(Object.values(getTableColumns(t)).map((c) => c.name))]),
  );
  const bad: string[] = [];
  for (const f of fields) {
    // String literals are not column names.
    const code = f.expr.replace(/'(?:[^']|'')*'/g, "''");
    for (const [, alias, column] of code.matchAll(/(?<![\w.])([a-z]+)\.([a-z_][a-z0-9_]*)/g)) {
      if (names[alias] && !names[alias].has(column)) bad.push(`${f.key}: ${alias}.${column}`);
    }
  }
  return bad;
}

describe("Manage columns — drag and drop", () => {
  const keys = ["name", "pan", "aum", "kyc"];
  it("drops a column where the other one was, either way", () => {
    expect(moveKeyTo(keys, "kyc", "pan", ["name"])).toEqual(["name", "kyc", "pan", "aum"]);
    expect(moveKeyTo(keys, "pan", "kyc", ["name"])).toEqual(["name", "aum", "kyc", "pan"]);
  });
  it("never moves the name, or a column above it", () => {
    expect(moveKeyTo(keys, "aum", "name", ["name"])).toBe(keys);
    expect(moveKeyTo(keys, "name", "aum", ["name"])).toBe(keys);
  });
});

describe("Manage columns — the profile fields", () => {
  it("names only real columns (the database test runs them; this needs none)", () => {
    expect(unknownColumns(INVESTOR_EXTRA_FIELDS, { i: investors, u: users, b: branches, f: families })).toEqual([]);
    expect(unknownColumns(FAMILY_EXTRA_FIELDS, { f: families, b: branches, u: users, h: investors, m: investors })).toEqual([]);
    expect(unknownColumns(LEAD_EXTRA_FIELDS, { l: leads, u: users, b: branches, ob: branches, ic: investors })).toEqual([]);
  });

  it("has one field per key in each list", () => {
    for (const list of [INVESTOR_EXTRA_FIELDS, FAMILY_EXTRA_FIELDS, LEAD_EXTRA_FIELDS]) {
      const keys = list.map((f) => f.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it("offers a client's full profile, minus what the licence hides", () => {
    const keys = (deny: string[]) => investorExtraOptions((f) => !deny.includes(f), []).map((o) => o.key);
    expect(keys([])).toEqual(expect.arrayContaining(["client_type", "tax_status", "nominees", "guardian", "holder2_name", "bank_accounts"]));
    const hidden = keys(["pan", "bank_account_number_masked", "bank", "nominee_name", "nominee"]);
    for (const k of ["name_as_per_pan", "guardian_pan", "can", "bank_accounts", "bank_account", "nominees"]) expect(hidden).not.toContain(k);
  });

  it("offers no client detail of a family to someone without client access", () => {
    const keys = familyExtraOptions({ allowed: () => true, clientView: false, residency: false }).map((o) => o.key);
    expect(keys).toContain("code");
    for (const k of ["head_mobile", "head_pan", "city", "member_names", "residency"]) expect(keys).not.toContain(k);
    expect(familyExtraOptions({ allowed: () => true, clientView: true, residency: true }).map((o) => o.key)).toContain("residency");
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("loadFamilyExtra against the database", () => {
  const tenant = crypto.randomUUID();
  const family = crypto.randomUUID();
  const head = crypto.randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  let load: typeof import("@/lib/list-columns/family-fields").loadFamilyExtra;
  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    ({ loadFamilyExtra: load } = await import("@/lib/list-columns/family-fields"));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Fam Col', 'Fam Col', ${"ARN-FC-" + tenant.slice(0, 6)})`);
    await q(sql`INSERT INTO families (id, tenant_id, head_name, family_code, review_frequency) VALUES (${family}::uuid, ${tenant}::uuid, 'Asha Shah', 'FAM-0001', 'half_yearly')`);
    await q(sql`INSERT INTO investors (id, tenant_id, pan, name, phone, family_id, address)
                VALUES (${head}::uuid, ${tenant}::uuid, ${"ZZZPF" + tenant.slice(0, 4).toUpperCase() + "9Z"}, 'Asha Shah', '9999999999', ${family}::uuid, '{"city":"Surat"}'::jsonb)`);
    await q(sql`UPDATE families SET primary_investor_id = ${head}::uuid WHERE id = ${family}::uuid`);
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    await q(sql`UPDATE families SET primary_investor_id = NULL WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM investors WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM families WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("runs every field, and reads nothing of a client outside the viewer's book", async () => {
    const all = new Set(FAMILY_EXTRA_FIELDS.map((f) => f.key));
    const seen = await withTenant(tenant, (tx) => load(tx as any, [family], [...all], all, { head: sql`TRUE`, members: sql`TRUE` }));
    expect(seen[family]).toMatchObject({ code: "FAM-0001", review_freq: "Half Yearly", city: "Surat", head_mobile: "9999999999", member_names: "Asha Shah", minors: "0" });
    const none = await withTenant(tenant, (tx) => load(tx as any, [family], [...all], all, { head: sql`FALSE`, members: sql`FALSE` }));
    expect(none[family].head_mobile).toBeUndefined();
    expect(none[family].member_names).toBeUndefined();
    expect(none[family].city).toBeUndefined();
  });
});
