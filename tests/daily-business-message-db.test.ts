/** The evening MF summary over real entries, sent once (migration 0440), and hashes out of the old audit log (0441). */
import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const TEST_DB = process.env.TEST_DATABASE_URL;
const DAY = "2026-12-30";
const http = vi.hoisted(() => ({ calls: [] as Array<{ url: string; body: any }>, status: 200 }));
vi.mock("@/lib/workflow/safe-http", () => ({
  safeWorkflowHttp: async (url: string, o: { body: string }) => { http.calls.push({ url, body: JSON.parse(o.body) }); return { status: http.status, body: "" }; },
}));

describe.skipIf(!TEST_DB)("Daily business message — database", () => {
  const [on, off, pkg, a, b, idle, staff, ca, cb, ci] = Array.from({ length: 10 }, () => randomUUID());
  let db: typeof import("@/db/client");
  let sql: typeof import("drizzle-orm").sql;
  let send: typeof import("@/lib/business/daily-message/send");
  let store: typeof import("@/lib/business/daily-message/store");
  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => db.withSystem((tx) => tx.execute(t));
  const at = (t: string, day = DAY) => new Date(`${day}T${t}:00+05:30`);
  const setUp = (t: string, more = {}) => db.withTenant(t, (tx) => store.saveDailyMessage(tx, t, "business", { url: "https://n8n.firm.in/x", sendAt: "18:30", ...more }));

  async function entry(client: string | null, rm: string | null, type: string, amount: number, more: { status?: string; product?: string; day?: string; rta?: string } = {}) {
    const id = randomUUID();
    await q(sql`INSERT INTO business_entries (id, tenant_id, investor_id, client_name, product_type, business_date, status, rm_id)
                VALUES (${id}::uuid, ${on}::uuid, ${client}::uuid, 'C', ${more.product ?? "mutual_fund"}, ${more.day ?? DAY}::date, ${more.status ?? "draft"}, ${rm}::uuid)`);
    await q(sql`INSERT INTO business_entry_lines (tenant_id, entry_id, scheme_name, txn_type, amount, rta_status)
                VALUES (${on}::uuid, ${id}::uuid, 'S', ${type}, ${amount}, ${more.rta ?? "pending"})`);
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    db = await import("@/db/client");
    ({ sql } = await import("drizzle-orm"));
    send = await import("@/lib/business/daily-message/send");
    store = await import("@/lib/business/daily-message/store");
    await q(sql`INSERT INTO packages (id, key, name) VALUES (${pkg}::uuid, ${"dm-" + pkg.slice(0, 6)}, 'Dm')`);
    for (const t of [on, off]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Dm', 'Dm', ${"ARN-DM-" + t.slice(0, 6)})`);
      await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status, feature_flags_override)
                  VALUES (${t}::uuid, ${pkg}::uuid, 'dm', 'active', ${JSON.stringify(t === on ? { dailyBusinessMessage: true, dailyBirthdayMessage: true, dailyMeetingsMessage: true } : {})}::jsonb)`);
    }
    for (const [id, name, roles] of [[a, "Asha", "rm"], [b, "Bina", "rm"], [idle, "No clients", "rm"], [staff, "Staff", "back_office"]] as const)
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${on}::uuid, ${`${id}@firm.in`}, ${name}, ARRAY[${roles}]::text[], 'active')`);
    for (const [id, rm] of [[ca, a], [cb, b], [ci, staff]] as const)
      await q(sql`INSERT INTO investors (id, tenant_id, name, pan, rm_id) VALUES (${id}::uuid, ${on}::uuid, 'C', ${"DM" + id.slice(0, 8)}, ${rm}::uuid)`);
    await entry(ca, staff, "lumpsum", 100000);                      // counts for the client's RM, a draft too
    await entry(ca, a, "switch", 17000, { status: "confirmed" });
    await entry(ca, a, "sip", 15000);
    await entry(ca, a, "redemption", 999);
    await entry(ca, a, "sip_stop", 999);
    await entry(ca, a, "stp", 999);
    await entry(ca, a, "lumpsum", 999, { status: "rejected" });
    await entry(ca, a, "lumpsum", 999, { status: "cancelled" });
    await entry(ca, a, "lumpsum", 999, { rta: "rejected" });
    await entry(ca, a, "lumpsum", 999, { product: "pms" });
    await entry(ca, a, "lumpsum", 999, { day: "2026-12-29" });
    await entry(ci, staff, "sip_topup", 500, { status: "none" });    // not an RM, but has business
  }, 60_000);

  beforeEach(() => { http.calls = []; http.status = 200; });
  afterAll(async () => { await q(sql`DELETE FROM tenant_integrations WHERE tenant_id IN (${on}::uuid, ${off}::uuid)`); });

  it("adds up the day per person, everyone with clients listed", async () => {
    const d = await send.buildDay(on, DAY);
    expect(d.rows).toEqual([
      { name: "Asha", lumpsum: 117000, sip: 15000 }, { name: "Staff", lumpsum: 0, sip: 500 }, { name: "Bina", lumpsum: 0, sip: 0 },
    ]);
    expect([d.lumpsum, d.sip]).toEqual([117000, 15500]);
  });

  it("goes once, at its time, even with two workers", async () => {
    await setUp(on);
    expect(await send.sendDueMessage(on, "business", at("18:00"))).toBe("not_due");
    const out = await Promise.all([send.sendDueMessage(on, "business", at("18:31")), send.sendDueMessage(on, "business", at("18:31"))]);
    expect(out.sort()).toEqual(["not_due", "sent"]);
    expect(await send.sendDueMessage(on, "business", at("20:00"))).toBe("not_due");
    expect(http.calls).toHaveLength(1);
    expect(http.calls[0].body.text).toContain("Asha: ₹1,17,000 // ₹15,000");
    expect(await send.sendDueMessage(on, "business", at("18:31", "2026-12-31"))).toBe("sent");
  });

  it("tries a failed send again, three times, and keeps the reason", async () => {
    await setUp(on);
    http.status = 500;
    for (let i = 0; i < 3; i++) expect(await send.sendDueMessage(on, "business", at("18:40"))).toBe("failed");
    expect(await send.sendDueMessage(on, "business", at("18:50"))).toBe("not_due");
    const c = await db.withTenant(on, (tx) => store.loadDailyMessage(tx, on, "business"));
    expect(c?.failed).toMatchObject({ day: DAY, tries: 3 });
    expect(c?.doneFor ?? null).toBeNull();
    http.status = 200;
    expect(await send.sendDueMessage(on, "business", at("18:31", "2026-12-31"))).toBe("sent");
  });

  it("does nothing for a firm without the switch, and keeps the address unreadable", async () => {
    await setUp(off);
    expect(await send.sendDueMessage(off, "business", at("19:00"))).toBe("off");
    expect(http.calls).toHaveLength(0);
    const raw = (await q(sql`SELECT encrypted_config AS c FROM tenant_integrations WHERE tenant_id = ${off}::uuid`)).rows[0] as { c: string };
    expect(raw.c).not.toContain("n8n");
  });

  it("posts the day's birthdays from live clients only, apart from the business message", async () => {
    const person = async (tenant: string, name: string, dob: string | null, status = "active", gone = false, rm: string | null = null, more: { pan?: string; type?: string } = {}) => {
      const id = randomUUID();
      await q(sql`INSERT INTO investors (id, tenant_id, name, pan, dob, status, deleted_at, rm_id, investor_category)
                  VALUES (${id}::uuid, ${tenant}::uuid, ${name}, ${more.pan ?? "BD" + id.slice(0, 8)}, ${dob}::date, ${status}, ${gone ? "2026-12-01" : null}::timestamptz, ${rm}::uuid, ${more.type ?? "individual"})`);
    };
    await person(on, "zoya", "1990-12-30", "active", false, a, { pan: "AAAPB1234C" });
    await person(on, "Arun", "2015-12-30", "dormant");
    await person(on, "Other day", "1990-12-31");
    await person(on, "Left", "1990-12-30", "exited");
    await person(on, "Trashed", "1990-12-30", "active", true);
    await person(on, "An HUF by PAN", "1990-12-30", "active", false, a, { pan: "AAAHB1234C" });
    await person(on, "An HUF by type", "1990-12-30", "active", false, a, { type: "huf" });
    await person(off, "Another firm", "1990-12-30");
    await setUp(on, { doneFor: DAY });
    await db.withTenant(on, (tx) => store.saveDailyMessage(tx, on, "birthday", { url: "https://n8n.firm.in/b", sendAt: "09:00" }));
    const mine = (await send.dailyMessagesSetUp()).filter((x) => x.tenantId === on).map((x) => x.kind).sort();
    expect(mine).toEqual(["birthday", "business"]);
    expect(await send.sendDueMessage(on, "birthday", at("08:59"))).toBe("not_due");
    const out = await Promise.all([1, 2].map(() => send.sendDueMessage(on, "birthday", at("09:01"))));
    expect(out.sort()).toEqual(["not_due", "sent"]);
    expect(http.calls).toHaveLength(1);
    expect(http.calls[0]).toMatchObject({ url: "https://n8n.firm.in/b", body: { groups: [{ rm: "Asha", names: ["zoya"] }, { rm: "No RM", names: ["Arun"] }], count: 2 } });
    expect(await send.buildBirthdays(on, "2026-06-15")).toEqual([]);
  });

  it("posts today's completed and tomorrow's meetings, and the RMs with none tomorrow", async () => {
    const meet = (when: string, status: string, rm: string | null, more: { subject?: string; client?: string; who?: string; with?: string; tenant?: string } = {}) =>
      q(sql`INSERT INTO review_meetings (id, tenant_id, investor_id, with_name, rm_id, meeting_type, meeting_mode, subject, meeting_date, status, attendees)
            VALUES (${randomUUID()}::uuid, ${more.tenant ?? on}::uuid, ${more.client ?? null}::uuid, ${more.client ? null : more.with ?? "Guest"}, ${rm}::uuid, 'portfolio_review', 'office',
                    ${more.subject ?? null}, ${when}::timestamptz, ${status}, ${JSON.stringify(more.who ? [{ name: "x", kind: "user", refId: more.who }] : [])}::jsonb)`);
    await meet(`${DAY}T00:05:00+05:30`, "completed", a, { subject: "Tax plan", client: ca });
    await meet(`${DAY}T23:55:00+05:30`, "scheduled", a);                    // today, not completed
    await meet("2026-12-29T23:55:00+05:30", "completed", a);                // yesterday
    await meet("2026-12-31T23:30:00+05:30", "scheduled", a, { with: "Late" });
    await meet("2026-12-31T00:05:00+05:30", "confirmed", a, { with: "Early" });
    await meet("2026-12-31T11:00:00+05:30", "cancelled", b);
    await meet("2027-01-01T00:05:00+05:30", "scheduled", b);                // the day after
    await meet("2026-12-31T11:00:00+05:30", "scheduled", null, { tenant: off });
    expect(await send.buildMeetings(on, DAY)).toEqual({
      day: DAY,
      done: [{ name: "Tax plan with C", rm: "Asha" }],
      planned: [{ name: "Portfolio Review with Early", rm: "Asha" }, { name: "Portfolio Review with Late", rm: "Asha" }],
      free: ["Bina"],
    });
    await meet("2026-12-31T12:00:00+05:30", "scheduled", null, { who: b });  // Bina attends
    expect((await send.buildMeetings(on, DAY)).free).toEqual([]);
    await db.withTenant(on, (tx) => store.saveDailyMessage(tx, on, "meetings", { url: "https://n8n.firm.in/m", sendAt: "21:00" }));
    expect((await send.dailyMessagesSetUp()).filter((x) => x.tenantId === on).map((x) => x.kind)).toContain("meetings");
    expect(await send.sendDueMessage(on, "meetings", at("20:59"))).toBe("not_due");
    expect(await send.sendDueMessage(on, "meetings", at("21:01"))).toBe("sent");
    expect(http.calls).toHaveLength(1);
    expect(http.calls[0].body.text).toContain("Today Completed: 1 | Tomorrow Planned: 3 | Zero Planned: 0");
  });

  it("0441 takes hashes out of old audit rows and touches nothing else", async () => {
    const H = "$2b$12$not-a-real-hash";
    const row = async (type: string, before: unknown, after: unknown) => {
      const id = randomUUID();
      await q(sql`INSERT INTO audit_log (id, tenant_id, action, entity_type, before, after) VALUES (${id}::uuid, ${on}::uuid, 'employee.update', ${type}, ${JSON.stringify(before)}::jsonb, ${JSON.stringify(after)}::jsonb)`);
      return async () => (await q(sql`SELECT before, after, at::text AS at, xmin::text AS x FROM audit_log WHERE id = ${id}::uuid`)).rows[0] as any;
    };
    const whole = await row("user", { name: "A", passwordHash: H, twoFaSecret: H, twoFaBackupCodes: [H, H] }, { name: "B", password_hash: H });
    const cut = await row("user", { __truncated: true, preview: `{"name":"A","passwordHash":"${H}","twoFaBackupCodes":["${H}","${H}"],"phone":"1"}` }, { __truncated: true, preview: `{"name":"A","passwordHash":"$2b$12$cut…` });
    const clean = await row("user", { name: "A" }, null);
    const before = await clean();
    const wasAt = (await whole()).at;
    const file = readFileSync("drizzle/migrations/0441_audit_log_without_password_hashes.sql", "utf8");
    const { Client } = await import("pg");
    const c = new Client(TEST_DB!);
    await c.connect();
    try { for (let i = 0; i < 2; i++) { await c.query("BEGIN"); await c.query(file); await c.query("COMMIT"); await c.query("DISCARD ALL"); } } finally { await c.end(); }
    expect(await whole()).toMatchObject({ before: { name: "A" }, after: { name: "B" }, at: wasAt });
    const k = await cut();
    expect(k.before).toEqual({ __truncated: true, preview: '{"name":"A","passwordHash":null,"twoFaBackupCodes":null,"phone":"1"}' });
    expect(k.after).toEqual({ __truncated: true, preview: '{"name":"A","passwordHash":null' });
    expect(await clean()).toEqual(before);
  });
});
