/**
 * Against the database: deleting a tag takes it off every lead and client of
 * that firm (any capitals, trashed clients too), keeps their other tags, and
 * leaves another firm's alone.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("deleting a tag from a firm", () => {
  const tenant = crypto.randomUUID();
  const other = crypto.randomUUID();
  const client = crypto.randomUUID();
  const trashed = crypto.randomUUID();
  const untouched = crypto.randomUUID();
  const lead = crypto.randomUUID();
  const theirs = crypto.randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  let tags: typeof import("@/lib/tags/server");

  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));
  const tagsOf = async (table: "investors" | "leads", id: string) =>
    ((await q(sql`SELECT tags FROM ${sql.raw(table)} WHERE id = ${id}::uuid`)).rows[0] as { tags: string[] }).tags;
  const addClient = (firm: string, id: string, pan: string, list: string[]) =>
    q(sql`INSERT INTO investors (id, tenant_id, pan, name, dedup_pan, tags)
      VALUES (${id}::uuid, ${firm}::uuid, ${pan}, 'Meera', false, ${JSON.stringify(list)}::jsonb)`);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    tags = await import("@/lib/tags/server");
    for (const firm of [tenant, other]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${firm}::uuid, 'Tag Delete', 'Tag Delete', ${"ARN-TD-" + firm.slice(0, 8)})`);
    }
    await addClient(tenant, client, "AAAAA3333B", ["Intern", "NRI"]);
    await addClient(tenant, trashed, "AAAAA4444B", ["intern"]);
    await q(sql`UPDATE investors SET deleted_at = now() WHERE id = ${trashed}::uuid`);
    await addClient(tenant, untouched, "AAAAA5555B", ["NRI"]);
    await q(sql`INSERT INTO leads (id, tenant_id, name, tags) VALUES (${lead}::uuid, ${tenant}::uuid, 'Lead', '["INTERN"]'::jsonb)`);
    await addClient(other, theirs, "AAAAA6666B", ["Intern"]);
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const firm of [tenant, other]) {
      for (const table of ["leads", "investors", "client_history", "audit_log"]) {
        await q(sql.raw(`DELETE FROM ${table} WHERE tenant_id = '${firm}'`)).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${firm}::uuid`).catch(() => {});
    }
  });

  it("takes it off every record that has it, and only that", async () => {
    const done = await withTenant(tenant, (tx) => tags.deleteTag(tx, tenant, "Intern"));
    expect(done.investor.map((r) => r.id).sort()).toEqual([client, trashed].sort());
    expect(done.lead.map((r) => r.id)).toEqual([lead]);
    expect(done.investor.find((r) => r.id === client)?.before).toEqual(["Intern", "NRI"]);

    expect(await tagsOf("investors", client)).toEqual(["NRI"]);
    expect(await tagsOf("investors", trashed)).toEqual([]);
    expect(await tagsOf("investors", untouched)).toEqual(["NRI"]);
    expect(await tagsOf("leads", lead)).toEqual([]);
    expect(await tagsOf("investors", theirs)).toEqual(["Intern"]);
    expect(await withTenant(tenant, (tx) => tags.loadFirmTags(tx, tenant))).toEqual(["NRI"]);
  });
});
