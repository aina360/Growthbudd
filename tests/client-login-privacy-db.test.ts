/**
 * The sign-in page must not say who is a client. Each test walks a client's
 * number and a stranger's through the same steps, against the real routes and
 * the database, and compares every answer.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureStarterPackage } from "./helpers/starter-package";

const TEST_DB = process.env.TEST_DATABASE_URL;

/** What the routes left to do after answering, and what was then sent. */
const box = vi.hoisted(() => ({ later: [] as Array<() => unknown>, sent: [] as Array<{ to: string; code: string }> }));

vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: (fn: () => unknown) => { box.later.push(fn); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/onboarding/mobile-otp", async (original) => ({
  ...(await original<object>()), smsOtpConfig: () => ({ authKey: "test", senderId: "TEST", templateId: "1", variable: "otp" }),
}));
vi.mock("@/lib/comms/adapters/msg91", async (original) => ({
  ...(await original<object>()),
  smsAdapter: { send: async (a: { recipient: string; tokens: Record<string, string> }) => { box.sent.push({ to: a.recipient, code: a.tokens.otp }); return {}; } },
}));

describe.skipIf(!TEST_DB)("client login gives nobody away", () => {
  const firm = crypto.randomUUID();
  const CLIENT = "9812345670";
  const STRANGER = "9812345671";
  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  let send: (r: any) => Promise<Response>;
  let verify: (r: any) => Promise<Response>;
  let purgeOldCodes: typeof import("@/lib/client-portal/codes").purgeOldCodes;
  let hits = 0;

  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));
  const call = async (route: (r: any) => Promise<Response>, contact: string, more: object = {}) => {
    const { NextRequest } = await import("next/server");
    const res = await route(new NextRequest("http://localhost/api/client/auth", {
      method: "POST", body: JSON.stringify({ firmId: firm, contact, ...more }),
      headers: { "content-type": "application/json", "x-forwarded-for": `10.9.${Math.floor(++hits / 250)}.${hits % 250}` },
    }));
    const body = await res.json();
    delete body.sentTo; // the number the caller typed, masked
    return { status: res.status, body, cookie: res.headers.has("set-cookie") };
  };
  /** One step, taken with both numbers: the answers must be the same. */
  const both = async (route: (r: any) => Promise<Response>, more?: object) => {
    const client = await call(route, CLIENT, more);
    const stranger = await call(route, STRANGER, more);
    expect(client).toEqual(stranger);
    return client;
  };
  const later = async () => { for (const fn of box.later.splice(0)) await fn(); };
  const pass = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    ({ POST: send } = await import("@/app/api/client/auth/send/route"));
    ({ POST: verify } = await import("@/app/api/client/auth/verify/route"));
    ({ purgeOldCodes } = await import("@/lib/client-portal/codes"));
    await ensureStarterPackage(q, sql);
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${firm}::uuid, 'Quiet Firm', 'Quiet Firm', ${"ARN-QF-" + firm.slice(0, 8)})`);
    await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status) SELECT ${firm}::uuid, p.id, p.key, 'active' FROM packages p WHERE p.key = 'starter'`);
    await q(sql`INSERT INTO client_portal_settings (tenant_id, enabled) VALUES (${firm}::uuid, true)`);
    await q(sql`INSERT INTO investors (tenant_id, name, phone, status) VALUES (${firm}::uuid, 'Asha Client', ${"+91" + CLIENT}, 'active')`);
  }, 60_000);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    box.later.length = 0;
    box.sent.length = 0;
    await q(sql`DELETE FROM client_login_codes WHERE tenant_id = ${firm}::uuid`);
  });

  afterAll(async () => {
    vi.useRealTimers();
    if (!withSystem) return;
    for (const t of ["client_login_codes", "client_sessions", "client_portal_status", "client_portal_settings", "audit_log", "investors", "subscriptions"]) {
      await q(sql.raw(`DELETE FROM ${t} WHERE tenant_id = '${firm}'`)).catch(() => {});
    }
    await q(sql`DELETE FROM tenants WHERE id = ${firm}::uuid`).catch(() => {});
  });

  it("answers a second request the same way, up to the hourly limit", async () => {
    expect(await both(send)).toMatchObject({ status: 200, body: { ok: true } });
    pass(20);
    expect(await both(send)).toMatchObject({ status: 429, body: { retryInSeconds: 40 } });
    for (let i = 0; i < 4; i++) { pass(61); expect(await both(send)).toMatchObject({ status: 200 }); }
    pass(61);
    expect((await both(send)).body.error).toMatch(/Too many codes/);
  });

  it("answers a guessed code the same way, until it locks and when it expires", async () => {
    const before = await both(verify, { code: "000000" });
    expect(before.status).toBe(400);
    await both(send);
    await later();
    const guess = box.sent[0].code === "000000" ? "000001" : "000000";
    for (let left = 4; left >= 0; left--) expect((await both(verify, { code: guess })).body.error).toContain(`${left} tries left`);
    expect((await both(verify, { code: guess })).body.error).toMatch(/Too many wrong tries/);
    pass(601);
    // Long after, it reads as if no code had ever been asked for.
    expect(await both(verify, { code: guess })).toEqual(before);
  });

  it("answers before anything is sent, and sends to the client alone", async () => {
    await both(send);
    expect(box.sent).toEqual([]);
    await later();
    expect(box.sent.map((s) => s.to)).toEqual([`+91${CLIENT}`]);
  });

  it("still signs the client in, and afterwards the number says nothing", async () => {
    await both(send);
    await later();
    const { code } = box.sent[0];
    expect(await call(verify, STRANGER, { code })).toMatchObject({ status: 400, cookie: false });
    expect(await call(verify, CLIENT, { code })).toEqual({ status: 200, body: { ok: true }, cookie: true });
    const used = await call(verify, CLIENT, { code });
    await q(sql`DELETE FROM client_login_codes WHERE tenant_id = ${firm}::uuid AND destination = ${STRANGER}`);
    expect(used).toEqual(await call(verify, STRANGER, { code }));
  });

  it("two requests at the same moment send one code", async () => {
    const answers = await Promise.all([call(send, CLIENT), call(send, CLIENT)]);
    await later();
    expect(answers.map((a) => a.status).sort()).toEqual([200, 429]);
    expect(box.sent).toHaveLength(1);
  });

  it("forgets the numbers after a day", async () => {
    await both(send);
    const count = async () => Number((await q(sql`SELECT count(*)::int AS n FROM client_login_codes WHERE tenant_id = ${firm}::uuid`)).rows[0].n);
    await withSystem((tx) => purgeOldCodes(tx));
    expect(await count()).toBe(2);
    await q(sql`UPDATE client_login_codes SET sent_at = now() - interval '25 hours' WHERE tenant_id = ${firm}::uuid`);
    await withSystem((tx) => purgeOldCodes(tx));
    expect(await count()).toBe(0);
  });
});
