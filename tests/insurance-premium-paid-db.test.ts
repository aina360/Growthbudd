/** "Premium paid" with its date: the next due date follows the one it was for, however late the money came. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";

const at = vi.hoisted(() => ({ T: "", U: "", care: true }));
vi.mock("@/lib/auth/session", async (load) => ({ ...(await load<object>()), requireSession: async () => ({ tenantId: at.T, userId: at.U, roles: ["owner"], permissions: undefined, branchId: null, name: "T", email: "t@example.test" }) }));
vi.mock("@/lib/auth/license", async (load) => ({ ...(await load<object>()), assertActiveLicense: async () => {}, loadTenantLicense: async () => ({ featureFlags: { insurancePolicyCare: at.care } }) }));

describe.skipIf(!process.env.TEST_DATABASE_URL)("premium paid", () => {
  const C = randomUUID(), P = randomUUID();
  let client: typeof import("@/db/client");
  const all = async (q: ReturnType<typeof sql>) => (await client.withTenant(at.T, (tx) => tx.execute(q))).rows as Array<Record<string, unknown>>;
  const due = async () => (await all(sql`SELECT next_premium_due_date::text AS due, last_premium_date::text AS paid FROM insurance_policies WHERE id = ${P}::uuid`))[0];
  const renew = async (body?: unknown) => {
    const { POST } = await import("@/app/api/insurance/[id]/renew/route");
    const r = await POST(new NextRequest(`http://localhost/api/insurance/${P}/renew`, { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) }), { params: Promise.resolve({ id: P }) });
    return { status: r.status, body: await r.json() };
  };

  beforeAll(async () => {
    client = await import("@/db/client");
    at.T = randomUUID(); at.U = randomUUID();
    await client.withSystem(async (tx) => {
      await tx.execute(sql`INSERT INTO tenants (id, display_name, legal_name) VALUES (${at.T}::uuid, 'Premium test', 'Premium test')`);
      await tx.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${at.U}::uuid, ${at.T}::uuid, ${`${at.U}@x.test`}, 'T', ARRAY['owner']::text[], 'active')`);
      await tx.execute(sql`INSERT INTO investors (id, tenant_id, name, rm_id) VALUES (${C}::uuid, ${at.T}::uuid, 'Asha', ${at.U}::uuid)`);
      await tx.execute(sql`INSERT INTO insurance_policies (id, tenant_id, investor_id, insurer, plan_name, policy_type, premium_frequency, status, next_premium_due_date)
        VALUES (${P}::uuid, ${at.T}::uuid, ${C}::uuid, 'Star', 'Health', 'health', 'annual', 'active', current_date - 20)`);
    });
  });
  afterAll(async () => { await client?.withSystem(async (tx) => { await tx.execute(sql`DELETE FROM tenants WHERE id = ${at.T}::uuid`); }).catch(() => {}); });

  it("a late premium does not move the anniversary", async () => {
    const [d] = await all(sql`SELECT (current_date - 20 + interval '1 year')::date::text AS next, (current_date - 5)::text AS paid`);
    expect(await renew({ paidOn: "2999-01-01" })).toMatchObject({ status: 400 });
    expect(await renew({ paidOn: d.paid })).toMatchObject({ status: 200, body: { ok: true, nextPremiumDueDate: d.next } });
    expect(await due()).toEqual({ due: d.next, paid: d.paid });
  });
  it("without a date it stays as it was, and a firm without policy care has only that", async () => {
    await all(sql`UPDATE insurance_policies SET next_premium_due_date = current_date - 20 WHERE id = ${P}::uuid RETURNING 1`);
    const [d] = await all(sql`SELECT (current_date + interval '1 year')::date::text AS next, current_date::text AS today`);
    at.care = false;
    expect((await renew({ paidOn: "2026-12-01" })).status).toBe(404);
    expect((await renew()).status).toBe(200);
    expect(await due()).toEqual({ due: d.next, paid: d.today });
  });
});
