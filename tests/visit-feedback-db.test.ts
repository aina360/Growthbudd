/**
 * Logging a call or visit through the real route and database: a firm with the
 * switch emails the client their feedback link, once a day; nothing goes for a
 * call nobody answered, or at a firm without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";

const TEST_DB = process.env.TEST_DATABASE_URL;
const session = { userId: "", tenantId: "", name: "Owner", branchId: null as string | null, roles: ["owner"], permissions: null as string[] | null };
const flags: Record<string, boolean> = {};
const sent: Array<{ recipient: string; tokens: Record<string, string> }> = [];
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => ({ ...session }) }));
vi.mock("@/lib/auth/license", async (orig) => ({
  ...(await orig<object>()),
  assertActiveLicense: async () => {},
  loadTenantLicense: async () => ({ featureFlags: { ...flags }, isRestricted: false }),
}));
vi.mock("@/lib/comms/adapters/resend", () => ({
  emailAdapter: { send: async (m: (typeof sent)[number]) => { sent.push(m); return { externalId: "dev_1", status: "sent" }; } },
}));

type Row = Record<string, unknown>;
describe.skipIf(!TEST_DB)("feedback email after a call or visit — database", () => {
  const tenant = randomUUID();
  const owner = randomUUID();
  const client = randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  const q = async (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem(async (tx) => (await tx.execute(t)).rows as Row[]);

  const log = async (body: Row) => {
    const { POST } = await import("@/app/api/activities/route");
    const res = await POST(new NextRequest("http://t.in/api/activities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ subjectType: "investor", subjectId: client, kind: "call", ...body }),
    }));
    return res.status;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    process.env.RESEND_API_KEY ||= "test-key";
    ({ withSystem } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    Object.assign(session, { userId: owner, tenantId: tenant });
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Fb', 'Fb', ${"ARN-FB-" + tenant.slice(0, 6)})`);
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${owner}::uuid, ${tenant}::uuid, ${"fb-" + owner.slice(0, 8) + "@t.in"}, 'Owner', ARRAY['owner']::text[], 'active')`);
    await q(sql`INSERT INTO investors (id, tenant_id, name, email, rm_id) VALUES (${client}::uuid, ${tenant}::uuid, 'Asha Patel', 'asha@example.com', ${owner}::uuid)`);
    await ownTemplate();
  });

  /**
   * The firm's own plain template, which the send uses as it finds it. The designed
   * starter cannot be rendered under vitest (the pipeline require()s its renderer);
   * it is checked in visit-feedback.test.ts.
   */
  const ownTemplate = async () => {
    const template = randomUUID();
    const version = randomUUID();
    await q(sql`INSERT INTO templates (id, tenant_id, key, channel, name, category, locale, status, current_version_id)
                VALUES (${template}::uuid, ${tenant}::uuid, 'feedback_nps', 'email', 'Feedback', 'utility', 'en-IN', 'approved', ${version}::uuid)`);
    await q(sql`INSERT INTO template_versions (id, template_id, tenant_id, version_number, body, variables, attachments, approval_status)
                VALUES (${version}::uuid, ${template}::uuid, ${tenant}::uuid, 1,
                        ${JSON.stringify({ subject: "How are we doing?", textFallback: "Tell us: {{link.feedback}}" })}::jsonb,
                        '[]'::jsonb, '[]'::jsonb, 'approved_internal')`);
  };

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of ["events_outbox", "task_history", "tasks", "communications", "share_tokens", "activities", "template_versions", "templates", "notifications", "audit_log", "client_history", "investors", "users"]) {
      await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("sends nothing at a firm without the switch", async () => {
    delete flags.visitFeedbackEmail;
    expect(await log({ status: "answered" })).toBe(201);
    expect(sent).toHaveLength(0);
  });

  it("sends nothing for a call nobody answered", async () => {
    flags.visitFeedbackEmail = true;
    expect(await log({ status: "no_answer" })).toBe(201);
    expect(sent).toHaveLength(0);
  });

  it("emails the client their feedback link, once a day", async () => {
    flags.visitFeedbackEmail = true;
    expect(await log({ status: "answered" })).toBe(201);
    expect(sent).toHaveLength(1);
    expect(sent[0].recipient).toBe("asha@example.com");
    expect(sent[0].tokens["link.feedback"]).toContain("/f/");

    expect(await log({ kind: "visit", status: "completed" })).toBe(201);
    expect(sent).toHaveLength(1);
  });
});
