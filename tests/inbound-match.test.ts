/**
 * Only mail from a client or a lead, or answering an email we sent them, is
 * stored (the firm's decision of 2026-12-25).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("whose is an incoming email", () => {
  const tenant = randomUUID();
  const other = randomUUID();
  const client = randomUUID();
  const merged = randomUUID();
  const trashed = randomUUID();
  const lead = randomUUID();
  const deletedLead = randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  let matchInbound: typeof import("@/lib/comms/inbound-match").matchInbound;

  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));
  const match = (from: string | null, inReplyTo: string | null = null) =>
    withTenant(tenant, (tx) => matchInbound(tx, tenant, { from, inReplyTo, references: null }));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    ({ matchInbound } = await import("@/lib/comms/inbound-match"));
    for (const t of [tenant, other]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Mail Firm', 'Mail Firm', ${"ARN-IM-" + t.slice(0, 8)})`);
    }
    await q(sql`INSERT INTO investors (id, tenant_id, name, email) VALUES (${client}::uuid, ${tenant}::uuid, 'Client', 'Client@Mail.Example ')`);
    await q(sql`INSERT INTO investors (id, tenant_id, name, email, merged_into_id) VALUES (${merged}::uuid, ${tenant}::uuid, 'Old record', 'old@mail.example', ${client}::uuid)`);
    await q(sql`INSERT INTO investors (id, tenant_id, name, email, deleted_at) VALUES (${trashed}::uuid, ${tenant}::uuid, 'Trashed', 'gone@mail.example', now())`);
    await q(sql`INSERT INTO investors (tenant_id, name, email) VALUES (${other}::uuid, 'Theirs', 'theirs@mail.example')`);
    await q(sql`INSERT INTO leads (id, tenant_id, name, email) VALUES (${lead}::uuid, ${tenant}::uuid, 'Lead', 'lead@mail.example')`);
    await q(sql`INSERT INTO leads (id, tenant_id, name, email, lost_reason) VALUES (${deletedLead}::uuid, ${tenant}::uuid, 'Removed lead', 'removed@mail.example', '__deleted__')`);
    await q(sql`INSERT INTO communications (tenant_id, investor_id, channel, direction, status, message_id)
      VALUES (${tenant}::uuid, ${client}::uuid, 'email', 'outbound', 'sent', ${"<sent-" + tenant + "@firm.example>"})`);
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of [tenant, other]) {
      for (const table of ["communications", "leads", "investors"]) {
        await q(sql.raw(`DELETE FROM ${table} WHERE tenant_id = '${t}'`)).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
  });

  it("matches a client by address, whatever its case or spacing", async () => {
    expect(await match("client@mail.example")).toMatchObject({ investorId: client, leadId: null });
  });

  it("follows a merged record's address to the client kept", async () => {
    expect(await match("old@mail.example")).toMatchObject({ investorId: client });
  });

  it("matches a lead", async () => {
    expect(await match("lead@mail.example")).toMatchObject({ investorId: null, leadId: lead });
  });

  it("takes a reply to our email from another address", async () => {
    const res = await match("spouse@mail.example", `<sent-${tenant}@firm.example>`);
    expect(res).toMatchObject({ investorId: client });
    expect(res?.parent?.id).toBeTruthy();
  });

  it("ignores everyone else", async () => {
    for (const from of ["donotreply@bank.example", "gone@mail.example", "removed@mail.example", "theirs@mail.example", null]) {
      expect(await match(from)).toBeNull();
    }
    expect(await match("stranger@mail.example", "<not-ours@elsewhere.example>")).toBeNull();
  });
});
