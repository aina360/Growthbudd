/**
 * Against the database: the PAN (masked) and mobile the Referrals and Referred By cards read
 * for the people they name — only for people the viewer may open, only for the fields the
 * licence shows, and never another firm's.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("referral people details", () => {
  const tenant = crypto.randomUUID();
  const other = crypto.randomUUID();
  const owner = crypto.randomUUID();
  const asha = crypto.randomUUID();
  const minor = crypto.randomUUID();
  const theirs = crypto.randomUUID();
  const lead = crypto.randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  let details: typeof import("@/lib/investors/referral-details");

  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));
  const session = { tenantId: tenant, userId: owner, roles: ["owner"], name: "Owner", email: "o@t.in" } as any;
  const load = (ids: { clients: string[]; leads: string[] }, show = { pan: true, phone: true }) =>
    withTenant(tenant, (tx) => details.loadPeopleDetails(tx, session, ids, show), { userId: owner });

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    details = await import("@/lib/investors/referral-details");
    for (const t of [tenant, other]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Referral Firm', 'Referral Firm', ${"ARN-RD-" + t.slice(0, 8)})`);
    }
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${owner}::uuid, ${tenant}::uuid, ${"rd-" + owner.slice(0, 8) + "@t.in"}, 'Owner', ARRAY['owner']::text[], 'active')`);
    await q(sql`INSERT INTO investors (id, tenant_id, pan, name, phone, dedup_pan) VALUES (${asha}::uuid, ${tenant}::uuid, 'ABCDE1234F', 'Asha Shah', '9876543210', false)`);
    // A minor filed under the guardian's PAN has an import key, not a PAN of their own.
    await q(sql`INSERT INTO investors (id, tenant_id, pan, name, phone, dedup_pan) VALUES (${minor}::uuid, ${tenant}::uuid, 'MINOR:ABCDE1234F:CHILD SHAH', 'Child Shah', NULL, false)`);
    await q(sql`INSERT INTO investors (id, tenant_id, pan, name, phone, dedup_pan) VALUES (${theirs}::uuid, ${other}::uuid, 'ZZZZZ9999Z', 'Other Firm Client', '9000000000', false)`);
    await q(sql`INSERT INTO leads (id, tenant_id, name, phone, pan) VALUES (${lead}::uuid, ${tenant}::uuid, 'Lead Person', '9123456780', 'PQRST5678U')`);
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of [tenant, other]) {
      for (const table of ["leads", "investors", "audit_log", "users"]) {
        await q(sql.raw(`DELETE FROM ${table} WHERE tenant_id = '${t}'`)).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
  });

  it("gives a client's masked PAN and mobile, and a lead's", async () => {
    const got = await load({ clients: [asha], leads: [lead] });
    expect(got[asha]).toEqual({ pan: "ABC••••4F", mobile: "9876543210" });
    expect(got[lead]).toEqual({ pan: "PQR••••8U", mobile: "9123456780" });
  });

  it("never shows a minor's stored key as a PAN", async () => {
    expect((await load({ clients: [minor], leads: [] }))[minor]).toEqual({ pan: null, mobile: null });
  });

  it("withholds the fields a licence hides", async () => {
    expect((await load({ clients: [asha], leads: [] }, { pan: false, phone: true }))[asha]).toEqual({ pan: null, mobile: "9876543210" });
    expect((await load({ clients: [asha], leads: [] }, { pan: true, phone: false }))[asha]).toEqual({ pan: "ABC••••4F", mobile: null });
  });

  it("knows nothing of another firm's client, or an id that is not one", async () => {
    const got = await load({ clients: [theirs, "not-an-id"], leads: [crypto.randomUUID()] });
    expect(got).toEqual({});
  });
});
