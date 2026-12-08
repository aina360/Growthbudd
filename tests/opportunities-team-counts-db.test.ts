/**
 * Against the database: each person's "By team member" count on Opportunities is
 * the number of rows the board shows when the Owner filter is set to them —
 * owner or co-owner — under every other filter.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("opportunity counts by team member", () => {
  const tenant = crypto.randomUUID();
  const owner = crypto.randomUUID();
  const asha = crypto.randomUUID();
  const bharat = crypto.randomUUID();
  const client = crypto.randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  let board: typeof import("@/lib/opportunities/board");

  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));
  const session = { tenantId: tenant, userId: owner, roles: ["owner"], name: "Owner", email: "o@t.in" } as any;
  const run = <T>(fn: (tx: Parameters<Parameters<typeof withTenant>[1]>[0]) => Promise<T>) => withTenant(tenant, fn, { userId: owner });
  const counts = (f: import("@/lib/opportunities/board").BoardFilters) => run((tx) => board.loadBoardOwnerCounts(tx, session, f));
  const rowsFor = async (f: import("@/lib/opportunities/board").BoardFilters, who: string) =>
    (await run((tx) => board.loadBoardRows(tx, session, { ...f, owner: [who] }))).length;
  const opp = (product: string, ownerId: string | null, coOwnerId: string | null = null, status = "open") =>
    q(sql`INSERT INTO client_opportunities (tenant_id, investor_id, product, pipeline, status, owner_id, co_owner_id, won_at)
      VALUES (${tenant}::uuid, ${client}::uuid, ${product}, 'general', ${status}, ${ownerId}::uuid, ${coOwnerId}::uuid,
        ${status === "won" ? sql`now()` : sql`NULL`})`);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    board = await import("@/lib/opportunities/board");
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Team Counts', 'Team Counts', ${"ARN-TC-" + tenant.slice(0, 8)})`);
    for (const [id, name] of [[owner, "Owner"], [asha, "Asha"], [bharat, "Bharat"]]) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${tenant}::uuid, ${"tc-" + id.slice(0, 8) + "@t.in"}, ${name}, ARRAY['owner']::text[], 'active')`);
    }
    await q(sql`INSERT INTO investors (id, tenant_id, pan, name, dedup_pan) VALUES (${client}::uuid, ${tenant}::uuid, 'AAAAA2222B', 'Meera', false)`);
    await opp("nps", asha);
    await opp("fd_bonds_ncd", asha, bharat); // shared: counts for both
    await opp("nps", bharat, bharat); // the same person twice is still one
    await opp("nps", asha, null, "won");
    await opp("nps", null); // nobody's: no button
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const table of ["client_opportunities", "opportunity_history", "investors", "audit_log", "users"]) {
      await q(sql.raw(`DELETE FROM ${table} WHERE tenant_id = '${tenant}'`)).catch(() => {});
    }
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it.each([
    ["open, by default", {}, 2, 2],
    ["every status", { status: "all" }, 3, 2],
    ["won", { status: "won" }, 1, 0],
    ["one product", { product: ["nps"] }, 1, 1],
    ["a client search that matches nothing", { q: "nobody" }, 0, 0],
  ])("%s", async (_name, filters, forAsha, forBharat) => {
    const got = await counts(filters);
    expect([got.get(asha) ?? 0, got.get(bharat) ?? 0]).toEqual([forAsha, forBharat]);
    // The number on the button is what its click lists.
    expect(await rowsFor(filters, asha)).toBe(forAsha);
    expect(await rowsFor(filters, bharat)).toBe(forBharat);
  });

  it("is the same whoever the Owner filter has picked", async () => {
    expect(await counts({ owner: [asha] })).toEqual(await counts({}));
  });
});
