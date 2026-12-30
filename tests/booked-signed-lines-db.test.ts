/** Booked business of one RM in a branch, with a line the RTA rejected: under "reverse" and "drop". */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("booked business, signed lines — database", () => {
  const [tenant, branch, rm, other, e1, e2, e3] = Array.from({ length: 7 }, () => randomUUID());
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Sl', 'Sl', ${"ARN-SL-" + tenant.slice(0, 6)})`);
    await q(sql`INSERT INTO branches (id, tenant_id, name, code) VALUES (${branch}::uuid, ${tenant}::uuid, 'B', 'B1')`);
    for (const id of [rm, other]) {
      await q(sql`INSERT INTO users (id, tenant_id, branch_id, email, name, roles, status) VALUES (${id}::uuid, ${tenant}::uuid, ${branch}::uuid, ${"sl-" + id.slice(0, 8) + "@t.in"}, 'RM', ARRAY['rm']::text[], 'active')`);
    }
    for (const [id, who, date, status] of [[e1, rm, "2026-05-10", "confirmed"], [e2, other, "2026-05-11", "confirmed"], [e3, rm, "2026-05-12", "draft"]]) {
      await q(sql`INSERT INTO business_entries (id, tenant_id, client_name, business_date, rm_id, status) VALUES (${id}::uuid, ${tenant}::uuid, 'C', ${date}::date, ${who}::uuid, ${status})`);
    }
    // RM: 1,000 stands; 400 booked in May, rejected in June. The colleague's 5,000 and the draft's 9,000 are not the RM's.
    for (const [id, amount, rta, at] of [[e1, 1000, "confirmed", "2026-05-14"], [e1, 400, "rejected", "2026-06-02"], [e2, 5000, "pending", null], [e3, 9000, "pending", null]] as const) {
      await q(sql`INSERT INTO business_entry_lines (tenant_id, entry_id, scheme_name, txn_type, amount, rta_status, rta_status_at)
                  VALUES (${tenant}::uuid, ${id}::uuid, 'S', 'lumpsum', ${amount}, ${rta}, ${at}::date)`);
    }
  });

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of ["events_outbox", "dashboard_settings", "business_entry_lines", "business_entries", "users", "branches"]) {
      await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  const flows = async (rmId: string | null) => {
    const { loadBookedFlows } = await import("@/lib/dashboard/my/booked");
    const { flows: f } = await withTenant(tenant, (tx) => loadBookedFlows(tx, { kind: "branch", branchId: branch, rmId }, {
      may: { from: "2026-05-01", to: "2026-05-31" }, june: { from: "2026-06-01", to: "2026-06-30" },
    }));
    return [f.may.gross, f.june.gross];
  };

  it("takes a rejected line back on the day it was rejected", async () => {
    expect(await flows(rm)).toEqual([1400, -400]);
    expect(await flows(null)).toEqual([6400, -400]);
  });

  it("leaves it out altogether when the firm drops rejected business", async () => {
    await q(sql`INSERT INTO dashboard_settings (tenant_id, settings) VALUES (${tenant}::uuid, '{"bookedRejectionMode":"drop"}'::jsonb)
                ON CONFLICT (tenant_id) DO UPDATE SET settings = EXCLUDED.settings`);
    expect(await flows(rm)).toEqual([1000, 0]);
    expect(await flows(null)).toEqual([6000, 0]);
  });
});
