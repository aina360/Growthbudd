/** Against the database: each kind of custom field filters the clients it should. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, p, type FilterAST } from "@/lib/filter/ast";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("custom field filters", () => {
  const tenant = crypto.randomUUID();
  const meera = crypto.randomUUID();
  const rohit = crypto.randomUUID();
  const blank = crypto.randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  let compiler: typeof import("@/lib/filter/compiler");

  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));
  const found = async (node: FilterAST) => {
    const c = compiler.compileToSelect(and(node), "investor", { tenantId: tenant });
    const r = await q(compiler.bindCompiled(c.sql, c.params));
    return (r.rows as { id: string }[]).map((x) => x.id).sort();
  };
  const ids = (...list: string[]) => [...list].sort();
  const add = (id: string, pan: string, fields: Record<string, unknown>) =>
    q(sql`INSERT INTO investors (id, tenant_id, pan, name, dedup_pan, custom_fields)
      VALUES (${id}::uuid, ${tenant}::uuid, ${pan}, 'Client', false, ${JSON.stringify(fields)}::jsonb)`);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    compiler = await import("@/lib/filter/compiler");
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Custom Filter', 'Custom Filter', ${"ARN-CF-" + tenant.slice(0, 8)})`);
    await add(meera, "AAAAA7777B", { cf_segment: "HNI", cf_interests: ["PMS", "AIF"], cf_vip: true, cf_joined: "2026-04-10", cf_income: 900000, cf_note: "Likes gold" });
    await add(rohit, "AAAAA8888B", { cf_segment: "Retail", cf_interests: ["AIF"], cf_vip: false, cf_joined: "2024-01-05", cf_income: "not a number" });
    await add(blank, "AAAAA9999B", {});
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const table of ["investors", "client_history", "audit_log"]) {
      await q(sql.raw(`DELETE FROM ${table} WHERE tenant_id = '${tenant}'`)).catch(() => {});
    }
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("choice, several-choice and tick box", async () => {
    expect(await found(p("cfs_cf_segment", "in", ["HNI"]))).toEqual(ids(meera));
    expect(await found(p("cfs_cf_segment", "is_null"))).toEqual(ids(blank));
    expect(await found(p("cfm_cf_interests", "in", ["PMS"]))).toEqual(ids(meera));
    expect(await found(p("cfm_cf_interests", "not_in", ["PMS"]))).toEqual(ids(rohit, blank));
    expect(await found(p("cfm_cf_interests", "is_null"))).toEqual(ids(blank));
    expect(await found(p("cfb_cf_vip", "is_true"))).toEqual(ids(meera));
    expect(await found(p("cfb_cf_vip", "is_false"))).toEqual(ids(rohit, blank));
  });

  it("tags: any one of those picked, whatever its capitals", async () => {
    await q(sql`UPDATE investors SET tags = ${JSON.stringify(["NRI", "Diwali gift"])}::jsonb WHERE id = ${meera}::uuid`);
    expect(await found(p("tags", "in", ["nri"]))).toEqual(ids(meera));
    expect(await found(p("tags", "not_in", ["NRI"]))).toEqual(ids(rohit, blank));
    expect(await found(p("tags", "contains", "diwali"))).toEqual(ids(meera));
  });

  it("date, number and text", async () => {
    expect(await found(p("cfd_cf_joined", "between", ["2026-01-01", "2026-12-31"]))).toEqual(ids(meera));
    expect(await found(p("cfd_cf_joined", "date_before", "2025-01-01"))).toEqual(ids(rohit));
    expect(await found(p("cfa_cf_income", "gte", "500000"))).toEqual(ids(meera));
    expect(await found(p("cfa_cf_income", "is_null"))).toEqual(ids(rohit, blank));
    expect(await found(p("cft_cf_note", "contains", "gold"))).toEqual(ids(meera));
    expect(await found(p("cft_cf_note", "not_contains", "gold"))).toEqual(ids(rohit, blank));
    expect(await found(p("cft_cf_note", "is_empty"))).toEqual(ids(rohit, blank));
  });
});
