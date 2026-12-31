/**
 * Against the database: the app's live sync sees a firm's own change-log rows of
 * the last minutes and nobody else's, and its settings stamp moves when a list,
 * a custom field, a switch or a person's permission changes.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("what changed in the firm", () => {
  const tenant = crypto.randomUUID();
  const other = crypto.randomUUID();
  const user = crypto.randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  let sync: typeof import("@/lib/mobile/sync");
  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));
  const firm = (id = tenant) => withTenant(id, (tx) => sync.loadFirmSync(tx, id));
  const log = (id: string, type: string, ago: string) => q(sql`
    INSERT INTO audit_log (id, tenant_id, action, entity_type, at)
    VALUES (gen_random_uuid(), ${id}::uuid, ${type + ".update"}, ${type}, now() - ${ago}::interval)`);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    sync = await import("@/lib/mobile/sync");
    for (const id of [tenant, other]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${id}::uuid, 'Sync', 'Sync', ${"ARN-SY-" + id.slice(0, 8)})`);
    }
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status)
      VALUES (${user}::uuid, ${tenant}::uuid, ${`sync-${user.slice(0, 8)}@example.test`}, 'Sync User', ARRAY['rm']::text[], 'active')`);
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const id of [tenant, other]) {
      for (const table of ["audit_log", "master_values", "custom_field_defs", "users"]) {
        await q(sql.raw(`DELETE FROM ${table} WHERE tenant_id = '${id}'`)).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${id}::uuid`).catch(() => {});
    }
  });

  it("counts this firm's recent changes by kind", async () => {
    await log(tenant, "task", "10 seconds");
    await log(tenant, "task", "20 seconds");
    await log(tenant, "lead", "10 minutes");
    await log(other, "investor", "5 seconds");
    const { marks } = await firm();
    expect(Object.keys(marks)).toEqual(["task"]);
    expect(marks.task.n).toBe(2);
    expect(Date.now() - Date.parse(marks.task.at)).toBeLessThan(60_000);
  });

  it("the stamp moves with a list value, a custom field and the person's permissions", async () => {
    const before = (await firm()).settings;
    expect((await firm()).settings).toBe(before);
    await q(sql`INSERT INTO master_values (id, tenant_id, master_type, key, label) VALUES (gen_random_uuid(), ${tenant}::uuid, 'lead_source', 'expo', 'Expo')`);
    const withList = (await firm()).settings;
    expect(withList).not.toBe(before);
    await q(sql`INSERT INTO custom_field_defs (tenant_id, entity, key, label, type) VALUES (${tenant}::uuid, 'lead', 'pet', 'Pet', 'text')`);
    expect((await firm()).settings).not.toBe(withList);

    const person = () => withTenant(tenant, (tx) => sync.loadPersonStamp(tx, tenant, user));
    const was = await person();
    expect(was).toContain("rm");
    await q(sql`UPDATE users SET permissions = '["lead.view.all"]'::jsonb WHERE id = ${user}::uuid`);
    expect(await person()).not.toBe(was);
  });
});
