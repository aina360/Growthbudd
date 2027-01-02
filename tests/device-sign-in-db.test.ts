/** The app's fingerprint / Face ID sign-in: whose key it is, and everything that ends it. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureStarterPackage } from "./helpers/starter-package";

const TEST_DB = process.env.TEST_DATABASE_URL;
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": "okhttp/4.12" }), cookies: async () => ({ get: () => undefined }) }));
const who = vi.hoisted(() => ({ session: null as unknown }));
vi.mock("@/lib/auth/session", async (real) => ({ ...(await real<object>()), requireSession: async () => who.session }));

describe.skipIf(!TEST_DB)("fingerprint / Face ID sign-in", () => {
  const tenant = crypto.randomUUID();
  const asha = crypto.randomUUID(), other = crypto.randomUUID();
  let q: (t: import("drizzle-orm").SQL) => Promise<{ rows: any[] }>;
  let sql: typeof import("drizzle-orm").sql;
  let lib: typeof import("@/lib/auth/device-key");
  let jwt: typeof import("@/lib/auth/jwt");
  let live: (s: { userId: string; tenantId: string; iat?: number; sid?: string }) => Promise<boolean>;
  const session = (o: object = {}) => ({ userId: asha, tenantId: tenant, roles: ["rm"], email: "a@x.test", name: "Asha", mobile: true, ...o });
  const make = async (o: object = {}) => (await lib.createDeviceKey(session(o) as never, { userAgent: "okhttp/4.12", ip: null }))!;
  const user = (set: import("drizzle-orm").SQL) => q(sql`UPDATE users SET ${set} WHERE id = ${asha}::uuid`);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    process.env.NEXTAUTH_SECRET ??= "test-only-secret-test-only-secret";
    const { withSystem } = await import("@/db/client");
    ({ sql } = await import("drizzle-orm"));
    q = (t) => withSystem((tx) => tx.execute(t)) as never;
    lib = await import("@/lib/auth/device-key");
    jwt = await import("@/lib/auth/jwt");
    const { isSessionOrDeviceRevoked } = await import("@/lib/auth/revocation");
    live = async (s) => !(await isSessionOrDeviceRevoked({ userId: s.userId, tenantId: s.tenantId, iatSeconds: s.iat, sid: s.sid }));
    await ensureStarterPackage(q as never, sql);
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Key Firm', 'Key Firm', ${"ARN-KY-" + tenant.slice(0, 8)})`);
    for (const id of [asha, other]) await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${tenant}::uuid, ${id + "@key.test"}, 'Asha', ARRAY['rm']::text[], 'active')`);
  }, 60_000);
  beforeEach(async () => {
    await q(sql`DELETE FROM user_sessions WHERE tenant_id = ${tenant}::uuid`);
    await user(sql`status = 'active', deleted_at = NULL, sessions_invalid_after = NULL, two_fa_enabled = false`);
    await q(sql`UPDATE tenants SET require_2fa = false WHERE id = ${tenant}::uuid`);
  });
  afterAll(async () => {
    if (!q) return;
    for (const t of ["user_sessions", "audit_log", "users"]) await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("signs its owner in, as often as needed, and only the hash is stored", async () => {
    const key = await make();
    const first = await lib.signInWithDeviceKey(key), second = await lib.signInWithDeviceKey(key);
    expect(first?.user).toMatchObject({ id: asha, roles: ["rm"] });
    const s = (await jwt.verifySession(second!.token))!;
    expect([s.userId, s.tenantId, await live(s)]).toEqual([asha, tenant, true]);
    const { rows } = await q(sql`SELECT session_id, device_name FROM user_sessions WHERE tenant_id = ${tenant}::uuid`);
    expect(rows).toHaveLength(3);
    expect(JSON.stringify(rows)).not.toContain(key);
    expect(rows.some((r) => r.device_name === "Android app (fingerprint / Face ID sign-in)")).toBe(true);
  });

  it("the key itself is not a login, and a made-up one signs nobody in", async () => {
    const key = await make();
    expect(await jwt.verifySession(key)).toBeNull();
    expect(await lib.signInWithDeviceKey(key + "x")).toBeNull();
    expect(await lib.signInWithDeviceKey("key:" + "0".repeat(64))).toBeNull();
  });

  it("the password counts as last given when the key was made", async () => {
    const key = await make();
    await q(sql`UPDATE user_sessions SET created_at = now() - interval '3 days' WHERE session_id LIKE 'key%' AND tenant_id = ${tenant}::uuid`);
    const s = (await jwt.verifySession((await lib.signInWithDeviceKey(key))!.token))!;
    expect(Date.now() / 1000 - s.authTime!).toBeGreaterThan(2.9 * 86400);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["a password reset", () => user(sql`sessions_invalid_after = now() + interval '1 second'`)],
    ["leaving the firm", () => user(sql`status = 'offboarded'`)],
    ["a deleted login", () => user(sql`deleted_at = now()`)],
    ["sign out everywhere", () => q(sql`UPDATE user_sessions SET revoked_at = now() WHERE user_id = ${asha}::uuid`)],
    ["30 days without use", () => q(sql`UPDATE user_sessions SET last_seen_at = now() - interval '31 days' WHERE user_id = ${asha}::uuid`)],
    ["two-factor sign-in turned on since", () => user(sql`two_fa_enabled = true`)],
    ["a firm that now requires two-factor", () => q(sql`UPDATE tenants SET require_2fa = true WHERE id = ${tenant}::uuid`)],
  ])("ends with %s", async (_what, happen) => {
    const key = await make();
    expect(await lib.signInWithDeviceKey(key)).not.toBeNull();
    await happen();
    expect(await lib.signInWithDeviceKey(key)).toBeNull();
  });

  it("works for someone who gave the second factor when it was made", async () => {
    await user(sql`two_fa_enabled = true`);
    expect(await lib.signInWithDeviceKey(await make())).not.toBeNull();
  });

  it("is turned off from the phone, and never given to Aina staff", async () => {
    const key = await make();
    await lib.endDeviceKey(key);
    expect(await lib.signInWithDeviceKey(key)).toBeNull();
    expect(await lib.createDeviceKey(session({ roles: ["platform_admin"] }) as never, { userAgent: "", ip: null })).toBeNull();
  });

  it("removing the phone in Your devices ends its session and its key together, whichever is removed", async () => {
    const { DELETE } = await import("@/app/api/me/devices/[id]/route");
    const remove = (id: string) => DELETE(new Request("http://x") as never, { params: Promise.resolve({ id }) });
    for (const which of ["session", "key"]) {
      await q(sql`DELETE FROM user_sessions WHERE tenant_id = ${tenant}::uuid`);
      const key = await make(), kept = await make();
      const s = (await jwt.verifySession((await lib.signInWithDeviceKey(key))!.token))!;
      const { rows } = await q(sql`SELECT id FROM user_sessions WHERE ${which === "session" ? sql`session_id = ${s.sid!}` : sql`id::text = ${lib.keyRowOf(s.sid)}`}`);
      who.session = session({ userId: other });
      expect((await remove(rows[0].id)).status).toBe(404);
      who.session = session();
      expect((await remove(rows[0].id)).status).toBe(200);
      expect([which, await live(s), await lib.signInWithDeviceKey(key)]).toEqual([which, false, null]);
      expect(await lib.signInWithDeviceKey(kept)).not.toBeNull();
    }
  });
});
