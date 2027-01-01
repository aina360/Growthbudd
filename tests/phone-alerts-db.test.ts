/** Every kind of bell notification reaches the phone, once, and only phones that are signed in. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureStarterPackage } from "./helpers/starter-package";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("phone alerts against the database", () => {
  const tenant = crypto.randomUUID();
  const [asha, bimal, gone] = Array.from({ length: 3 }, () => crypto.randomUUID());
  const sent: Array<{ to: string; title: string; body: string; data: Record<string, unknown> }> = [];
  let q: (t: import("drizzle-orm").SQL) => Promise<{ rows: unknown[] }>;
  let sql: typeof import("drizzle-orm").sql;
  let run: () => Promise<number>;
  const bell = (user: string, kind: string, o: { read?: boolean; hours?: number; meta?: unknown } = {}) => q(sql`
    INSERT INTO notifications (tenant_id, user_id, kind, title, link_url, read_at, created_at, meta)
    VALUES (${tenant}::uuid, ${user}::uuid, ${kind}, ${kind}, '/dashboard/tasks', ${o.read ? new Date().toISOString() : null}::timestamptz,
            now() - ${o.hours ?? 0}::int * interval '1 hour', ${o.meta === undefined ? null : JSON.stringify(o.meta)}::jsonb)`);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    const { withSystem } = await import("@/db/client");
    ({ sql } = await import("drizzle-orm"));
    q = (t) => withSystem((tx) => tx.execute(t)) as Promise<{ rows: unknown[] }>;
    const { deliverMobileAlerts } = await import("@/lib/notifications/mobile");
    run = () => deliverMobileAlerts(tenant);
    await ensureStarterPackage(q as never, sql);
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Phone Firm', 'Phone Firm', ${"ARN-PH-" + tenant.slice(0, 8)})`);
    for (const [id, status] of [[asha, "active"], [bimal, "active"], [gone, "offboarded"]]) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${tenant}::uuid, ${id + "@phone.test"}, 'P', ARRAY['rm']::text[], ${status})`);
    }
    // Asha has a phone; Bimal's was signed out; the third has left the firm.
    for (const [id, off] of [[asha, false], [bimal, true], [gone, false]] as const) {
      await q(sql`INSERT INTO devices (tenant_id, user_id, expo_push_token, platform, app_version, disabled_at) VALUES (${tenant}::uuid, ${id}::uuid, ${"tok-" + id}, 'android', '1.9.2', ${off ? new Date().toISOString() : null}::timestamptz)`);
    }
    vi.stubGlobal("fetch", async (_u: string, init: { body: string }) => {
      const list = JSON.parse(init.body); sent.push(...list);
      return new Response(JSON.stringify({ data: list.map(() => ({ status: "ok" })) }));
    });
  }, 60_000);
  beforeEach(async () => { sent.length = 0; await q(sql`DELETE FROM notifications WHERE tenant_id = ${tenant}::uuid`); });
  afterAll(async () => {
    vi.unstubAllGlobals();
    if (!q) return;
    for (const t of ["notifications", "devices", "users"]) await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`);
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`);
  });

  it("sends any kind, once, to a signed-in phone", async () => {
    await bell(asha, "leave.requested");
    await bell(asha, "sip.rejected", { meta: { sip: 1 } });
    await bell(bimal, "leave.requested");
    await bell(gone, "leave.requested");
    expect(await run()).toBe(2);
    expect(sent.map((m) => [m.to, m.title])).toEqual([["tok-" + asha, "leave.requested"], ["tok-" + asha, "sip.rejected"]]);
    expect(await run()).toBe(0);
    const { rows } = await q(sql`SELECT meta FROM notifications WHERE tenant_id = ${tenant}::uuid AND kind = 'sip.rejected'`);
    expect(rows[0]).toMatchObject({ meta: { sip: 1, mobilePush: { status: "accepted", sent: 1 } } });
  });

  it("leaves out what was read, what is old, and what was already sent", async () => {
    await bell(asha, "a.b", { read: true });
    await bell(asha, "a.c", { hours: 2 });
    await bell(asha, "a.d", { meta: { mobilePush: { status: "accepted" } } });
    expect(await run()).toBe(0);
  });

  it("two rounds at once send each alert once", async () => {
    await bell(asha, "a.b"); await bell(asha, "a.c");
    const n = await Promise.all([run(), run()]);
    expect(n[0] + n[1]).toBe(2);
    expect(sent).toHaveLength(2);
  });
});
